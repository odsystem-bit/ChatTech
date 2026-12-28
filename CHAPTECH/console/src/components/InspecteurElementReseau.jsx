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

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Calcule le point GPS exact à `distanceM` mètres le long du tracé réel du câble
 * + trouve le poteau et le boîtier les plus proches pour guider l'équipe sur place.
 */
export function localiserPointSurCable(geometrieJson, distanceM, poteaux = [], equipements = []) {
  let pts = [];
  try {
    pts = typeof geometrieJson === 'string' ? JSON.parse(geometrieJson) : geometrieJson;
  } catch {
    pts = [];
  }
  if (!Array.isArray(pts) || pts.length < 2) return null;

  const segments = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const p1 = pts[i - 1];
    const p2 = pts[i];
    if (!Array.isArray(p1) || !Array.isArray(p2)) continue;
    const len = haversineMeters(Number(p1[0]), Number(p1[1]), Number(p2[0]), Number(p2[1]));
    segments.push({ p1: [Number(p1[0]), Number(p1[1])], p2: [Number(p2[0]), Number(p2[1])], len });
    total += len;
  }
  if (segments.length === 0) return null;

  const target = Math.max(0, Math.min(total, Number(distanceM) || 0));
  let acc = 0;
  let lat = segments[0].p1[0];
  let lng = segments[0].p1[1];

  for (const seg of segments) {
    if (acc + seg.len >= target || seg === segments[segments.length - 1]) {
      const ratio = seg.len > 0 ? Math.min(1, Math.max(0, (target - acc) / seg.len)) : 0;
      lat = seg.p1[0] + (seg.p2[0] - seg.p1[0]) * ratio;
      lng = seg.p1[1] + (seg.p2[1] - seg.p1[1]) * ratio;
      break;
    }
    acc += seg.len;
  }

  let poteauProche = null;
  let minPotDist = Infinity;
  for (const pt of poteaux) {
    if (!pt?.latitude || !pt?.longitude) continue;
    const d = haversineMeters(lat, lng, Number(pt.latitude), Number(pt.longitude));
    if (d < minPotDist) {
      minPotDist = d;
      poteauProche = { code: pt.code, dist_m: Math.round(d) };
    }
  }

  let boitierProche = null;
  let minEqDist = Infinity;
  for (const eq of equipements) {
    if (!eq?.latitude || !eq?.longitude || eq.type === 'poteau') continue;
    const d = haversineMeters(lat, lng, Number(eq.latitude), Number(eq.longitude));
    if (d < minEqDist) {
      minEqDist = d;
      boitierProche = { code: eq.code, type: (eq.type || 'EQ').toUpperCase(), dist_m: Math.round(d) };
    }
  }

  return {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    distance_m: Math.round(target),
    longueur_trace_m: Math.round(total),
    poteauProche: minPotDist <= 500 ? poteauProche : null,
    boitierProche: minEqDist <= 800 ? boitierProche : null,
  };
}

