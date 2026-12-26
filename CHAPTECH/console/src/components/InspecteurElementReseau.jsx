import { useEffect, useMemo, useState } from 'react';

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
  const idx = ((Math.max(1, Number(n) || 1) - 1) % 12);
  return EIA_COLORS[idx];
}

/**
 * Inspecteur technique interactif (100% vectoriel SVG, 0 WebGL, 0 plantage) :
 * Affiche dynamiquement le schéma physique et interactif de l'élément sélectionné sur la carte :
 * - Boîtier SPC / Joint (cassettes 1..12, épissures, continuité optique OLT -> PBO, utilisation brin)
 * - Boîtier PBO / PBI (bornier optique 8 ou 16 ports SC/APC cliquables)
 * - Câble optique (coupe radiale des tubes colorés selon capacité, métrage, joints, simulation coupure)
 * - Poteau (élévation graduée avec hauteurs poteau / électrique / télécom et équipements portés)
 */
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

  // Nombre de tubes selon capacité boîte ou câble
  const nbTubes = useMemo(() => {
    const cap = Number(data?.capacite || planData?.equipement?.capacite || 144);
    if (routing.length > 0) {
      const maxT = Math.max(...routing.map((r) => Number(r.tube_entrant) || 1), 1);
      return Math.min(24, Math.max(maxT, Math.ceil(cap / 12) || 4));
    }
    return Math.min(12, Math.max(1, Math.ceil(cap / 12)));
  }, [data?.capacite, planData?.equipement?.capacite, routing]);

  // 12 brins de la cassette (tube) sélectionnée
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
  // RENDU 1 : CÂBLE OPTIQUE (Coupe radiale + métrage + joints + coupure)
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
            <button onClick={onFermer} className="text-slate-300 hover:text-white text-lg font-bold leading-none px-1">&times;</button>
          )}
        </div>

        <div className="p-4 space-y-4">
          {/* Schéma technique : Coupe radiale du câble optique */}
          <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 flex flex-col sm:flex-row items-center gap-4">
            <svg viewBox="0 0 180 180" className="w-36 h-36 shrink-0">
              {/* Gaine extérieure PEHD */}
              <circle cx="90" cy="90" r="82" fill="#0F172A" stroke="#334155" strokeWidth="4" />
              <circle cx="90" cy="90" r="68" fill="#1E293B" stroke="#475569" strokeWidth="1.5" strokeDasharray="4 3" />
              {/* Porteur central FRP */}
              <circle cx="90" cy="90" r="16" fill="#CBD5E1" stroke="#64748B" strokeWidth="2" />
              <text x="90" y="94" textAnchor="middle" fontSize="9" fontWeight="800" fill="#0F172A">FRP</text>
              {/* Tubes lâches colorés EIA/TIA-598 */}
              {Array.from({ length: tubesCount }).map((_, idx) => {
                const tNum = idx + 1;
                const c = colorAt(tNum);
                const angle = (idx / tubesCount) * Math.PI * 2 - Math.PI / 2;
                const rOrbit = tubesCount === 1 ? 0 : 44;
                const cx = 90 + Math.cos(angle) * rOrbit;
                const cy = 90 + Math.sin(angle) * rOrbit;
                const isAct = tubeActif === tNum;
                return (
                  <g key={tNum} onClick={() => setTubeActif(tNum)} className="cursor-pointer">
                    <circle
                      cx={cx}
                      cy={cy}
                      r={tubesCount > 8 ? 11 : 13}
                      fill={c.hex}
                      stroke={isAct ? '#FACC15' : c.border}
                      strokeWidth={isAct ? 3.5 : 1.5}
                    />
                    <text x={cx} y={cy + 3.5} textAnchor="middle" fontSize="9" fontWeight="800" fill={c.fg}>
                      T{tNum}
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className="flex-1 space-y-2 text-xs w-full">
              <div className="font-bold text-slate-800">
                Coupe du câble ({cap} brins · cliquez sur un tube)
              </div>
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border border-slate-200 bg-white">
                <span className="w-3.5 h-3.5 rounded-full border" style={{ backgroundColor: tubeInfo.hex, borderColor: tubeInfo.border }} />
                <span className="font-bold text-slate-800">
                  Tube {tubeActif} ({tubeInfo.nom}) : Brins {(tubeActif - 1) * 12 + 1} à {Math.min(cap, tubeActif * 12)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="bg-white p-2 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 uppercase">Longueur</div>
                  <div className="font-extrabold text-sm text-[#142D4E]">{data.longueur_m || 0} m</div>
                </div>
                <div className="bg-white p-2 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 uppercase">Statut</div>
                  <div className="font-extrabold text-sm text-emerald-700">{data.statut || 'Installé'}</div>
                </div>
                <div className="bg-white p-2 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 uppercase">Marqueurs</div>
                  <div className="font-mono font-bold text-slate-700">{data.marqueur_debut || '?'} -&gt; {data.marqueur_fin || '?'}</div>
                </div>
                <div className="bg-white p-2 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 uppercase">Joints / Pannes</div>
                  <div className="font-extrabold text-sm text-orange-600">{data.nb_joints || 0} joint(s) · {data.nb_pannes || 0} panne(s)</div>
                </div>
              </div>
            </div>
          </div>

          {/* Joints existants sur ce câble */}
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

          {/* Actions interactives */}
          <div className="flex flex-wrap gap-2 pt-1">
            {onSimulerCoupure && (
              <button
                type="button"
                onClick={() => onSimulerCoupure(data.code_cable)}
                className="flex-1 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold"
              >
                Simuler coupure sur la carte
              </button>
            )}
            {onCreerTicket && (
              <button
                type="button"
                onClick={() => onCreerTicket('cable', data)}
                className="flex-1 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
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
  // RENDU 2 : POTEAU TÉLÉCOM / ÉLECTRIQUE (Élévation graduée + boîtiers portés)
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

    const yFromMeter = (m) => {
      const ratio = Math.min(1, Math.max(0, m / Math.max(hPot, 10)));
      return 185 - ratio * 150;
    };

    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <div className="bg-[#142D4E] text-white px-4 py-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-sky-300 font-bold">
              Support / Poteau · {attrs.materiaux || 'Béton'}
            </div>
            <div className="text-base font-extrabold">{data.code}</div>
            <div className="text-xs text-slate-300">
              État : {data.statut || 'Bon'} · Utilisation : {attrs.utilisation || 'Télécom / BT'}
            </div>
          </div>
          {onFermer && (
            <button onClick={onFermer} className="text-slate-300 hover:text-white text-lg font-bold leading-none px-1">&times;</button>
          )}
        </div>

        <div className="p-4 space-y-4">
          <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 flex items-center gap-4">
            {/* Élévation technique SVG du poteau */}
            <svg viewBox="0 0 180 205" className="w-40 h-44 shrink-0">
              {/* Sol */}
              <line x1="15" y1="186" x2="165" y2="186" stroke="#64748B" strokeWidth="3" />
              <rect x="15" y="186" width="150" height="12" fill="#E2E8F0" />
              {/* Fût du poteau */}
              <polygon
                points={`83,${yFromMeter(hPot)} 97,${yFromMeter(hPot)} 101,186 79,186`}
                fill={String(attrs.materiaux || '').toLowerCase().includes('bois') ? '#92400E' : '#94A3B8'}
                stroke="#475569"
                strokeWidth="1.5"
              />
              {/* Cote hauteur totale */}
              <line x1="36" y1={yFromMeter(hPot)} x2="78" y2={yFromMeter(hPot)} stroke="#0F172A" strokeWidth="1" strokeDasharray="3 2" />
              <text x="32" y={yFromMeter(hPot) + 4} textAnchor="end" fontSize="9.5" fontWeight="800" fill="#0F172A">{hPot}m</text>

              {/* Niveau Électrique */}
              {hElec > 0 && (
                <g>
                  <line x1="68" y1={yFromMeter(hElec)} x2="155" y2={yFromMeter(hElec)} stroke="#DC2626" strokeWidth="2" />
                  <circle cx="72" cy={yFromMeter(hElec)} r="3" fill="#DC2626" />
                  <circle cx="108" cy={yFromMeter(hElec)} r="3" fill="#DC2626" />
                  <text x="158" y={yFromMeter(hElec) + 3} fontSize="8.5" fontWeight="800" fill="#DC2626">Élec {hElec}m</text>
                </g>
              )}

              {/* Niveau Télécom + Boîtier */}
              <g>
                <line x1="65" y1={yFromMeter(hTel)} x2="145" y2={yFromMeter(hTel)} stroke="#0284C7" strokeWidth="2" />
                <rect x="98" y={yFromMeter(hTel) - 7} width="14" height="18" rx="2" fill="#142D4E" stroke="#38BDF8" strokeWidth="1.2" />
                <text x="148" y={yFromMeter(hTel) + 3} fontSize="8.5" fontWeight="800" fill="#0284C7">Tél {hTel}m</text>
              </g>
            </svg>

            <div className="flex-1 grid grid-cols-1 gap-2 text-xs">
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Matériau / Usage</div>
                <div className="font-bold text-slate-800">{attrs.materiaux || 'Béton'} · {attrs.utilisation || 'Standard'}</div>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Hauteurs relevées</div>
                <div className="font-bold text-slate-800">Poteau : {hPot} m · Élec : {hElec || '-'} m · Télécom : {hTel} m</div>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Coordonnées GPS</div>
                <div className="font-mono text-[11px] text-slate-700">{data.latitude}, {data.longitude}</div>
              </div>
            </div>
          </div>

          {/* Équipements montés sur ce poteau */}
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
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-xs font-bold text-[#142D4E]"
                >
                  <span>{(eq.type || 'BOÎTIER').toUpperCase()} : {eq.code}</span>
                  <span className="text-[#0284C7]">Ouvrir boîtier -&gt;</span>
                </button>
              ))
            )}
          </div>

          {onCreerTicket && (
            <button
              type="button"
              onClick={() => onCreerTicket('poteau', data)}
              className="w-full px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
            >
              Signaler poteau endommagé
            </button>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // RENDU 3 : BOÎTIER ABONNÉS PBO / PBI (Bornier optique 8 ou 16 ports SC/APC)
  // ============================================================================
  if (kind === 'pbo') {
    const eq = planData?.equipement || data;
    const portsTotal = Math.max(4, Number(eq?.ports_total || eq?.capacite) || 8);
    const portsUtilises = Math.min(portsTotal, Number(eq?.ports_utilises) || 0);
    const portsLibres = Math.max(0, portsTotal - portsUtilises);
    const poteauPorteur = equipementsCarte.find((p) => p.type === 'poteau' && p.code === eq?.pole_id);

    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <div className="bg-[#142D4E] text-white px-4 py-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-sky-300 font-bold">
              Boîtier de Distribution Optique · {(eq?.type || 'PBO').toUpperCase()}
            </div>
            <div className="text-base font-extrabold">{eq?.code}</div>
            <div className="text-xs text-slate-300">
              SRO : {eq?.sro_code || '-'} · Câble : {eq?.cable_code || '-'} (Brins : {eq?.fibre_range || '-'})
            </div>
          </div>
          {onFermer && (
            <button onClick={onFermer} className="text-slate-300 hover:text-white text-lg font-bold leading-none px-1">&times;</button>
          )}
        </div>

        <div className="p-4 space-y-4">
          {/* Jauge capacité */}
          <div className="flex items-center justify-between text-xs bg-slate-50 px-3 py-2 rounded-lg border border-slate-200">
            <span className="font-bold text-slate-700">Occupation bornier SC/APC :</span>
            <span className={`font-extrabold ${portsLibres === 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
              {portsUtilises} occupé(s) / {portsTotal} ({portsLibres} libre{portsLibres > 1 ? 's' : ''})
            </span>
          </div>

          {/* Schéma interactif des connecteurs optiques P1..Pn */}
          <div className="bg-slate-900 rounded-xl p-3.5 border border-slate-700 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-300">
              <span className="font-bold uppercase tracking-wider text-sky-400">Plateau Connecteurs Abonnés</span>
              <span>Cliquez sur un port</span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {Array.from({ length: portsTotal }).map((_, i) => {
                const pNum = i + 1;
                const occupe = pNum <= portsUtilises;
                const isSel = portActif === pNum;
                return (
                  <button
                    key={pNum}
                    type="button"
                    onClick={() => setPortActif(pNum)}
                    className={`rounded-lg p-2 border text-center transition cursor-pointer ${
                      occupe
                        ? 'bg-rose-950/90 border-rose-500 text-rose-100'
                        : 'bg-emerald-950/80 border-emerald-500 text-emerald-100'
                    } ${isSel ? 'ring-2 ring-yellow-400 scale-[1.03]' : ''}`}
                  >
                    <div className="text-[10px] font-bold opacity-80">PORT {pNum}</div>
                    <div className={`mt-1 mx-auto w-4 h-2.5 rounded-xs ${occupe ? 'bg-rose-500' : 'bg-emerald-400'}`} />
                    <div className="mt-1 text-[10px] font-extrabold">{occupe ? 'Occupé' : 'Libre'}</div>
                  </button>
                );
              })}
            </div>

            {onMajPortsPbo && eq?.id && (
              <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-200 font-semibold">
                  Port {portActif} : {portActif <= portsUtilises ? 'Client raccordé' : 'Disponible'}
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onMajPortsPbo(eq, Math.min(portsTotal, portsUtilises + 1))}
                    disabled={portsUtilises >= portsTotal}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-[11px] font-bold"
                  >
                    + Brancher client
                  </button>
                  <button
                    type="button"
                    onClick={() => onMajPortsPbo(eq, Math.max(0, portsUtilises - 1))}
                    disabled={portsUtilises <= 0}
                    className="px-2.5 py-1 rounded bg-slate-700 hover:bg-slate-600 disabled:opacity-40 text-white text-[11px] font-bold"
                  >
                    - Libérer port
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Infos support & alimentation */}
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <div className="text-[10px] text-slate-500 uppercase">Poteau support</div>
              <div className="font-bold text-slate-800 flex items-center justify-between">
                <span>{eq?.pole_id || '-'}</span>
                {poteauPorteur && onSelectElement && (
                  <button
                    type="button"
                    onClick={() => onSelectElement({ kind: 'poteau', data: poteauPorteur })}
                    className="text-[#0284C7] underline text-[11px]"
                  >
                    Inspecter
                  </button>
                )}
              </div>
            </div>
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <div className="text-[10px] text-slate-500 uppercase">Zone ZI / Statut</div>
              <div className="font-bold text-slate-800">{eq?.zi_code || 'Zone validée'} · {eq?.statut || 'Installé'}</div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {onCreerTicket && (
              <button
                type="button"
                onClick={() => onCreerTicket('pbo', eq)}
                className="flex-1 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
              >
                Signaler panne / Densification
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // RENDU 4 : BOÎTIER D'ÉPISSURAGE SPC / JOINT (Cassettes 1..12 + Brins EIA-598)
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
            {kind === 'joint' ? 'Manchon / Joint de Réparation' : `Boîtier d'Épissurage SPC · ${eqSpc?.capacite || 144} FO`}
          </div>
          <div className="text-base font-extrabold">{codeSpc}</div>
          <div className="text-xs text-slate-300">
            SRO : {eqSpc?.sro_code || '-'} · Poteau : {eqSpc?.pole_id || '-'} · {routing.length} liaison(s) optique(s)
          </div>
        </div>
        {onFermer && (
          <button onClick={onFermer} className="text-slate-300 hover:text-white text-lg font-bold leading-none px-1">&times;</button>
        )}
      </div>

      <div className="p-3.5 space-y-3">
        {chargementPlan && (
          <div className="text-xs text-sky-700 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2 font-semibold">
            Chargement des cassettes et soudures de {codeSpc}...
          </div>
        )}

        {/* Sélecteur physique des Tubes / Cassettes */}
        <div>
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 mb-1.5">
            <span>1. Sélectionnez la Cassette (Tube 1 à {nbTubes})</span>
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

        {/* Schéma interactif de la Cassette d'Épissurage (12 brins) */}
        <div className="bg-slate-900 rounded-xl p-3 border border-slate-800 space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] text-slate-400 pb-1 border-b border-slate-800">
            <span className="font-bold text-sky-400">ENTRÉE CÂBLE</span>
            <span className="font-bold text-slate-300">ÉPISSURE CASSETTE T{tubeActif}</span>
            <span className="font-bold text-emerald-400">SORTIE / PBO</span>
          </div>

          <div className="space-y-1 max-h-[300px] overflow-y-auto pr-0.5">
            {brinsDuTube.map((b) => {
              const cb = colorAt(b.pos);
              const isSel = brinSel?.num === b.num;
              const badgeCls =
                b.etat === 'soude'
                  ? 'bg-emerald-500 text-slate-950'
                  : b.etat === 'joint'
                    ? 'bg-orange-500 text-white'
                    : b.etat === 'passage'
                      ? 'bg-slate-600 text-slate-100'
                      : 'bg-amber-400 text-slate-950';

              return (
                <div
                  key={b.num}
                  onClick={() => setFibreActive(b.num)}
                  className={`grid grid-cols-12 items-center gap-1.5 px-2 py-1.5 rounded-lg cursor-pointer transition text-[11px] ${
                    isSel ? 'bg-[#142D4E] ring-1.5 ring-sky-400' : 'bg-slate-800/75 hover:bg-slate-800'
                  }`}
                >
                  {/* Brin entrant */}
                  <div className="col-span-4 flex items-center gap-1.5 min-w-0">
                    <span
                      className="px-1.5 py-0.5 rounded text-[10px] font-extrabold shrink-0 border"
                      style={{ backgroundColor: cb.hex, color: cb.fg, borderColor: cb.border }}
                    >
                      F{b.num}
                    </span>
                    <span className="truncate text-slate-200 font-mono text-[10.5px]">{b.cableIn}</span>
                  </div>

                  {/* Fil optique + Manchon d'épissure central */}
                  <div className="col-span-4 flex items-center justify-center relative">
                    <div className="w-full h-[2.5px] rounded" style={{ backgroundColor: cb.hex }} />
                    <span className={`absolute px-2 py-0.5 rounded-full text-[9.5px] font-extrabold ${badgeCls}`}>
                      {b.badge}
                    </span>
                  </div>

                  {/* Sortie / PBO */}
                  <div className="col-span-4 text-right min-w-0">
                    <div className="truncate font-bold text-sky-300">{b.cible}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Détail complet et actions sur le brin sélectionné */}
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

            <div className="flex flex-wrap gap-2 pt-1">
              {onUtiliserBrin && (
                <button
                  type="button"
                  onClick={() => onUtiliserBrin(codeSpc, eqSpc?.sro_code, brinSel)}
                  className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold"
                >
                  Affecter ce brin à un joint
                </button>
              )}
              {onCreerTicket && (
                <button
                  type="button"
                  onClick={() => onCreerTicket('spc', eqSpc)}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                >
                  Ticket panne
                </button>
              )}
              {onOuvrirPlanComplet && (
                <button
                  type="button"
                  onClick={() => onOuvrirPlanComplet(codeSpc)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold"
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
