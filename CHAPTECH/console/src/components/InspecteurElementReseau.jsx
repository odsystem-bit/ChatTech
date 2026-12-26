import { useEffect, useMemo, useState } from 'react';
import Visionneuse3dInteractive from './Visionneuse3dInteractive';

const EIA_COLORS = [
  { id: 1, nom: 'Bleu', hex: '#2563EB', fg: '#FFFFFF', border: '#1D4ED8' },
  { id: 2, nom: 'Orange', hex: '#F97316', fg: '#FFFFFF', border: '#C2410C' },
  { id: 3, nom: 'Vert', hex: '#16A34A', fg: '#FFFFFF', border: '#15803D' },
  { id: 4, nom: 'Marron', hex: '#92400E', fg: '#FFFFFF', border: '#78350F' },
  { id: 5, nom: 'Gris', hex: '#64748B', fg: '#FFFFFF', border: '#475569' },
  { id: 6, nom: 'Blanc', hex: '#F8FAFC', fg: '#0F172A', border: '#94A3B8' },
  { id: 7, nom: 'Rouge', hex: '#DC2626', fg: '#FFFFFF', border: '#B91C1C' },
  { id: 8, nom: 'Noir', hex: '#0F172A', fg: '#FFFFFF', border: '#334155' },
  { id: 9, nom: 'Jaune', hex: '#EAB308', fg: '#0F172A', border: '#CA8A04' },
  { id: 10, nom: 'Violet', hex: '#9333EA', fg: '#FFFFFF', border: '#7E22CE' },
  { id: 11, nom: 'Rose', hex: '#EC4899', fg: '#FFFFFF', border: '#DB2777' },
  { id: 12, nom: 'Turquoise', hex: '#06B6D4', fg: '#0F172A', border: '#0891B2' },
];

function colorAt(n) {
  const idx = (Math.max(1, Number(n) || 1) - 1) % 12;
  return EIA_COLORS[idx];
}