export default function InspecteurElementReseau({
  selection,
  planData,
  chargementPlan,
  equipementsCarte = [],
  poteauxCarte = [],
  jointsCarte = [],
  onFermer,
  onSelectElement,
  onOccuperBrin,
  onUtiliserBrin,
  onMajPortsPbo,
  onMajPortIndividuel,
  onSimulerCoupure,
  onPreviewPointCoupure,
  onCreerTicket,
  onAssignerBrinTicket,
  onValiderTicketBrin,
  onOuvrirPlanComplet,
}) {
  const [tubeActif, setTubeActif] = useState(1);
  const [fibreActive, setFibreActive] = useState(1);
  const [portActif, setPortActif] = useState(1);
  const [destBrinInput, setDestBrinInput] = useState('');
  const [clientPortInput, setClientPortInput] = useState('');
  const [distanceOtdr, setDistanceOtdr] = useState('');
  const [causeCoupure, setCauseCoupure] = useState('cable_brule');

  const kind = selection?.kind || '';
  const data = selection?.data || {};

  useEffect(() => {
    setTubeActif(1);
    setFibreActive(1);
    setPortActif(1);
    setDestBrinInput('');
    setClientPortInput('');
    if (selection?.clickDistanceM !== undefined) {
      setDistanceOtdr(String(Math.round(selection.clickDistanceM)));
    } else {
      setDistanceOtdr('');
    }
  }, [kind, data?.code, data?.code_cable, data?.code_joint, selection?.clickDistanceM]);

  const routing = useMemo(
    () => (Array.isArray(planData?.routing) ? planData.routing : []),
    [planData]
  );

  const ticketsActifsElement = useMemo(
    () =>
      (Array.isArray(planData?.tickets) ? planData.tickets : []).filter(
        (t) => !['cloture', 'rejete'].includes(t.statut)
      ),
    [planData]
  );

  const nbTubes = useMemo(() => {
    const cap = Number(data?.capacite || planData?.equipement?.capacite || planData?.cable?.capacite || 144);
    if (routing.length > 0) {
      const maxT = Math.max(...routing.map((r) => Number(r.tube_entrant) || 1), 1);
      return Math.min(24, Math.max(maxT, Math.ceil(cap / 12) || 4));
    }
    return Math.min(24, Math.max(1, Math.ceil(cap / 12)));
  }, [data?.capacite, planData?.equipement?.capacite, planData?.cable?.capacite, routing]);

  const brinsDuTube = useMemo(() => {
    const list = [];
    for (let pos = 1; pos <= 12; pos++) {
      const numGlobal = (tubeActif - 1) * 12 + pos;
      const match = routing.find(
        (r) =>
          (Number(r.tube_entrant) === tubeActif && ((Number(r.fibre_entrant) - 1) % 12) + 1 === pos) ||
          Number(r.fibre_entrant) === numGlobal
      );
      const tkMatch = ticketsActifsElement.find(
        (t) => Number(t.fibre_reelle || t.fibre_assignee) === numGlobal
      );

      let etat = 'libre';
      let badge = 'Libre';
      let cible = 'Disponible en réserve';
      let cableOut = '-';

      if (tkMatch) {
        const modifieTerrain =
          tkMatch.fibre_reelle &&
          tkMatch.fibre_assignee &&
          Number(tkMatch.fibre_reelle) !== Number(tkMatch.fibre_assignee) &&
          !tkMatch.brin_valide_gfo;
        etat = 'reserve';
        badge = modifieTerrain
          ? `Modifié F${tkMatch.fibre_assignee}->F${tkMatch.fibre_reelle}`
          : tkMatch.statut === 'repare'
            ? `À valider (${tkMatch.reference})`
            : `Réservé (${tkMatch.reference})`;
        cible = tkMatch.prestataire?.nom
          ? `Prestataire : ${tkMatch.prestataire.nom}`
          : `Ticket ${tkMatch.reference}`;
      } else if (match) {
        const act = String(match.action || '').toLowerCase();
        cableOut = match.cable_sortant || match.cable_entrant || '-';
        if (act === 'hs' || act.includes('défectueux') || act.includes('defectueux')) {
          etat = 'hs';
          badge = 'HS / Coupé';
          cible = match.pbo_destination || 'Brin hors service';
        } else if (act.includes('joint')) {
          etat = 'joint';
          badge = 'Joint';
          cible = match.pbo_destination || 'Réparation active';
        } else if (act.includes('no cut')) {
          etat = 'passage';
          badge = 'Passage';
          cible = `Continuité ${cableOut}`;
        } else if (act.includes('attente')) {
          etat = 'libre';
          badge = 'Libre';
          cible = 'Brin disponible';
        } else {
          etat = 'soude';
          badge = 'Occupé';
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
        cableIn: match?.cable_entrant || data?.cable_code || data?.code_cable || '-',
        olt: match?.olt_name ? `${match.olt_name} (C${match.olt_carte || '?'}/P${match.olt_port || '?'})` : null,
        splitter: match?.splitter_name ? `${match.splitter_name} ${match.splitter_output || ''}`.trim() : null,
        raw: match || null,
        ticketActif: tkMatch || null,
      });
    }
    return list;
  }, [tubeActif, routing, ticketsActifsElement, data?.cable_code, data?.code_cable]);

  // Point GPS calculé pour la localisation OTDR sur un câble
  const pointCoupureOtdr = useMemo(() => {
    if (kind !== 'cable' || distanceOtdr === '' || isNaN(Number(distanceOtdr))) return null;
    return localiserPointSurCable(data.geometrie_json, Number(distanceOtdr), poteauxCarte, equipementsCarte);
  }, [kind, data?.geometrie_json, distanceOtdr, poteauxCarte, equipementsCarte]);

  useEffect(() => {
    if (onPreviewPointCoupure) {
      if (kind === 'cable' && pointCoupureOtdr) {
        onPreviewPointCoupure({
          ...pointCoupureOtdr,
          code_cable: data.code_cable,
          cause: causeCoupure,
        });
      } else {
        onPreviewPointCoupure(null);
      }
    }
  }, [kind, data?.code_cable, pointCoupureOtdr, causeCoupure]);

  if (!selection) return null;

  const brinSel = brinsDuTube.find((b) => b.num === fibreActive) || brinsDuTube[0];

  // Panneau réutilisable des 12 brins d'un tube + boutons d'occupation directe & validation prestataire
  function renderCassetteEtActionsBrin(objetCode, sroCode, cableRef) {
    const ct = colorAt(tubeActif);
    const cf = colorAt(brinSel?.pos || 1);
    const nbOccupesTube = brinsDuTube.filter((b) => b.etat === 'soude' || b.etat === 'joint' || b.etat === 'passage').length;
    const nbReservesTube = brinsDuTube.filter((b) => b.etat === 'reserve').length;

    return (
      <>
        <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200 space-y-1">
          <div className="flex items-center justify-between text-[10px] text-slate-500 pb-1 border-b border-slate-200">
            <span className="font-bold text-[#142D4E]">BRIN &amp; COULEUR</span>
            <span className="font-bold text-slate-600">
              ÉTAT ({nbOccupesTube} occ. {nbReservesTube > 0 ? `· ${nbReservesTube} rés.` : ''})
            </span>
            <span className="font-bold text-emerald-700">DESTINATION</span>
          </div>

          <div className="space-y-1 max-h-[195px] overflow-y-auto pr-0.5">
            {brinsDuTube.map((b) => {
              const cb = colorAt(b.pos);
              const isSel = brinSel?.num === b.num;
              const badgeCls =
                b.etat === 'soude'
                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  : b.etat === 'reserve'
                    ? 'bg-purple-100 text-purple-900 border border-purple-300 animate-pulse'
                    : b.etat === 'hs'
                      ? 'bg-rose-100 text-rose-800 border border-rose-300'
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
                      ? 'bg-sky-50 border-[#0284C7] ring-1 ring-[#0284C7]'
                      : 'bg-white border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <div className="col-span-3 flex items-center gap-1 min-w-0">
                    <span
                      className="px-1.5 py-0.5 rounded text-[10px] font-extrabold shrink-0 border"
                      style={{ backgroundColor: cb.hex, color: cb.fg, borderColor: cb.border }}
                    >
                      F{b.num}
                    </span>
                    <span className="truncate text-slate-600 text-[10px] font-semibold">{cb.nom}</span>
                  </div>

                  <div className="col-span-5 flex items-center justify-center relative">
                    <div className="w-full h-[2.5px] rounded" style={{ backgroundColor: cb.hex }} />
                    <span className={`absolute px-2 py-0.5 rounded-full text-[9.5px] font-extrabold truncate max-w-full ${badgeCls}`}>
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

        {brinSel && (
          <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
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
              </div>
              <span className="font-extrabold text-[#142D4E]">{brinSel.badge}</span>
            </div>

            {/* Si un prestataire travaille dessus ou a fini, GFO peut valider en 1 clic pour passer le brin en OCCUPÉ */}
            {brinSel.ticketActif && onValiderTicketBrin && (
              <div className="bg-purple-50 border border-purple-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-purple-950">
                  <b>{brinSel.ticketActif.reference}</b> ({brinSel.ticketActif.statut})
                  {brinSel.ticketActif.motif_changement_brin && (
                    <div className="text-orange-800 font-semibold mt-0.5">
                      Motif terrain : {brinSel.ticketActif.motif_changement_brin}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onValiderTicketBrin(brinSel.ticketActif, objetCode)}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer"
                >
                  Valider &amp; Mettre Occupé
                </button>
              </div>
            )}

            {/* Occupation directe par GFO en 1 clic */}
            {onOccuperBrin && (
              <div className="space-y-1.5 pt-1 border-t border-slate-200">
                <input
                  type="text"
                  value={destBrinInput}
                  onChange={(e) => setDestBrinInput(e.target.value)}
                  placeholder="Destination (ex. PBO CKYMTT01-044 ou Nom client)..."
                  className="w-full border border-slate-300 bg-white rounded-lg px-2.5 py-1.5 text-xs"
                />
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onOccuperBrin(objetCode, sroCode, cableRef, brinSel, 'occupe', destBrinInput);
                      setDestBrinInput('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                  >
                    Mettre Occupé
                  </button>
                  <button
                    type="button"
                    onClick={() => onOccuperBrin(objetCode, sroCode, cableRef, brinSel, 'libre', '')}
                    className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[11px] font-bold cursor-pointer"
                  >
                    Libérer
                  </button>
                  <button
                    type="button"
                    onClick={() => onOccuperBrin(objetCode, sroCode, cableRef, brinSel, 'hs', destBrinInput || 'Brin coupé / HS')}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300 text-[11px] font-bold cursor-pointer"
                  >
                    Marquer HS
                  </button>
                  {onAssignerBrinTicket && (
                    <button
                      type="button"
                      onClick={() => onAssignerBrinTicket(kind, data, brinSel)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-bold cursor-pointer"
                    >
                      Confier au prestataire
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  // ============================================================================
  // 1. CÂBLE OPTIQUE (3D + Occupation des Brins + Localisateur exact OTDR Coupure/Brûlure)
  // ============================================================================
  if (kind === 'cable') {
    const cap = Math.max(1, Number(data.capacite) || 12);
    const tubesCount = Math.min(24, Math.max(1, Math.ceil(cap / 12)));
    const jointsDuCable = jointsCarte.filter((j) => j.code_cable === data.code_cable);
    const tubeInfo = colorAt(tubeActif);
    const maxLen = Math.max(20, Number(data.longueur_m) || pointCoupureOtdr?.longueur_trace_m || 500);

    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <div className="bg-[#142D4E] text-white px-4 py-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-sky-300 font-bold">
              Câble Optique · {data.fonction || 'DISTRIBUTION'}
            </div>
            <div className="text-base font-extrabold">{data.code_cable}</div>
            <div className="text-xs text-slate-300">
              SRO : {data.sro_code || '-'} · Capacité : {cap} FO ({tubesCount} tube{tubesCount > 1 ? 's' : ''}) · {data.longueur_m || 0} m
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
            onSelectTube={(t) => {
              const cl = Math.min(tubesCount, t);
              setTubeActif(cl);
              setFibreActive((cl - 1) * 12 + 1);
            }}
            callouts={[
              `Gaine PEHD · ${cap} FO`,
              `Tube T${tubeActif} (${tubeInfo.nom})`,
              `${data.longueur_m || 0} m · ${data.nb_joints || 0} joint(s)`,
            ]}
          />

          {/* LOCALISATEUR PRÉCIS DE COUPURE / CÂBLE BRÛLÉ (OTDR OU CLIC CARTE) */}
          <div className="bg-rose-50/80 rounded-xl border border-rose-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-rose-900">
                Localiser une coupure / câble brûlé (OTDR)
              </span>
              <span className="text-[10.5px] font-bold text-rose-700">
                Marqueurs : {data.marqueur_debut || '0m'} -&gt; {data.marqueur_fin || `${maxLen}m`}
              </span>
            </div>
            <p className="text-[11px] text-rose-800 leading-snug">
              Entrez la distance mesurée au réflectomètre (OTDR) ou cliquez directement l&apos;endroit brûlé sur le câble : la carte place une balise rouge sur le poteau exact.
            </p>
            <div className="grid grid-cols-12 gap-2 items-center">
              <div className="col-span-5">
                <input
                  type="number"
                  min="0"
                  max={maxLen * 2}
                  value={distanceOtdr}
                  onChange={(e) => setDistanceOtdr(e.target.value)}
                  placeholder={`Ex. ${Math.round(maxLen / 2)} m`}
                  className="w-full border border-rose-300 bg-white rounded-lg px-2.5 py-1.5 text-xs font-bold text-rose-950"
                />
              </div>
              <div className="col-span-7">
                <select
                  value={causeCoupure}
                  onChange={(e) => setCauseCoupure(e.target.value)}
                  className="w-full border border-rose-300 bg-white rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-800"
                >
                  <option value="cable_brule">Câble brûlé</option>
                  <option value="cable_coupe">Câble coupé / sectionné</option>
                  <option value="cable_vandalise">Câble vandalisé</option>
                </select>
              </div>
            </div>
            <input
              type="range"
              min="0"
              max={maxLen}
              value={Number(distanceOtdr) || 0}
              onChange={(e) => setDistanceOtdr(e.target.value)}
              className="w-full accent-rose-600 cursor-pointer"
            />

            {pointCoupureOtdr && (
              <div className="bg-white rounded-lg border border-rose-200 p-2.5 space-y-1.5 text-xs">
                <div className="font-extrabold text-rose-800 flex items-center justify-between">
                  <span>Point exact à {pointCoupureOtdr.distance_m} m du départ</span>
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${pointCoupureOtdr.lat},${pointCoupureOtdr.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#0284C7] underline text-[11px] font-bold"
                  >
                    Itinéraire GPS -&gt;
                  </a>
                </div>
                <div className="text-[11px] text-slate-700 space-y-0.5">
                  <div>Coordonnées : <b className="font-mono">{pointCoupureOtdr.lat}, {pointCoupureOtdr.lng}</b></div>
                  {pointCoupureOtdr.poteauProche && (
                    <div>Poteau repère : <b className="text-[#142D4E]">{pointCoupureOtdr.poteauProche.code}</b> (à {pointCoupureOtdr.poteauProche.dist_m} m)</div>
                  )}
                  {pointCoupureOtdr.boitierProche && (
                    <div>Boîtier proche : <b>{pointCoupureOtdr.boitierProche.type} {pointCoupureOtdr.boitierProche.code}</b> (à {pointCoupureOtdr.boitierProche.dist_m} m)</div>
                  )}
                </div>
                {onCreerTicket && (
                  <button
                    type="button"
                    onClick={() =>
                      onCreerTicket('cable', {
                        ...data,
                        latitude: pointCoupureOtdr.lat,
                        longitude: pointCoupureOtdr.lng,
                        cause_forcee: causeCoupure,
                        distance_otdr_m: pointCoupureOtdr.distance_m,
                        poteau_proche_code: pointCoupureOtdr.poteauProche?.code || '',
                      })
                    }
                    className="w-full mt-1 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer"
                  >
                    Envoyer équipe réparer à {pointCoupureOtdr.distance_m} m
                  </button>
                )}
              </div>
            )}
          </div>

          {/* SÉLECTION DES TUBES & OCCUPATION DES 12 BRINS DU TUBE */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700">Tubes &amp; Brins du câble</span>
              <span className="font-bold text-[#0284C7]">
                T{tubeActif} ({tubeInfo.nom}) : F{(tubeActif - 1) * 12 + 1} à F{Math.min(cap, tubeActif * 12)}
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
                    onClick={() => {
                      setTubeActif(tNum);
                      setFibreActive((tNum - 1) * 12 + 1);
                    }}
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

            {renderCassetteEtActionsBrin(data.code_cable, data.sro_code, data.code_cable)}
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
                Simuler impact abonnés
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
  // 2. POTEAU / SUPPORT AÉRIEN
  // ============================================================================
  if (kind === 'poteau') {
    const rawAttrs = data.attributes_json;
    const attrs =
      (typeof rawAttrs === 'string'
        ? (() => {
            try { return JSON.parse(rawAttrs); } catch { return {}; }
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
  // 3. BOÎTIER PBO / PBI (Occupation individuelle par port P1..P16 + saut de port HS + validation ticket)
  // ============================================================================
  if (kind === 'pbo') {
    const eq = planData?.equipement || data;
    const portsTotal = Math.max(4, Math.min(16, Number(eq?.ports_total || eq?.capacite) || 8));
    const rawAttrs = eq?.attributes_json;
    const attrsObj =
      (typeof rawAttrs === 'string'
        ? (() => { try { return JSON.parse(rawAttrs); } catch { return {}; } })()
        : rawAttrs) || {};

    // Construire la carte réelle de chaque port individuel (1..portsTotal)
    const portsEtatMap = {};
    if (attrsObj.ports_etat && typeof attrsObj.ports_etat === 'object') {
      Object.entries(attrsObj.ports_etat).forEach(([k, v]) => {
        portsEtatMap[String(k)] = v;
      });
    } else if (Number(eq?.ports_utilises) > 0) {
      for (let p = 1; p <= Math.min(portsTotal, Number(eq.ports_utilises)); p++) {
        portsEtatMap[String(p)] = { etat: 'occupe', client: 'Abonné actif' };
      }
    }

    const nbOccupesReels = Object.values(portsEtatMap).filter((x) => x?.etat === 'occupe').length;
    const nbDefectueux = Object.values(portsEtatMap).filter((x) => x?.etat === 'defectueux').length;
    const portsLibres = Math.max(0, portsTotal - nbOccupesReels - nbDefectueux);
    const poteauPorteur =
      poteauxCarte.find((p) => p.code === eq?.pole_id) ||
      equipementsCarte.find((p) => p.type === 'poteau' && p.code === eq?.pole_id);

    const portSelInfo = portsEtatMap[String(portActif)] || { etat: 'libre', client: '' };
    const ticketSurPort = ticketsActifsElement.find((t) => Number(t.port_assigne) === portActif);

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
          <Visionneuse3dInteractive
            kind="pbo"
            code={eq?.code}
            portsTotal={portsTotal}
            portsUtilises={nbOccupesReels}
            portsEtatMap={portsEtatMap}
            portActif={portActif}
            onSelectPort={(p) => setPortActif(p)}
            callouts={[
              `Occupés : ${nbOccupesReels}/${portsTotal}`,
              `Libres : ${portsLibres}${nbDefectueux > 0 ? ` · HS : ${nbDefectueux}` : ''}`,
              `Port sélectionné : P${portActif}`,
            ]}
          />

          <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-700">
              <span className="font-extrabold uppercase tracking-wider text-[#142D4E]">
                Ports SC/APC ({nbOccupesReels} occupés · {portsLibres} libres)
              </span>
              <span className="text-slate-500">Cliquez le port exact à occuper</span>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {Array.from({ length: portsTotal }).map((_, i) => {
                const pNum = i + 1;
                const pInfo = portsEtatMap[String(pNum)];
                const tkPort = ticketsActifsElement.find((t) => Number(t.port_assigne) === pNum);
                const st = tkPort ? 'reserve' : (pInfo?.etat || 'libre');
                const isSel = portActif === pNum;
                return (
                  <button
                    key={pNum}
                    type="button"
                    onClick={() => setPortActif(pNum)}
                    className={`rounded-lg p-1.5 border text-center transition cursor-pointer ${
                      st === 'occupe'
                        ? 'bg-rose-50 border-rose-300 text-rose-900'
                        : st === 'reserve'
                          ? 'bg-purple-50 border-purple-300 text-purple-900'
                          : st === 'defectueux'
                            ? 'bg-amber-50 border-amber-300 text-amber-900'
                            : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    } ${isSel ? 'ring-2 ring-[#0284C7] shadow-sm scale-[1.03]' : ''}`}
                  >
                    <div className="text-[9.5px] font-bold opacity-80">PORT {pNum}</div>
                    <div
                      className={`mt-0.5 mx-auto w-3.5 h-2 rounded-xs ${
                        st === 'occupe'
                          ? 'bg-rose-500'
                          : st === 'reserve'
                            ? 'bg-purple-500 animate-pulse'
                            : st === 'defectueux'
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                      }`}
                    />
                    <div className="mt-0.5 text-[9.5px] font-extrabold truncate">
                      {st === 'occupe' ? 'Occupé' : st === 'reserve' ? 'Réservé' : st === 'defectueux' ? 'Port HS' : 'Libre'}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Action individuelle sur le port sélectionné (permet de sauter un port cassé!) */}
            {eq?.id && (
              <div className="pt-2 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-extrabold text-[#142D4E]">
                    Port {portActif} :{' '}
                    {ticketSurPort
                      ? `Réservé (${ticketSurPort.reference})`
                      : portSelInfo.etat === 'occupe'
                        ? `Occupé (${portSelInfo.client || 'Abonné'})`
                        : portSelInfo.etat === 'defectueux'
                          ? 'Port HS / Sali (à sauter)'
                          : 'Libre (disponible)'}
                  </span>
                </div>

                {ticketSurPort && onValiderTicketBrin && (
                  <div className="bg-purple-50 border border-purple-200 rounded-lg p-2 flex items-center justify-between gap-2 text-xs">
                    <span className="text-purple-900 font-semibold">
                      Travaux prestataire ({ticketSurPort.statut})
                    </span>
                    <button
                      type="button"
                      onClick={() => onValiderTicketBrin(ticketSurPort, eq.code)}
                      className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                    >
                      Valider &amp; Occuper Port {portActif}
                    </button>
                  </div>
                )}

                {onMajPortIndividuel && (
                  <>
                    <input
                      type="text"
                      value={clientPortInput}
                      onChange={(e) => setClientPortInput(e.target.value)}
                      placeholder={`Client / Ligne sur Port ${portActif} (optionnel)...`}
                      className="w-full border border-slate-300 bg-white rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onMajPortIndividuel(eq, portActif, 'occupe', clientPortInput);
                          setClientPortInput('');
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Occuper Port {portActif}
                      </button>
                      <button
                        type="button"
                        onClick={() => onMajPortIndividuel(eq, portActif, 'libre', '')}
                        className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[11px] font-bold cursor-pointer"
                      >
                        Libérer
                      </button>
                      <button
                        type="button"
                        onClick={() => onMajPortIndividuel(eq, portActif, 'defectueux', 'Port défectueux / sali')}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-900 text-[11px] font-bold cursor-pointer"
                      >
                        Port HS (Sauter)
                      </button>
                      {onCreerTicket && (
                        <button
                          type="button"
                          onClick={() => onCreerTicket('pbo', { ...eq, port_assigne: portActif })}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-bold cursor-pointer"
                        >
                          Confier Port {portActif}
                        </button>
                      )}
                    </div>
                  </>
                )}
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
              <div className="text-[10px] text-slate-500 uppercase">Navigation Terrain</div>
              {eq?.latitude && eq?.longitude ? (
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${eq.latitude},${eq.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-bold text-[#0284C7] underline"
                >
                  Itinéraire Google Maps -&gt;
                </a>
              ) : (
                <div className="font-bold text-slate-500">-</div>
              )}
            </div>
          </div>

          {onCreerTicket && (
            <button
              type="button"
              onClick={() => onCreerTicket('pbo', eq)}
              className="w-full px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
            >
              Signaler panne / Densification PBO
            </button>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // 4. BOÎTIER SPC / JOINT IP68 (Occupation directe + Réservation & Validation Prestataire)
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
            SRO : {eqSpc?.sro_code || '-'} · Poteau : {eqSpc?.pole_id || '-'} · {routing.length} liaison(s)
          </div>
        </div>
        {onFermer && (
          <button onClick={onFermer} className="text-slate-300 hover:text-white text-lg font-bold leading-none px-1 cursor-pointer">&times;</button>
        )}
      </div>

      <div className="p-3.5 space-y-3">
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

        <div>
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 mb-1.5">
            <span>Cassette d&apos;épissurage (Tube 1 à {nbTubes})</span>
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

        {renderCassetteEtActionsBrin(codeSpc, eqSpc?.sro_code, eqSpc?.cable_code)}

        <div className="flex flex-wrap gap-2 pt-1">
          {onUtiliserBrin && brinSel && (
            <button
              type="button"
              onClick={() => onUtiliserBrin(codeSpc, eqSpc?.sro_code, brinSel)}
              className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold cursor-pointer"
            >
              Affecter brin à un joint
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
    </div>
  );
}