export default function InspecteurElementReseau({
  selection,
  planData,
  chargementPlan,
  equipementsCarte = [],
  jointsCarte = [],
  onFermer,
  onSelectElement,
  onUtiliserBrin,
  onMajPortsPbo,
  onSimulerCoupure,
  onCreerTicket,
  onAssignerBrinTicket,
  onOuvrirPlanComplet,
}) {
  const [tubeActif, setTubeActif] = useState(1);
  const [fibreActive, setFibreActive] = useState(1);
  const [portActif, setPortActif] = useState(1);

  const kind = selection?.kind || '';
  const data = selection?.data || {};

  useEffect(() => {
    setTubeActif(1);
    setFibreActive(1);
    setPortActif(1);
  }, [kind, data?.code, data?.code_cable, data?.code_joint]);

  const routing = useMemo(
    () => (Array.isArray(planData?.routing) ? planData.routing : []),
    [planData]
  );

  const nbTubes = useMemo(() => {
    const cap = Number(data?.capacite || planData?.equipement?.capacite || 144);
    if (routing.length > 0) {
      const maxT = Math.max(...routing.map((r) => Number(r.tube_entrant) || 1), 1);
      return Math.min(24, Math.max(maxT, Math.ceil(cap / 12) || 4));
    }
    return Math.min(12, Math.max(1, Math.ceil(cap / 12)));
  }, [data?.capacite, planData?.equipement?.capacite, routing]);

  const brinsDuTube = useMemo(() => {
    const list = [];
    for (let pos = 1; pos <= 12; pos++) {
      const numGlobal = (tubeActif - 1) * 12 + pos;
      const match = routing.find(
        (r) =>
          (Number(r.tube_entrant) === tubeActif && ((Number(r.fibre_entrant) - 1) % 12) + 1 === pos) ||
          Number(r.fibre_entrant) === numGlobal
      );
      let etat = 'libre';
      let badge = 'Libre';
      let cible = 'Disponible en réserve';
      let cableOut = '-';
      if (match) {
        const act = String(match.action || '').toLowerCase();
        cableOut = match.cable_sortant || match.cable_entrant || '-';
        if (act.includes('joint')) {
          etat = 'joint';
          badge = 'Joint';
          cible = match.pbo_destination || 'Réparation active';
        } else if (act.includes('no cut')) {
          etat = 'passage';
          badge = 'Passage';
          cible = `Continuité ${cableOut}`;
        } else if (act.includes('attente')) {
          etat = 'libre';
          badge = 'Attente';
          cible = 'Brin en attente';
        } else {
          etat = 'soude';
          badge = 'Soudé';
          cible = match.pbo_destination || cableOut;
        }
      }
      list.push({
        num: numGlobal,
        tube: tubeActif,
        pos,
        etat,
        badge,
        cible,
        cableOut,
        cableIn: match?.cable_entrant || data?.cable_code || '-',
        olt: match?.olt_name ? `${match.olt_name} (C${match.olt_carte || '?'}/P${match.olt_port || '?'})` : null,
        splitter: match?.splitter_name ? `${match.splitter_name} ${match.splitter_output || ''}`.trim() : null,
        raw: match || null,
      });
    }
    return list;
  }, [tubeActif, routing, data?.cable_code]);

  if (!selection) return null;

  const brinSel = brinsDuTube.find((b) => b.num === fibreActive) || brinsDuTube[0];

  // ============================================================================
  // 1. CÂBLE OPTIQUE (3D Interactif fond clair + Tubes cliquables en 3D)
  // ============================================================================
  if (kind === 'cable') {
    const cap = Math.max(1, Number(data.capacite) || 12);
    const tubesCount = Math.min(12, Math.max(1, Math.ceil(cap / 12)));
    const jointsDuCable = jointsCarte.filter((j) => j.code_cable === data.code_cable);
    const tubeInfo = colorAt(tubeActif);

    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <div className="bg-[#142D4E] text-white px-4 py-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-sky-300 font-bold">
              Câble Optique · {data.fonction || 'DISTRIBUTION'}
            </div>
            <div className="text-base font-extrabold">{data.code_cable}</div>
            <div className="text-xs text-slate-300">
              SRO : {data.sro_code || '-'} · Capacité : {cap} FO ({tubesCount} tube{tubesCount > 1 ? 's' : ''})
            </div>
          </div>
          {onFermer && (
            <button onClick={onFermer} className="text-slate-300 hover:text-white text-lg font-bold leading-none px-1 cursor-pointer">&times;</button>
          )}
        </div>

        <div className="p-3.5 space-y-3.5">
          <Visionneuse3dInteractive
            kind="cable"
            code={data.code_cable}
            tubeActif={tubeActif}
            onSelectTube={(t) => setTubeActif(Math.min(tubesCount, t))}
            callouts={[
              `Gaine PEHD · ${cap} FO`,
              `Tube sélectionné : T${tubeActif} (${tubeInfo.nom})`,
              `${data.longueur_m || 0} m · ${data.nb_joints || 0} joint(s)`,
            ]}
          />

          <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700">Cliquez un tube (en 3D ou ci-dessous)</span>
              <span className="font-bold text-[#0284C7]">
                T{tubeActif} ({tubeInfo.nom}) : Brins {(tubeActif - 1) * 12 + 1} à {Math.min(cap, tubeActif * 12)}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Array.from({ length: tubesCount }).map((_, idx) => {
                const tNum = idx + 1;
                const c = colorAt(tNum);
                const isAct = tubeActif === tNum;
                return (
                  <button
                    key={tNum}
                    type="button"
                    onClick={() => setTubeActif(tNum)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold transition cursor-pointer ${
                      isAct ? 'bg-[#142D4E] text-white border-[#0284C7]' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-full border" style={{ backgroundColor: c.hex, borderColor: c.border }} />
                    T{tNum}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Longueur réelle</div>
                <div className="font-extrabold text-sm text-[#142D4E]">{data.longueur_m || 0} m</div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Statut réseau</div>
                <div className="font-extrabold text-sm text-emerald-700">{data.statut || 'Installé'}</div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Marqueurs métrés</div>
                <div className="font-mono font-bold text-slate-700">{data.marqueur_debut || '?'} -&gt; {data.marqueur_fin || '?'}</div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Joints / Pannes</div>
                <div className="font-extrabold text-sm text-orange-600">{data.nb_joints || 0} joint(s) · {data.nb_pannes || 0} panne(s)</div>
              </div>
            </div>
          </div>

          {jointsDuCable.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-700">Joints posés sur ce câble ({jointsDuCable.length})</div>
              {jointsDuCable.map((j) => (
                <div key={j.id} className="flex items-center justify-between text-xs bg-orange-50 border border-orange-200 rounded-lg px-3 py-2">
                  <div>
                    <span className="font-bold text-orange-900">{j.code_joint}</span>
                    <span className="text-orange-700 ml-2">Marqueur : {j.marqueur_cable || '-'}</span>
                  </div>
                  <span className="text-[11px] text-orange-700">Garantie : {j.garantie_jusqu_au || '-'}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {onSimulerCoupure && (
              <button
                type="button"
                onClick={() => onSimulerCoupure(data.code_cable)}
                className="flex-1 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer"
              >
                Simuler coupure sur la carte
              </button>
            )}
            {onCreerTicket && (
              <button
                type="button"
                onClick={() => onCreerTicket('cable', data)}
                className="flex-1 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                Créer ticket panne
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // 2. POTEAU / SUPPORT AÉRIEN (3D Interactif fond clair + clic sur boîtier porté)
  // ============================================================================
  if (kind === 'poteau') {
    const rawAttrs = data.attributes_json;
    const attrs =
      (typeof rawAttrs === 'string'
        ? (() => {
            try {
              return JSON.parse(rawAttrs);
            } catch {
              return {};
            }
          })()
        : rawAttrs) || {};
    const hPot = Number(attrs.hauteur_poteau) || 9;
    const hElec = Number(attrs.hauteur_electrique) || 0;
    const hTel = Number(attrs.hauteur_telecom) || Math.round(hPot * 0.72 * 10) / 10;
    const poleNumMatch = String(data.code || '').match(/(\d+)$/);
    const poleNumSuffix = poleNumMatch ? poleNumMatch[1] : null;
    const boitiersPortes = equipementsCarte.filter((eq) => {
      if (!eq || !eq.type || eq.type === 'poteau') return false;
      if (eq.pole_id && eq.pole_id === data.code) return true;
      if (poleNumSuffix && eq.pole_id && String(eq.pole_id).endsWith(`-${poleNumSuffix}`)) return true;
      if (data.latitude && data.longitude && eq.latitude && eq.longitude) {
        return (
          Math.abs(Number(eq.latitude) - Number(data.latitude)) < 0.00009 &&
          Math.abs(Number(eq.longitude) - Number(data.longitude)) < 0.00009
        );
      }
      return false;
    });

    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <div className="bg-[#142D4E] text-white px-4 py-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-sky-300 font-bold">
              Support Aérien / Poteau · {attrs.materiaux || 'Béton'}
            </div>
            <div className="text-base font-extrabold">{data.code}</div>
            <div className="text-xs text-slate-300">
              État : {data.statut || 'OK'} · Réseau : {attrs.utilisation || 'MT / Télécom'}
            </div>
          </div>
          {onFermer && (
            <button onClick={onFermer} className="text-slate-300 hover:text-white text-lg font-bold leading-none px-1 cursor-pointer">&times;</button>
          )}
        </div>

        <div className="p-3.5 space-y-3.5">
          <Visionneuse3dInteractive
            kind="poteau"
            code={data.code}
            onClickPoleBox={() => {
              if (boitiersPortes.length > 0 && onSelectElement) {
                const eq = boitiersPortes[0];
                onSelectElement({ kind: eq.type === 'spc' ? 'spc' : 'pbo', data: eq });
              }
            }}
            callouts={[
              `Hauteur : ${hPot} m (${attrs.materiaux || 'Béton'})`,
              hElec > 0 ? `Électrique : ${hElec} m` : 'Support Télécom',
              `Fibre ADSS : ${hTel} m`,
            ]}
          />

          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <div className="text-[10px] text-slate-500 uppercase">Matériau</div>
              <div className="font-extrabold text-slate-800">{attrs.materiaux || 'Béton'} · {attrs.utilisation || 'BT/MT'}</div>
            </div>
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <div className="text-[10px] text-slate-500 uppercase">Cotes relevées</div>
              <div className="font-extrabold text-slate-800">{hPot}m / {hTel}m Tél</div>
            </div>
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <div className="text-[10px] text-slate-500 uppercase">GPS</div>
              <div className="font-mono text-[10.5px] font-bold text-slate-700 truncate">
                {Number(data.latitude).toFixed(5)}, {Number(data.longitude).toFixed(5)}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-bold text-slate-700">
              Boîtiers installés sur ce poteau ({boitiersPortes.length})
            </div>
            {boitiersPortes.length === 0 ? (
              <div className="text-xs text-slate-400 bg-slate-50 rounded-lg p-2.5 border border-slate-200">
                Aucun boîtier SPC ou PBO rattaché à {data.code}.
              </div>
            ) : (
              boitiersPortes.map((eq) => (
                <button
                  key={eq.id}
                  type="button"
                  onClick={() => onSelectElement && onSelectElement({ kind: eq.type === 'spc' ? 'spc' : 'pbo', data: eq })}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-xs font-bold text-[#142D4E] cursor-pointer"
                >
                  <span>{(eq.type || 'BOÎTIER').toUpperCase()} : {eq.code}</span>
                  <span className="text-[#0284C7]">Ouvrir ce boîtier -&gt;</span>
                </button>
              ))
            )}
          </div>

          {onCreerTicket && (
            <button
              type="button"
              onClick={() => onCreerTicket('poteau', data)}
              className="w-full px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
            >
              Signaler poteau endommagé
            </button>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // 3. BOÎTIER PBO / PBI (3D Interactif fond clair : câbles branchés en direct!)
  // ============================================================================
  if (kind === 'pbo') {
    const eq = planData?.equipement || data;
    const portsTotal = Math.max(4, Math.min(16, Number(eq?.ports_total || eq?.capacite) || 8));
    const portsUtilises = Math.min(portsTotal, Number(eq?.ports_utilises) || 0);
    const portsLibres = Math.max(0, portsTotal - portsUtilises);
    const poteauPorteur = equipementsCarte.find((p) => p.type === 'poteau' && p.code === eq?.pole_id);

    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <div className="bg-[#142D4E] text-white px-4 py-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-sky-300 font-bold">
              Boîtier Abonnés FTTH · {(eq?.type || 'PBO').toUpperCase()}
            </div>
            <div className="text-base font-extrabold">{eq?.code}</div>
            <div className="text-xs text-slate-300">
              SRO : {eq?.sro_code || '-'} · Câble : {eq?.cable_code || '-'} (Brins : {eq?.fibre_range || '-'})
            </div>
          </div>
          {onFermer && (
            <button onClick={onFermer} className="text-slate-300 hover:text-white text-lg font-bold leading-none px-1 cursor-pointer">&times;</button>
          )}
        </div>

        <div className="p-3.5 space-y-3.5">
          {/* Vraie scène 3D Blender : cliquer un port sur le boîtier 3D ou brancher un client fait apparaître le câble en direct! */}
          <Visionneuse3dInteractive
            kind="pbo"
            code={eq?.code}
            portsTotal={portsTotal}
            portsUtilises={portsUtilises}
            portActif={portActif}
            onSelectPort={(p) => setPortActif(p)}
            callouts={[
              `Ports occupés (câbles branchés) : ${portsUtilises}/${portsTotal}`,
              `Ports libres : ${portsLibres}`,
              `Sélection : Port ${portActif}`,
            ]}
          />

          {/* Panneau clair (zéro noir) des connecteurs SC/APC synchronisé avec le 3D */}
          <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-700">
              <span className="font-extrabold uppercase tracking-wider text-[#142D4E]">
                Connecteurs SC/APC ({portsUtilises} occupés · {portsLibres} libres)
              </span>
              <span className="text-slate-500">Cliquez un port en 3D ou ici</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {Array.from({ length: portsTotal }).map((_, i) => {
                const pNum = i + 1;
                const occupe = pNum <= portsUtilises;
                const isSel = portActif === pNum;
                return (
                  <button
                    key={pNum}
                    type="button"
                    onClick={() => setPortActif(pNum)}
                    className={`rounded-lg p-1.5 border text-center transition cursor-pointer ${
                      occupe
                        ? 'bg-rose-50 border-rose-300 text-rose-900'
                        : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    } ${isSel ? 'ring-2 ring-[#0284C7] shadow-sm scale-[1.02]' : ''}`}
                  >
                    <div className="text-[9.5px] font-bold opacity-80">PORT {pNum}</div>
                    <div className={`mt-0.5 mx-auto w-3.5 h-2 rounded-xs ${occupe ? 'bg-rose-500' : 'bg-emerald-500'}`} />
                    <div className="mt-0.5 text-[9.5px] font-extrabold">{occupe ? 'Occupé' : 'Libre'}</div>
                  </button>
                );
              })}
            </div>

            {onMajPortsPbo && eq?.id && (
              <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-800 font-bold">
                  Port {portActif} : {portActif <= portsUtilises ? 'Occupé (câble abonné)' : 'Libre (disponible)'}
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onMajPortsPbo(eq, Math.min(portsTotal, portsUtilises + 1))}
                    disabled={portsUtilises >= portsTotal}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-[11px] font-bold cursor-pointer"
                  >
                    + Brancher client
                  </button>
                  <button
                    type="button"
                    onClick={() => onMajPortsPbo(eq, Math.max(0, portsUtilises - 1))}
                    disabled={portsUtilises <= 0}
                    className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 disabled:opacity-40 text-slate-700 text-[11px] font-bold cursor-pointer"
                  >
                    - Libérer port
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <div className="text-[10px] text-slate-500 uppercase">Poteau support</div>
              <div className="font-bold text-slate-800 flex items-center justify-between">
                <span>{eq?.pole_id || '-'}</span>
                {poteauPorteur && onSelectElement && (
                  <button
                    type="button"
                    onClick={() => onSelectElement({ kind: 'poteau', data: poteauPorteur })}
                    className="text-[#0284C7] underline text-[11px] cursor-pointer"
                  >
                    Voir poteau
                  </button>
                )}
              </div>
            </div>
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <div className="text-[10px] text-slate-500 uppercase">Zone ZI / Statut</div>
              <div className="font-bold text-slate-800">{eq?.zi_code || 'Zone validée'} · {eq?.statut || 'Installé'}</div>
            </div>
          </div>

          {onCreerTicket && (
            <button
              type="button"
              onClick={() => onCreerTicket('pbo', eq)}
              className="w-full px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
            >
              Signaler panne / Densification
            </button>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // 4. BOÎTIER SPC / JOINT IP68 (3D Interactif fond clair + Brins cliquables en 3D)
  // ============================================================================
  const eqSpc = planData?.equipement || data;
  const codeSpc = planData?.code || eqSpc?.code || eqSpc?.code_joint || 'Boîtier';
  const ct = colorAt(tubeActif);
  const cf = colorAt(brinSel?.pos || 1);

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
      <div className="bg-[#142D4E] text-white px-4 py-3 flex items-start justify-between gap-2">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-sky-300 font-bold">
            {kind === 'joint' ? 'Manchon / Joint IP68 de Réparation' : `Boîtier d'Épissurage SPC · ${eqSpc?.capacite || 144} FO`}
          </div>
          <div className="text-base font-extrabold">{codeSpc}</div>
          <div className="text-xs text-slate-300">
            SRO : {eqSpc?.sro_code || '-'} · Poteau : {eqSpc?.pole_id || '-'} · {routing.length} épissure(s)
          </div>
        </div>
        {onFermer && (
          <button onClick={onFermer} className="text-slate-300 hover:text-white text-lg font-bold leading-none px-1 cursor-pointer">&times;</button>
        )}
      </div>

      <div className="p-3.5 space-y-3">
        {/* Vraie scène 3D Blender fond clair : cliquer le couvercle pour ouvrir/fermer, cliquer un brin ou une cassette en 3D! */}
        <Visionneuse3dInteractive
          kind={kind === 'joint' ? 'joint' : 'spc'}
          code={codeSpc}
          tubeActif={tubeActif}
          brinPosActif={brinSel?.pos || 1}
          brinsDuTube={brinsDuTube}
          onSelectTube={(t) => {
            const clamped = Math.min(nbTubes, Math.max(1, t));
            setTubeActif(clamped);
            setFibreActive((clamped - 1) * 12 + 1);
          }}
          onSelectFibrePos={(pos) => setFibreActive((tubeActif - 1) * 12 + pos)}
          callouts={[
            `Cassette T${tubeActif} (${ct.nom})`,
            `Brin F${brinSel?.num || 1} (${cf.nom}) : ${brinSel?.badge || 'Libre'}`,
            `-> ${brinSel?.cible || 'Disponible'}`,
          ]}
        />

        {chargementPlan && (
          <div className="text-xs text-sky-700 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2 font-semibold">
            Chargement des cassettes et soudures de {codeSpc}...
          </div>
        )}

        {/* Sélecteur des Tubes / Cassettes */}
        <div>
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 mb-1.5">
            <span>Cassette d'épissurage (Tube 1 à {nbTubes})</span>
            <span className="text-[#0284C7]">Tube {tubeActif} : {ct.nom}</span>
          </div>
          <div className="grid grid-cols-6 gap-1.5">
            {Array.from({ length: nbTubes }).map((_, i) => {
              const tId = i + 1;
              const c = colorAt(tId);
              const isAct = tubeActif === tId;
              return (
                <button
                  key={tId}
                  type="button"
                  onClick={() => {
                    setTubeActif(tId);
                    setFibreActive((tId - 1) * 12 + 1);
                  }}
                  className={`rounded-lg px-1.5 py-1.5 border text-center transition cursor-pointer ${
                    isAct ? 'bg-[#142D4E] text-white border-[#0284C7] shadow-xs' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className="block mx-auto w-5 h-2 rounded-full border mb-0.5"
                    style={{ backgroundColor: c.hex, borderColor: c.border }}
                  />
                  <span className="block text-[10px] font-extrabold leading-tight">T{tId}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Liste claire (zéro noir) des 12 brins de la cassette synchronisée avec le 3D */}
        <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200 space-y-1">
          <div className="flex items-center justify-between text-[10px] text-slate-500 pb-1 border-b border-slate-200">
            <span className="font-bold text-[#142D4E]">ENTRÉE CÂBLE</span>
            <span className="font-bold text-slate-600">SMOUV CASSETTE T{tubeActif}</span>
            <span className="font-bold text-emerald-700">SORTIE / PBO</span>
          </div>

          <div className="space-y-1 max-h-[210px] overflow-y-auto pr-0.5">
            {brinsDuTube.map((b) => {
              const cb = colorAt(b.pos);
              const isSel = brinSel?.num === b.num;
              const badgeCls =
                b.etat === 'soude'
                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  : b.etat === 'joint'
                    ? 'bg-orange-100 text-orange-800 border border-orange-300'
                    : b.etat === 'passage'
                      ? 'bg-sky-100 text-sky-800 border border-sky-300'
                      : 'bg-amber-100 text-amber-800 border border-amber-300';

              return (
                <div
                  key={b.num}
                  onClick={() => setFibreActive(b.num)}
                  className={`grid grid-cols-12 items-center gap-1.5 px-2 py-1.5 rounded-lg cursor-pointer transition text-[11px] border ${
                    isSel
                      ? 'bg-sky-50 border-[#0284C7] shadow-xs'
                      : 'bg-white border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <div className="col-span-4 flex items-center gap-1.5 min-w-0">
                    <span
                      className="px-1.5 py-0.5 rounded text-[10px] font-extrabold shrink-0 border"
                      style={{ backgroundColor: cb.hex, color: cb.fg, borderColor: cb.border }}
                    >
                      F{b.num}
                    </span>
                    <span className="truncate text-slate-700 font-mono text-[10px]">{b.cableIn}</span>
                  </div>

                  <div className="col-span-4 flex items-center justify-center relative">
                    <div className="w-full h-[2.5px] rounded" style={{ backgroundColor: cb.hex }} />
                    <span className={`absolute px-2 py-0.5 rounded-full text-[9.5px] font-extrabold ${badgeCls}`}>
                      {b.badge}
                    </span>
                  </div>

                  <div className="col-span-4 text-right min-w-0">
                    <div className="truncate font-bold text-[#142D4E]">{b.cible}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Détail et actions sur le brin sélectionné */}
        {brinSel && (
          <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="px-2 py-0.5 rounded font-bold border text-[11px]"
                style={{ backgroundColor: ct.hex, color: ct.fg, borderColor: ct.border }}
              >
                Tube {tubeActif} ({ct.nom})
              </span>
              <span
                className="px-2 py-0.5 rounded font-bold border text-[11px]"
                style={{ backgroundColor: cf.hex, color: cf.fg, borderColor: cf.border }}
              >
                Brin F{brinSel.num} ({cf.nom})
              </span>
              <span className="font-bold text-slate-800 ml-1">-&gt; {brinSel.cible}</span>
            </div>

            {(brinSel.olt || brinSel.splitter) && (
              <div className="text-[11px] text-slate-600">
                Origine optique : <b>{brinSel.olt || '-'}</b> {brinSel.splitter ? `· ${brinSel.splitter}` : ''}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-0.5">
              {onAssignerBrinTicket && (
                <button
                  type="button"
                  onClick={() => onAssignerBrinTicket(kind === 'joint' ? 'joint' : 'spc', eqSpc, brinSel)}
                  className="px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold cursor-pointer"
                >
                  Assigner ce brin en ticket
                </button>
              )}
              {onUtiliserBrin && (
                <button
                  type="button"
                  onClick={() => onUtiliserBrin(codeSpc, eqSpc?.sro_code, brinSel)}
                  className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold cursor-pointer"
                >
                  Affecter à un joint
                </button>
              )}
              {onCreerTicket && (
                <button
                  type="button"
                  onClick={() => onCreerTicket('spc', eqSpc)}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                >
                  Ticket panne
                </button>
              )}
              {onOuvrirPlanComplet && (
                <button
                  type="button"
                  onClick={() => onOuvrirPlanComplet(codeSpc)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Table complète
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
