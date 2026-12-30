import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { telechargerFicheInterventionPdf, telechargerRapportDirectionPdf } from '../lib/ficheInterventionPdf.js';
import InspecteurElementReseau from '../components/InspecteurElementReseau.jsx';

const COULEURS_FIBRES = {
  1: { nom: 'Bleu', hex: '#2563EB', texte: '#FFFFFF' },
  2: { nom: 'Orange', hex: '#F97316', texte: '#FFFFFF' },
  3: { nom: 'Vert', hex: '#16A34A', texte: '#FFFFFF' },
  4: { nom: 'Marron', hex: '#92400E', texte: '#FFFFFF' },
  5: { nom: 'Gris', hex: '#64748B', texte: '#FFFFFF' },
  6: { nom: 'Blanc', hex: '#F8FAFC', texte: '#0F172A' },
  7: { nom: 'Rouge', hex: '#DC2626', texte: '#FFFFFF' },
  8: { nom: 'Noir', hex: '#0F172A', texte: '#FFFFFF' },
  9: { nom: 'Jaune', hex: '#EAB308', texte: '#0F172A' },
  10: { nom: 'Violet', hex: '#9333EA', texte: '#FFFFFF' },
  11: { nom: 'Rose', hex: '#EC4899', texte: '#FFFFFF' },
  12: { nom: 'Turquoise', hex: '#06B6D4', texte: '#0F172A' },
};

function getCouleurFibre(num) {
  if (!num) return { nom: '', hex: '#E2E8F0', texte: '#334155' };
  const idx = ((Number(num) - 1) % 12) + 1;
  return COULEURS_FIBRES[idx] || COULEURS_FIBRES[1];
}

const CAUSES = [
  { val: 'cable_brule', label: 'Câble brûlé' },
  { val: 'cable_coupe', label: 'Câble coupé / sectionné' },
  { val: 'cable_vandalise', label: 'Câble vandalisé' },
  { val: 'pbo_sature', label: 'PBO saturé' },
  { val: 'poteau_endommage', label: 'Poteau endommagé' },
  { val: 'defaut_soudure', label: 'Défaut soudure / atténuation' },
  { val: 'densification', label: 'Densification PBO' },
  { val: 'autre', label: 'Autre' },
];

const STATUT_BADGE = {
  ouvert: 'bg-slate-100 text-slate-700',
  assigne: 'bg-sky-100 text-sky-800',
  en_route: 'bg-amber-100 text-amber-800',
  sur_place: 'bg-indigo-100 text-indigo-800',
  diagnostique: 'bg-purple-100 text-purple-800',
  repare: 'bg-teal-100 text-teal-800',
  cloture: 'bg-emerald-100 text-emerald-800',
  rejete: 'bg-rose-100 text-rose-800',
};

const toArr = (v) => (Array.isArray(v) ? v : []);

export default function ReseauFtth() {
  const { compte } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const role = compte?.role || '';
  const peutGererGfo = ['super_admin', 'admin', 'gfo', 'logistique'].includes(role);
  const estPrestataire = role === 'prestataire';

  const validTabs = ['carte', 'plan', 'tickets', 'stock', 'direction', 'alertes'];
  const tabUrl = searchParams.get('tab');
  const [onglet, setOngletState] = useState(
    validTabs.includes(tabUrl) ? tabUrl : (estPrestataire ? 'tickets' : 'carte')
  );

  function setOnglet(nextTab) {
    setOngletState(nextTab);
    setSearchParams({ tab: nextTab }, { replace: true });
  }

  const [ongletTicketsStatut, setOngletTicketsStatut] = useState('actifs');
  const liveVersionRef = useRef(null);

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t && validTabs.includes(t) && t !== onglet) {
      setOngletState(t);
    }
    const tkParam = searchParams.get('ticket');
    if (tkParam && tickets.length > 0) {
      const found = tickets.find(
        (x) => String(x.reference || '').toUpperCase() === tkParam.toUpperCase() || String(x.id) === tkParam
      );
      if (found) {
        setModalDetailTicket(found);
      }
    }
  }, [searchParams, tickets.length]);

  // Synchronisation Temps Réel Redis (~1ms) : rafraîchit automatiquement dès qu'une photo, un statut ou un stock change
  useEffect(() => {
    let monte = true;
    const pollRedis = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const rv = await api.get('/ftth/live-version');
        if (!monte || !rv || typeof rv.version !== 'number') return;
        if (liveVersionRef.current !== null && rv.version !== liveVersionRef.current) {
          liveVersionRef.current = rv.version;
          dashCacheRef.current.clear();
          carteCacheRef.current.clear();
          chargerTout(undefined, true);
          if (onglet === 'carte') chargerCarte(true);
        } else if (liveVersionRef.current === null) {
          liveVersionRef.current = rv.version;
        }
      } catch {}
    };
    pollRedis();
    const timer = setInterval(pollRedis, 5000);
    return () => {
      monte = false;
      clearInterval(timer);
    };
  }, [onglet, villeFiltre]);
  const [dash, setDash] = useState(null);
  const [carteData, setCarteData] = useState({ cables: [], equipements: [], poteaux: [], zis: [], joints: [], tickets_actifs: [] });
  const [tickets, setTickets] = useState([]);
  const [stockTampon, setStockTampon] = useState({ periode_mois: new Date().toISOString().slice(0, 7), lignes: [] });
  const [villeFiltre, setVilleFiltre] = useState('');
  const [sroFiltre, setSroFiltre] = useState('');
  const [simulationCoupure, setSimulationCoupure] = useState(null);
  const [villeImport, setVilleImport] = useState('Matoto');
  const [nouvelleVilleNom, setNouvelleVilleNom] = useState('');
  const [recherche, setRecherche] = useState('');
  const [avecPoteaux, setAvecPoteaux] = useState(false);
  const [avecZi, setAvecZi] = useState(false);
  const [avecHeatmap, setAvecHeatmap] = useState(false);
  const [avecEquipesLive, setAvecEquipesLive] = useState(false);
  const [equipesLive, setEquipesLive] = useState([]);
  const [fondSatellite, setFondSatellite] = useState(false);
  const [pleinEcranCarte, setPleinEcranCarte] = useState(false);

  // Studio Réseau (dessin direct sur la carte sans QGIS)
  const [studioActif, setStudioActif] = useState(false);
  const [studioOutil, setStudioOutil] = useState(''); // 'sro' | 'spc' | 'pbo' | 'poteau' | 'cable' | 'zi'
  const [studioPoints, setStudioPoints] = useState([]);
  const [studioCapa, setStudioCapa] = useState(48);
  const [studioFonction, setStudioFonction] = useState('DISTRIBUTION');
  const [studioCode, setStudioCode] = useState('');
  const [studioEnCours, setStudioEnCours] = useState(false);

  const [analyseIaEnCours, setAnalyseIaEnCours] = useState(false);
  const [charge, setCharge] = useState(true);
  const [message, setMessage] = useState(null);
  const [erreur, setErreur] = useState(null);

  // Sélection interactive directe sur la carte (SPC, PBO, Câble, Poteau, Joint)
  const [selectionCarte, setSelectionCarte] = useState(null);
  const [planCarte, setPlanCarte] = useState(null);
  const [chargementPlanCarte, setChargementPlanCarte] = useState(false);
  const [pointCoupurePreview, setPointCoupurePreview] = useState(null);
  const [filtresCouches, setFiltresCouches] = useState({
    trunk: true, dist: true, spc: true, pbo: true, saturesOnly: false, pannes: true,
  });

  // Plan de boîte détaillé
  const [codeBoite, setCodeBoite] = useState('CKYMTT01-SPC144-01');
  const [planBoite, setPlanBoite] = useState(null);
  const [voirTableauTechnique, setVoirTableauTechnique] = useState(false);
  const [filtreFibre, setFiltreFibre] = useState('');
  const [formSoudure, setFormSoudure] = useState({
    cable_entrant: '', tube_entrant: 1, fibre_entrant: 1, action: 'Splice',
    cable_sortant: '', tube_sortant: 1, fibre_sortant: 1, pbo_destination: '',
  });

  // Modals / formulaires
  const [modalTicket, setModalTicket] = useState(false);
  const [formTicket, setFormTicket] = useState({
    sro_code: '', element_type: 'cable', element_code: '', tube_assigne: '', fibre_assignee: '', port_assigne: '',
    priorite: 'haute', cause: 'cable_coupe', titre: '', description: '', latitude: '', longitude: '',
    distance_otdr_m: '', poteau_proche_code: '',
    prestataire_compte_id: '', mode_materiel: 'stock_tampon',
  });

  const [modalJoint, setModalJoint] = useState(null);
  const [modalDetailTicket, setModalDetailTicket] = useState(null);
  const [lightboxPhoto, setLightboxPhoto] = useState(null);
  const [brokenImgUrls, setBrokenImgUrls] = useState({});
  const [formDetailTicket, setFormDetailTicket] = useState({
    diagnostic: '', travaux_effectues: '', requisition_statut: 'aucune', stockId: '', matCode: '', matQte: 1,
    tube_assigne: '', fibre_assignee: '', tube_reel: '', fibre_reelle: '', motif_changement_brin: '',
  });
  const [formJoint, setFormJoint] = useState({
    code_cable: '', latitude: '', longitude: '', marqueur_cable: '', longueur_remplacee_m: '', notes: '',
  });

  const [modalElement, setModalElement] = useState(false);
  const [formElement, setFormElement] = useState({
    categorie: 'equipement', type: 'pbo', code: '', sro_code: '', trunk: '',
    capacite: 8, ports_total: 8, ports_utilises: 0, cable_code: '', pole_id: '',
    latitude: '', longitude: '', fonction: 'DISTRIBUTION', longueur_m: 0, marqueur_debut: '', marqueur_fin: '',
  });

  const [formDotation, setFormDotation] = useState({
    prestataire_compte_id: '', article_code: 'JOINT-144', article_nom: 'Manchon / Joint de réparation',
    unite: 'u', quantite: 5, seuil_alerte: 2,
  });

  const [importEnCours, setImportEnCours] = useState(false);
  const [inclurePoteauxImport, setInclurePoteauxImport] = useState(true);
  const [formParams, setFormParams] = useState({
    seuil_alerte_joints: 3, seuil_alerte_pannes: 5, garantie_jours_defaut: 60, mode_materiel_defaut: 'stock_tampon',
  });

  // SAV Abonnés MOONA & Escalade GFO
  const [savData, setSavData] = useState({ tickets_sav: [], lignes: [] });
  const [savCharge, setSavCharge] = useState(false);
  const [formLigne, setFormLigne] = useState({
    numero_ligne: '', nom_abonne: '', telephone: '', ville_zone: 'Matoto', quartier: '', pbo_code: '', pbo_port: '',
  });
  const [modalEscalade, setModalEscalade] = useState(null);
  const [formEscalade, setFormEscalade] = useState({ motif_escalade: '', cause: 'cable_coupe' });

  async function chargerSavMoona() {
    if (!peutGererSavMoona) return;
    setSavCharge(true);
    try {
      const res = await api.get('/ftth/moona-sav');
      setSavData({
        tickets_sav: toArr(res?.tickets_sav),
        lignes: toArr(res?.lignes),
      });
    } catch (err) {
      setErreur(err.message);
    } finally {
      setSavCharge(false);
    }
  }

  useEffect(() => {
    if (onglet === 'sav' && peutGererSavMoona) {
      chargerSavMoona();
    }
  }, [onglet]);

  async function enregistrerLigneAbonne(e) {
    e.preventDefault();
    setErreur(null);
    try {
      await api.post('/ftth/moona-sav/lignes', {
        ...formLigne,
        pbo_port: formLigne.pbo_port ? Number(formLigne.pbo_port) : null,
      });
      setMessage(`Ligne abonné ${formLigne.numero_ligne.toUpperCase()} enregistrée.`);
      setFormLigne({ numero_ligne: '', nom_abonne: '', telephone: '', ville_zone: villeFiltre || 'Matoto', quartier: '', pbo_code: '', pbo_port: '' });
      chargerSavMoona();
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function changerStatutSav(id, statut) {
    setErreur(null);
    try {
      await api.patch(`/ftth/moona-sav/${id}`, { statut });
      setMessage('Statut du ticket SAV MOONA mis à jour.');
      chargerSavMoona();
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function confirmerEscaladeGfo(e) {
    e.preventDefault();
    if (!modalEscalade) return;
    setErreur(null);
    try {
      const res = await api.post(`/ftth/moona-sav/${modalEscalade.id}/escalader-gfo`, formEscalade);
      setMessage(res.message || 'Ticket escaladé vers GFO Guinée.');
      setModalEscalade(null);
      setFormEscalade({ motif_escalade: '', cause: 'cable_coupe' });
      viderCacheLocal();
      chargerSavMoona();
      chargerTout(undefined, true);
    } catch (err) {
      setErreur(err.message);
    }
  }

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayerRef = useRef(null);
  const layerGroupRef = useRef(null);
  const overlayGroupRef = useRef(null);
  const drawGroupRef = useRef(null);
  const lastFitKeyRef = useRef('');
  const dashSeqRef = useRef(0);
  const carteSeqRef = useRef(0);
  const dashCacheRef = useRef(new Map());
  const carteCacheRef = useRef(new Map());
  const prefetchedRef = useRef(false);
  const studioStateRef = useRef({ studioActif: false, studioOutil: '', villeFiltre: '', sroFiltre: '', studioCapa: 48, studioCode: '' });

  function viderCacheLocal() {
    dashCacheRef.current.clear();
    carteCacheRef.current.clear();
  }

  studioStateRef.current = { studioActif, studioOutil, villeFiltre, sroFiltre, studioCapa, studioCode };

  function calcLongueurMetres(pts) {
    if (!Array.isArray(pts) || pts.length < 2) return 0;
    const R = 6371000;
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const [lat1, lon1] = pts[i - 1];
      const [lat2, lon2] = pts[i];
      const dLat = ((lat2 - lat1) * Math.PI) / 180;
      const dLon = ((lon2 - lon1) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
      total += 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }
    return Math.round(total);
  }

  async function poserPointStudio(outil, lat, lng) {
    const st = studioStateRef.current;
    const ville = st.villeFiltre || 'Matoto';
    const sro = st.sroFiltre || `${ville.toUpperCase().slice(0, 6)}01`;
    const prefix = outil.toUpperCase();
    const codeAuto = st.studioCode.trim() || `${sro}-${prefix}-${String(Date.now()).slice(-4)}`;
    setStudioEnCours(true);
    setErreur(null);
    try {
      if (outil === 'sro') {
        await api.post('/ftth/zones', {
          ville_zone: ville,
          type: 'sro',
          code: codeAuto,
          nom: codeAuto,
          latitude: lat,
          longitude: lng,
        });
        setMessage(`Armoire SRO "${codeAuto}" posée sur la carte (${ville}).`);
      } else {
        await api.post('/ftth/equipements', {
          ville_zone: ville,
          type: outil,
          code: codeAuto,
          sro_code: sro,
          capacite: outil === 'spc' ? Number(st.studioCapa) || 48 : outil === 'pbo' ? 16 : 0,
          ports_total: outil === 'pbo' ? 16 : 0,
          latitude: lat,
          longitude: lng,
          source: 'console',
        });
        setMessage(`${prefix} "${codeAuto}" posé directement sur la carte.`);
      }
      setStudioCode('');
      viderCacheLocal();
      chargerTout(st.villeFiltre, true);
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message);
    } finally {
      setStudioEnCours(false);
    }
  }

  async function enregistrerTraceStudio() {
    if (studioOutil === 'cable' && studioPoints.length < 2) {
      setErreur('Cliquez au moins 2 points sur la carte pour tracer un câble.');
      return;
    }
    if (studioOutil === 'zi' && studioPoints.length < 3) {
      setErreur('Cliquez au moins 3 sommets sur la carte pour délimiter une Zone ZI.');
      return;
    }
    const ville = villeFiltre || 'Matoto';
    const sro = sroFiltre || `${ville.toUpperCase().slice(0, 6)}01`;
    setStudioEnCours(true);
    setErreur(null);
    try {
      if (studioOutil === 'cable') {
        const longM = calcLongueurMetres(studioPoints);
        const codeCab = studioCode.trim() || `${sro}-${studioCapa}FO-${String(Date.now()).slice(-3)}`;
        await api.post('/ftth/cables', {
          ville_zone: ville,
          code_cable: codeCab,
          sro_code: sro,
          fonction: studioFonction,
          capacite: Number(studioCapa) || 48,
          longueur_m: longM,
          geometrie_json: JSON.stringify(studioPoints),
          statut: 'Planifié',
          source: 'console',
        });
        setMessage(`Câble "${codeCab}" (${studioCapa} FO · ${longM} m) enregistré directement sur la carte.`);
      } else if (studioOutil === 'zi') {
        const codeZi = studioCode.trim() || `ZI-${sro}-${String(Date.now()).slice(-3)}`;
        await api.post('/ftth/zones', {
          ville_zone: ville,
          type: 'zi',
          code: codeZi,
          parent_code: sro,
          nb_el_zone: 40,
          latitude: studioPoints[0][0],
          longitude: studioPoints[0][1],
          geometrie_json: JSON.stringify(studioPoints),
        });
        setMessage(`Zone d'Influence "${codeZi}" dessinée et enregistrée.`);
      }
      setStudioPoints([]);
      setStudioCode('');
      viderCacheLocal();
      chargerTout(villeFiltre, true);
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message);
    } finally {
      setStudioEnCours(false);
    }
  }

  async function genererSouduresAutoStudio() {
    const cible = selectionCarte?.data?.code || codeBoite || '';
    if (!cible) {
      setErreur('Sélectionnez d\'abord un boîtier SPC sur la carte pour générer ses soudures.');
      return;
    }
    const capa = Number(selectionCarte?.data?.capacite) || Number(studioCapa) || 48;
    const validCapa = [12, 24, 48, 144].includes(capa) ? capa : 48;
    const cab = selectionCarte?.data?.cable_code || `${sroFiltre || 'SRO1'}-${validCapa}FO-01`;
    setStudioEnCours(true);
    try {
      const res = await api.post('/ftth/studio/auto-routing', {
        objet_nom: cible,
        cable_entrant: cab,
        capacite: validCapa,
        ville_zone: villeFiltre || null,
        sro_code: selectionCarte?.data?.sro_code || sroFiltre || null,
      });
      setMessage(res.message || `Soudures générées automatiquement pour ${cible}.`);
      if (selectionCarte) {
        const p = await api.get(`/ftth/plan-boite/${encodeURIComponent(cible)}`);
        setPlanCarte(p);
      }
    } catch (err) {
      setErreur(err.message);
    } finally {
      setStudioEnCours(false);
    }
  }

  async function lancerDiagnosticPhotoIa(file) {
    if (!file) return;
    setAnalyseIaEnCours(true);
    setErreur(null);
    try {
      const fd = new FormData();
      fd.append('photo', file);
      fd.append('contexte', `${formTicket.element_type} ${formTicket.element_code || ''}`);
      const res = await api.post('/ftth/tickets/diagnostic-ia', fd);
      setFormTicket((prev) => ({
        ...prev,
        cause: res.cause || prev.cause,
        priorite: res.priorite || prev.priorite,
        titre: res.titre || prev.titre,
        description: res.diagnostic || prev.description,
      }));
      setMessage(`Diagnostic Photo IA complété (${res.confiance || 85}% confiance) : cause et description pré-remplies.`);
    } catch (err) {
      setErreur(err.message);
    } finally {
      setAnalyseIaEnCours(false);
    }
  }

  async function selectionnerSurCarte(sel) {
    setSelectionCarte(sel);
    if (!sel || sel.kind !== 'cable') {
      setPointCoupurePreview(null);
    }
    setTimeout(() => {
      try { mapRef.current?.invalidateSize(); } catch {}
    }, 80);
    if (!sel) {
      setPlanCarte(null);
      return;
    }
    if (sel.kind === 'spc' || sel.kind === 'pbo' || sel.kind === 'joint' || sel.kind === 'cable') {
      const code = sel.data?.code || sel.data?.code_joint || sel.data?.code_cable;
      if (!code) return;
      setChargementPlanCarte(true);
      try {
        const res = await api.get(`/ftth/plan-boite/${encodeURIComponent(code)}`);
        setPlanCarte(res);
      } catch {
        setPlanCarte({ code, equipement: sel.data, routing: [], tickets: [] });
      } finally {
        setChargementPlanCarte(false);
      }
    } else {
      setPlanCarte(null);
    }
  }

  async function occuperBrinDirect(objetCode, sroCode, cableRef, brin, etat, destination, depuisCarte = true) {
    setErreur(null);
    try {
      const res = await api.post('/ftth/occuper-brin', {
        objet_nom: objetCode,
        cable_code: cableRef || objetCode,
        sro_code: sroCode || sroFiltre || null,
        ville_zone: villeFiltre || null,
        tube: brin.tube,
        fibre: brin.num,
        etat,
        destination: destination || null,
      });
      const labelEtat = etat === 'occupe' ? 'Occupé' : etat === 'hs' ? 'Marqué HS' : 'Libéré';
      setMessage(`Brin F${brin.num} (Tube ${brin.tube}) sur ${objetCode} -> ${labelEtat}.`);
      viderCacheLocal();
      if (depuisCarte) {
        setPlanCarte(res);
      } else {
        setPlanBoite(res);
      }
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function majPortIndividuelDirect(eq, port, etat, client, depuisCarte = true) {
    setErreur(null);
    try {
      const res = await api.post(`/ftth/equipements/${eq.id}/port`, {
        port,
        etat,
        client: client || null,
      });
      const labelEtat = etat === 'occupe' ? 'Occupé' : etat === 'defectueux' ? 'Marqué HS' : 'Libéré';
      if (res.sature) {
        setErreur(`ALERTE SATURATION : Le boîtier PBO ${eq.code} est désormais SATURÉ (${res.ports_utilises}/${res.ports_total} ports occupés) ! Densification recommandée.`);
      } else {
        setMessage(`PBO ${eq.code} · Port ${port} -> ${labelEtat} (${res.ports_utilises}/${res.ports_total} occupés).`);
      }
      viderCacheLocal();
      if (depuisCarte) {
        const p = await api.get(`/ftth/plan-boite/${encodeURIComponent(eq.code)}`);
        setPlanCarte(p);
        setSelectionCarte((prev) => (prev ? { ...prev, data: res.equipement || prev.data } : prev));
      } else {
        ouvrirPlanBoite(eq.code);
      }
      chargerTout(undefined, true);
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function validerTicketBrinDirect(ticket, objetCode, depuisCarte = true) {
    setErreur(null);
    try {
      await api.patch(`/ftth/tickets/${ticket.id}`, {
        statut: 'cloture',
        brin_valide_gfo: true,
      });
      setMessage(`Travaux ${ticket.reference} validés : le brin / port est désormais officiellement Occupé.`);
      viderCacheLocal();
      if (objetCode) {
        const p = await api.get(`/ftth/plan-boite/${encodeURIComponent(objetCode)}`);
        if (depuisCarte) setPlanCarte(p);
        else setPlanBoite(p);
      }
      chargerTout(undefined, true);
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message);
    }
  }

  function distanceClicSurCable(pts, latlng) {
    if (!Array.isArray(pts) || pts.length < 2 || !latlng) return 0;
    let bestDist = Infinity;
    let bestAlong = 0;
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const segLen = calcLongueurMetres([a, b]);
      const dx = b[1] - a[1];
      const dy = b[0] - a[0];
      const denom = dx * dx + dy * dy;
      const t = denom > 0 ? Math.max(0, Math.min(1, ((latlng.lng - a[1]) * dx + (latlng.lat - a[0]) * dy) / denom)) : 0;
      const proj = [a[0] + dy * t, a[1] + dx * t];
      const d = calcLongueurMetres([proj, [latlng.lat, latlng.lng]]);
      if (d < bestDist) {
        bestDist = d;
        bestAlong = acc + segLen * t;
      }
      acc += segLen;
    }
    return Math.round(bestAlong);
  }

  async function affecterBrinJoint(objetCode, sroCode, brin, depuisCarte = true) {
    try {
      await api.post('/ftth/routing', {
        sro_code: sroCode || sroFiltre || 'CKYMTT01',
        cable_entrant: brin?.raw?.cable_entrant || brin?.cableIn || 'CKYMTT01-144FO-01',
        tube_entrant: brin.tube,
        fibre_entrant: brin.num,
        action: 'Joint',
        objet_nom: objetCode,
        cable_sortant: `JOINT-${objetCode}`,
        tube_sortant: brin.tube,
        fibre_sortant: brin.pos,
        pbo_destination: 'Réparation / Joint actif',
      });
      setMessage(`Brin F${brin.num} (Tube ${brin.tube}) affecté au joint sur ${objetCode}.`);
      if (depuisCarte) {
        const res = await api.get(`/ftth/plan-boite/${encodeURIComponent(objetCode)}`);
        setPlanCarte(res);
      } else {
        ouvrirPlanBoite(objetCode);
      }
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function majPortsPboDirect(eq, nbPorts, depuisCarte = true) {
    try {
      await api.patch(`/ftth/equipements/${eq.id}`, { ports_utilises: nbPorts });
      setMessage(`PBO ${eq.code} mis à jour : ${nbPorts}/${eq.ports_total || 8} ports occupés.`);
      viderCacheLocal();
      if (depuisCarte) {
        const res = await api.get(`/ftth/plan-boite/${encodeURIComponent(eq.code)}`);
        setPlanCarte(res);
      } else {
        ouvrirPlanBoite(eq.code);
      }
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message);
    }
  }

  function ouvrirModalTicketDepuisElement(kindElem, item, brinOption = null) {
    const typeClean = kindElem === 'pbi' ? 'pbo' : (kindElem === 'joint' ? 'spc' : kindElem);
    const codeElem = item?.code || item?.code_cable || item?.code_joint || '';
    const tNum = brinOption?.tube ? String(brinOption.tube) : '';
    const fNum = brinOption?.num ? String(brinOption.num) : '';
    const pNum = item?.port_assigne ? String(item.port_assigne) : '';
    const otdrM = item?.distance_otdr_m !== undefined ? String(item.distance_otdr_m) : '';
    const potCode = item?.poteau_proche_code || '';
    const causeInit = item?.cause_forcee || (brinOption ? 'defaut_soudure' : typeClean === 'pbo' && pNum ? 'densification' : 'cable_coupe');

    setFormTicket((prev) => ({
      ...prev,
      element_type: ['cable', 'spc', 'pbo', 'poteau'].includes(typeClean) ? typeClean : 'autre',
      element_code: codeElem,
      tube_assigne: tNum,
      fibre_assignee: fNum,
      port_assigne: pNum,
      distance_otdr_m: otdrM,
      poteau_proche_code: potCode,
      sro_code: item?.sro_code || sroFiltre || '',
      latitude: item?.latitude ? String(item.latitude) : '',
      longitude: item?.longitude ? String(item.longitude) : '',
      cause: causeInit,
      titre: otdrM
        ? `Coupure à ${otdrM} m sur ${codeElem}${potCode ? ` (Poteau ${potCode})` : ''}`
        : brinOption
          ? `Soudure Tube ${tNum} / Brin F${fNum} sur ${codeElem}`
          : pNum
            ? `Raccordement / Densification Port ${pNum} sur ${codeElem}`
            : `Intervention ${typeClean.toUpperCase()} ${codeElem}`,
      description: otdrM
        ? `Point exact localisé à ${otdrM} m du départ du câble ${codeElem}${potCode ? ` · Poteau repère le plus proche : ${potCode}` : ''}. Coordonnées GPS : ${item?.latitude}, ${item?.longitude}.`
        : brinOption
          ? `Consigne GFO : utiliser le Tube ${tNum} / Brin F${fNum} sur ${codeElem} (destination : ${brinOption.cible || 'à raccorder'}).`
          : prev.description,
    }));
    setModalTicket(true);
  }

  async function chargerTout(villeOverride, forceFresh = false) {
    const v = villeOverride !== undefined ? villeOverride : villeFiltre;
    const seq = ++dashSeqRef.current;
    const cacheKey = v || '__ALL__';

    // Affichage instantané (0ms) depuis le cache mémoire si disponible
    const cached = !forceFresh ? dashCacheRef.current.get(cacheKey) : null;
    if (cached) {
      setDash(cached.d);
      setTickets(cached.t);
      setStockTampon(cached.st);
      setCharge(false);
    } else {
      setCharge(true);
    }

    setErreur(null);
    try {
      const qv = v ? `?ville_zone=${encodeURIComponent(v)}` : '';
      const [d, t, st] = await Promise.all([
        api.get(`/ftth/dashboard${qv}`),
        api.get('/ftth/tickets'),
        api.get('/ftth/stock-tampon'),
      ]);
      // Anti-décalage : ignorer toute réponse obsolète arrivée après un changement de ville
      if (seq !== dashSeqRef.current) return;

      const tArr = Array.isArray(t) ? t : [];
      const stObj = st || { periode_mois: new Date().toISOString().slice(0, 7), lignes: [] };
      dashCacheRef.current.set(cacheKey, { d, t: tArr, st: stObj, at: Date.now() });

      setDash(d);
      if (d?.parametres) {
        setFormParams({
          seuil_alerte_joints: d.parametres.seuil_alerte_joints ?? 3,
          seuil_alerte_pannes: d.parametres.seuil_alerte_pannes ?? 5,
          garantie_jours_defaut: d.parametres.garantie_jours_defaut ?? 60,
          mode_materiel_defaut: d.parametres.mode_materiel_defaut ?? 'stock_tampon',
        });
      }
      setTickets(tArr);
      setStockTampon(stObj);

      // Préchargement silencieux des autres villes en arrière-plan (bascule 0ms garantie)
      if (!prefetchedRef.current && Array.isArray(d?.villes_zones) && d.villes_zones.length > 0) {
        prefetchedRef.current = true;
        setTimeout(() => {
          d.villes_zones.slice(0, 3).forEach(async (vz) => {
            const pKey = `${vz}|||0|0`;
            if (!carteCacheRef.current.has(pKey)) {
              try {
                const [dv, cv] = await Promise.all([
                  api.get(`/ftth/dashboard?ville_zone=${encodeURIComponent(vz)}`),
                  api.get(`/ftth/carte?ville_zone=${encodeURIComponent(vz)}`),
                ]);
                dashCacheRef.current.set(vz, { d: dv, t: tArr, st: stObj, at: Date.now() });
                carteCacheRef.current.set(pKey, cv);
              } catch {}
            }
          });
        }, 1200);
      }
    } catch (e) {
      if (seq === dashSeqRef.current) {
        setErreur(e.message || 'Impossible de charger le module Réseau FTTH.');
      }
    } finally {
      if (seq === dashSeqRef.current) setCharge(false);
    }
  }

  async function chargerCarte(forceFresh = false) {
    const seq = ++carteSeqRef.current;
    const cKey = `${villeFiltre}|${sroFiltre}|${recherche}|${avecPoteaux ? '1' : '0'}|${avecZi ? '1' : '0'}`;

    const cached = !forceFresh ? carteCacheRef.current.get(cKey) : null;
    if (cached) {
      setCarteData(cached);
    }

    try {
      const params = new URLSearchParams();
      if (villeFiltre) params.set('ville_zone', villeFiltre);
      if (sroFiltre) params.set('sro', sroFiltre);
      if (recherche) params.set('q', recherche);
      if (avecPoteaux) params.set('avec_poteaux', '1');
      if (avecZi) params.set('avec_zi', '1');
      const res = await api.get(`/ftth/carte?${params.toString()}`);
      // Anti-décalage : ignorer toute réponse obsolète
      if (seq !== carteSeqRef.current) return;
      const clean = res || { cables: [], equipements: [], poteaux: [], zis: [], joints: [], tickets_actifs: [] };
      carteCacheRef.current.set(cKey, clean);
      setCarteData(clean);
    } catch (e) {
      if (seq === carteSeqRef.current) setErreur(e.message);
    }
  }

  async function simulerCoupureCable(codeCable) {
    if (!codeCable) return;
    setErreur(null);
    try {
      const entId = dash?.entreprise_id || compte?.entreprise_id || 1;
      const r = await fetch(`/sig-api/sig/simuler-coupure?entreprise_id=${entId}&code_cable=${encodeURIComponent(codeCable)}`);
      if (!r.ok) throw new Error('Moteur Python SIG indisponible.');
      const data = await r.json();
      setSimulationCoupure(data);
    } catch (e) {
      setErreur(e.message);
    }
  }

  async function creerNouvelleVille(e) {
    e.preventDefault();
    if (!nouvelleVilleNom.trim()) return;
    try {
      await api.post('/ftth/villes', { nom: nouvelleVilleNom.trim() });
      const created = nouvelleVilleNom.trim();
      setNouvelleVilleNom('');
      setVilleFiltre(created);
      setVilleImport(created);
      setMessage(`Nouvelle ville "${created}" créée. Vous pouvez importer un .gpkg ou créer vos éléments de zéro.`);
      chargerTout(created);
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function ouvrirPlanBoite(code) {
    if (!code) return;
    setCodeBoite(code);
    setOnglet('plan');
    try {
      const res = await api.get(`/ftth/plan-boite/${encodeURIComponent(code)}`);
      setPlanBoite(res);
    } catch (e) {
      setErreur(e.message);
    }
  }

  useEffect(() => {
    chargerTout(villeFiltre);
  }, [villeFiltre]);

  useEffect(() => {
    chargerCarte();
  }, [villeFiltre, sroFiltre, avecPoteaux, avecZi]);

  // Charger les équipes GPS live quand activé
  useEffect(() => {
    if (!avecEquipesLive) {
      setEquipesLive([]);
      return;
    }
    let actif = true;
    const fetchLive = async () => {
      try {
        const res = await api.get('/ftth/equipes-live');
        if (actif) setEquipesLive(Array.isArray(res?.equipes) ? res.equipes : []);
      } catch {}
    };
    fetchLive();
    const timer = setInterval(fetchLive, 15000);
    return () => { actif = false; clearInterval(timer); };
  }, [avecEquipesLive]);

  // Bascule Plan / Satellite sur Leaflet sans détruire la carte
  useEffect(() => {
    if (!mapRef.current || !window.L) return;
    const L = window.L;
    if (tileLayerRef.current) {
      mapRef.current.removeLayer(tileLayerRef.current);
    }
    const url = fondSatellite
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    const attrib = fondSatellite ? '&copy; Esri Satellite' : '&copy; OpenStreetMap';
    tileLayerRef.current = L.tileLayer(url, { maxZoom: 20, attribution: attrib }).addTo(mapRef.current);
  }, [fondSatellite, onglet]);

  // Initialisation et mise à jour de la carte Leaflet
  useEffect(() => {
    if (onglet !== 'carte' || !mapContainerRef.current || !window.L) return;
    const L = window.L;

    if (!mapRef.current) {
      mapRef.current = L.map(mapContainerRef.current, { preferCanvas: true }).setView([9.58, -13.62], 13);
      tileLayerRef.current = L.tileLayer(
        fondSatellite
          ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
          : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        { maxZoom: 20, attribution: fondSatellite ? '&copy; Esri Satellite' : '&copy; OpenStreetMap' }
      ).addTo(mapRef.current);
      layerGroupRef.current = L.layerGroup().addTo(mapRef.current);
      overlayGroupRef.current = L.layerGroup().addTo(mapRef.current);
      drawGroupRef.current = L.layerGroup().addTo(mapRef.current);

      // Clic sur la carte en mode Studio Réseau (dessin sans QGIS)
      mapRef.current.on('click', (e) => {
        const st = studioStateRef.current;
        if (!st.studioActif || !st.studioOutil) return;
        const lat = Number(e.latlng.lat.toFixed(7));
        const lng = Number(e.latlng.lng.toFixed(7));
        if (['sro', 'spc', 'pbo', 'poteau'].includes(st.studioOutil)) {
          poserPointStudio(st.studioOutil, lat, lng);
        } else if (st.studioOutil === 'cable' || st.studioOutil === 'zi') {
          setStudioPoints((prev) => [...prev, [lat, lng]]);
        }
      });
    }

    const group = layerGroupRef.current;
    group.clearLayers();
    const bounds = [];

    // 1. Zones ZI
    (carteData.zis || []).forEach((zi) => {
      try {
        const pts = zi.geometrie_json ? JSON.parse(zi.geometrie_json) : null;
        if (Array.isArray(pts) && pts.length > 2) {
          L.polygon(pts, { color: '#6366F1', weight: 1, fillOpacity: 0.08 })
            .bindPopup(`<b>ZI ${zi.code}</b><br/>Logements : ${zi.nb_el_zone}<br/>Validé : ${zi.valide ? 'Oui' : 'Non'}`)
            .addTo(group);
        }
      } catch {}
    });

    // Index des pannes actives par code élément pour coloration rouge immédiate des câbles/boîtiers touchés
    const pannesParCode = new Map();
    (carteData.tickets_actifs || []).forEach((tk) => {
      if (tk.element_code) pannesParCode.set(tk.element_code, tk);
    });

    // 2. Câbles (hiérarchie visuelle type QGIS : 144FO Trunk épais bleu roi, 48/24FO émeraude, 12FO bleu ciel, câble coupé/brûlé en rouge pointillé!)
    (carteData.cables || []).forEach((c) => {
      try {
        const isTrunk = (c.fonction || '').toUpperCase() === 'TRUNK' || Number(c.capacite) >= 96;
        if (isTrunk && !filtresCouches.trunk) return;
        if (!isTrunk && !filtresCouches.dist) return;

        const pts = c.geometrie_json ? JSON.parse(c.geometrie_json) : null;
        if (Array.isArray(pts) && pts.length > 1) {
          const panneCable = pannesParCode.get(c.code_cable);
          const cap = Number(c.capacite) || 12;
          const color = panneCable
            ? '#DC2626'
            : c.nb_joints >= (formParams.seuil_alerte_joints || 3)
              ? '#EA580C'
              : isTrunk
                ? '#1D4ED8'
                : cap >= 24
                  ? '#059669'
                  : '#0284C7';
          const weight = panneCable ? 5 : isTrunk ? 4.5 : cap >= 24 ? 3.2 : 2.3;
          const line = L.polyline(pts, {
            color,
            weight,
            opacity: 0.96,
            dashArray: panneCable ? '9, 6' : undefined,
          }).addTo(group);
          line.bindTooltip(
            `<b>${c.code_cable}</b> · ${cap} FO (${c.longueur_m || 0} m)${panneCable ? `<br/><span style="color:#DC2626;font-weight:800">PANNE EN COURS : ${panneCable.reference}</span>` : ''}`,
            { sticky: true }
          );
          line.on('click', (ev) => {
            const clickDist = distanceClicSurCable(pts, ev?.latlng);
            selectionnerSurCarte({ kind: 'cable', data: c, clickDistanceM: clickDist });
          });
          pts.forEach((p) => { if (Array.isArray(p) && p.length === 2) bounds.push(p); });
        }
      } catch {}
    });

    // 3. Poteaux (rendus en 1 seul Canvas rapide grâce à preferCanvas: true)
    (carteData.poteaux || []).forEach((pt) => {
      if (!pt.latitude || !pt.longitude) return;
      const m = L.circleMarker([Number(pt.latitude), Number(pt.longitude)], {
        radius: 4.5,
        color: '#334155',
        weight: 1.2,
        fillColor: '#94A3B8',
        fillOpacity: 0.9,
      }).addTo(group);
      m.bindTooltip(`Poteau ${pt.code}`);
      m.on('click', () => selectionnerSurCarte({ kind: 'poteau', data: pt }));
    });

    // 4. Equipements (formes distinctes style QGIS : SPC = Losange Violet, PBO = Cercle Vert/Orange/Rouge selon remplissage!)
    const impactSet = new Set([
      ...(simulationCoupure?.spc_impactes || []),
      ...(simulationCoupure?.pbo_impactes || []),
    ]);
    (carteData.equipements || []).forEach((eq) => {
      if (!eq.latitude || !eq.longitude) return;
      const isSpc = eq.type === 'spc';
      const isPbo = eq.type === 'pbo' || eq.type === 'pbi';
      const pTot = Number(eq.ports_total || eq.capacite) || 8;
      const pUse = Number(eq.ports_utilises) || 0;
      const sature = isPbo && pTot > 0 && pUse >= pTot;

      if (isSpc && !filtresCouches.spc) return;
      if (isPbo && !filtresCouches.pbo) return;
      if (filtresCouches.saturesOnly && !sature) return;

      const latlng = [Number(eq.latitude), Number(eq.longitude)];
      bounds.push(latlng);
      const estImpacte = impactSet.has(eq.code) || pannesParCode.has(eq.code);

      let marker = null;
      if (isSpc) {
        const bg = estImpacte ? '#DC2626' : '#4F46E5';
        marker = L.marker(latlng, {
          icon: L.divIcon({
            className: '',
            iconSize: [14, 14],
            iconAnchor: [7, 7],
            html: `<div style="width:14px;height:14px;background:${bg};border:2px solid #FFFFFF;transform:rotate(45deg);border-radius:3px;box-shadow:0 1px 4px rgba(0,0,0,0.35)"></div>`,
          }),
        }).addTo(group);
      } else if (sature) {
        // PBO SATURÉ (100 %) -> Marqueur rouge clignotant avec halo pulsant impossible à rater sur la carte !
        marker = L.marker(latlng, {
          icon: L.divIcon({
            className: '',
            iconSize: [24, 24],
            iconAnchor: [12, 12],
            html: `<div style="position:relative;width:24px;height:24px;display:flex;align-items:center;justify-content:center;">
              <span class="animate-ping" style="position:absolute;inset:0;border-radius:9999px;background:rgba(220,38,38,0.75);"></span>
              <span style="position:relative;width:15px;height:15px;border-radius:9999px;background:#DC2626;border:2.5px solid #FEF08A;box-shadow:0 0 8px rgba(220,38,38,0.85);"></span>
            </div>`,
          }),
        }).addTo(group);
      } else {
        const ratio = isPbo && pTot > 0 ? pUse / pTot : 0;
        const color = estImpacte
          ? '#EF4444'
          : ratio >= 0.75
            ? '#F59E0B'
            : eq.type === 'point_difficulte'
              ? '#D97706'
              : '#10B981';
        const radius = estImpacte ? 9.5 : 6.5;
        marker = L.circleMarker(latlng, {
          radius,
          color: '#FFFFFF',
          weight: 2,
          fillColor: color,
          fillOpacity: 0.96,
        }).addTo(group);
      }

      const occTxt = isPbo ? ` (${pUse}/${pTot} ports${sature ? ' · SATURÉ !' : ''})` : isSpc ? ` (${eq.capacite || 144} FO)` : '';
      marker.bindTooltip(`<b>${(eq.type || 'EQ').toUpperCase()} : ${eq.code}</b>${occTxt}`);
      marker.on('click', () => {
        const kind = isSpc ? 'spc' : (isPbo ? 'pbo' : 'spc');
        selectionnerSurCarte({ kind, data: eq });
      });
    });

    // 5. Joints de réparation
    (carteData.joints || []).forEach((j) => {
      if (!j.latitude || !j.longitude) return;
      bounds.push([Number(j.latitude), Number(j.longitude)]);
      const m = L.circleMarker([Number(j.latitude), Number(j.longitude)], {
        radius: 8, color: '#FFFFFF', weight: 2, fillColor: '#F97316', fillOpacity: 1,
      }).addTo(group);
      m.bindTooltip(`Joint ${j.code_joint} (${j.code_cable || '-'})`);
      m.on('click', () => selectionnerSurCarte({ kind: 'joint', data: j }));
    });

    // 5b. BALISES ROUGES DES PANNES / CÂBLES BRÛLÉS OU COUPÉS ACTIFS (montre l'endroit exact où envoyer l'équipe!)
    if (filtresCouches.pannes) {
      (carteData.tickets_actifs || []).forEach((tk) => {
        let lat = tk.latitude ? Number(tk.latitude) : null;
        let lng = tk.longitude ? Number(tk.longitude) : null;
        if ((!lat || !lng) && tk.element_code) {
          const eqMatch = (carteData.equipements || []).find((e) => e.code === tk.element_code);
          if (eqMatch?.latitude && eqMatch?.longitude) {
            lat = Number(eqMatch.latitude);
            lng = Number(eqMatch.longitude);
          } else {
            const cabMatch = (carteData.cables || []).find((cb) => cb.code_cable === tk.element_code);
            if (cabMatch?.geometrie_json) {
              try {
                const pts = JSON.parse(cabMatch.geometrie_json);
                if (pts.length > 0) {
                  const mid = pts[Math.floor(pts.length / 2)];
                  lat = Number(mid[0]);
                  lng = Number(mid[1]);
                }
              } catch {}
            }
          }
        }
        if (!lat || !lng) return;

        const causeLbl = CAUSES.find((x) => x.val === tk.cause)?.label || tk.cause || 'Panne réseau';
        const mFault = L.marker([lat, lng], {
          icon: L.divIcon({
            className: '',
            iconSize: [28, 28],
            iconAnchor: [14, 14],
            html: `<div style="width:28px;height:28px;border-radius:9999px;background:#DC2626;border:2.5px solid #FFFFFF;color:#FFFFFF;font-weight:900;font-size:13px;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 6px rgba(220,38,38,0.28);">✕</div>`,
          }),
        }).addTo(group);

        mFault.bindPopup(
          `<div style="font-size:12px;line-height:1.45;min-width:210px">
            <div style="font-weight:900;color:#991B1B">${tk.reference} · ${causeLbl}</div>
            <div>Élément : <b>${tk.element_code || '-'}</b></div>
            ${tk.distance_otdr_m ? `<div>Distance OTDR : <b>${tk.distance_otdr_m} m du départ</b></div>` : ''}
            ${tk.poteau_proche_code ? `<div>Poteau repère : <b>${tk.poteau_proche_code}</b></div>` : ''}
            <div>Statut : <b>${tk.statut}</b> · Prestataire : <b>${tk.prestataire?.nom || 'Non assigné'}</b></div>
            <div style="margin-top:6px">
              <a href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}" target="_blank" rel="noreferrer" style="color:#0284C7;font-weight:800;text-decoration:underline">
                Ouvrir itinéraire GPS Google Maps -&gt;
              </a>
            </div>
          </div>`
        );
      });
    }

    // 6. Calque Heatmap / Points Noirs (halos de chaleur sur joints, câbles multi-joints et tickets pannes)
    if (avecHeatmap) {
      const hotPts = [];
      (carteData.joints || []).forEach((j) => {
        if (j.latitude && j.longitude) hotPts.push({ lat: Number(j.latitude), lng: Number(j.longitude), r: 160, label: `Point noir Joint : ${j.code_joint}` });
      });
      (carteData.tickets_actifs || []).forEach((tk) => {
        if (tk.latitude && tk.longitude) hotPts.push({ lat: Number(tk.latitude), lng: Number(tk.longitude), r: 210, label: `Panne active : ${tk.reference}` });
      });
      (carteData.cables || []).forEach((c) => {
        if ((c.nb_joints || 0) >= 1 || (c.nb_pannes || 0) >= 1) {
          try {
            const pts = JSON.parse(c.geometrie_json || '[]');
            if (pts.length > 0) {
              const mid = pts[Math.floor(pts.length / 2)];
              hotPts.push({ lat: mid[0], lng: mid[1], r: 190 + (c.nb_joints || 0) * 50, label: `Zone à risque : ${c.code_cable} (${c.nb_joints} joint(s), ${c.nb_pannes} panne(s))` });
            }
          } catch {}
        }
      });
      hotPts.forEach((hp) => {
        L.circle([hp.lat, hp.lng], { radius: hp.r, color: '#DC2626', weight: 1, fillColor: '#EF4444', fillOpacity: 0.24 })
          .bindTooltip(hp.label)
          .addTo(group);
      });
    }

    // 7. Calque Équipes Terrain GPS Live
    if (avecEquipesLive && equipesLive.length > 0) {
      equipesLive.forEach((eq) => {
        if (!eq.latitude || !eq.longitude) return;
        const m = L.circleMarker([Number(eq.latitude), Number(eq.longitude)], {
          radius: 9, color: '#FFFFFF', weight: 2.5, fillColor: '#16A34A', fillOpacity: 1,
        }).addTo(group);
        m.bindTooltip(`Équipe Live : ${eq.nom} (${eq.statut}) · ${eq.mission}`);
      });
    }

    const fitKey = `${villeFiltre}|${sroFiltre}|${(carteData.cables || []).length}|${(carteData.equipements || []).length}`;
    if (bounds.length > 0 && lastFitKeyRef.current !== fitKey) {
      lastFitKeyRef.current = fitKey;
      mapRef.current.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 });
    }
  }, [onglet, carteData, simulationCoupure, avecHeatmap, avecEquipesLive, equipesLive, filtresCouches]);

  // Calque ultra-léger (0.2 ms) dédié uniquement à la surbrillance de l'élément sélectionné et à la balise OTDR :
  // évite de redessiner les 4 000 câbles/PBO/poteaux lors d'un clic ou du glissement du curseur OTDR!
  useEffect(() => {
    if (!overlayGroupRef.current || !window.L) return;
    const L = window.L;
    const ov = overlayGroupRef.current;
    ov.clearLayers();

    if (selectionCarte?.kind === 'cable' && selectionCarte.data?.geometrie_json) {
      try {
        const pts = JSON.parse(selectionCarte.data.geometrie_json);
        if (Array.isArray(pts) && pts.length > 1) {
          L.polyline(pts, { color: '#FACC15', weight: 6.5, opacity: 0.95, interactive: false }).addTo(ov);
        }
      } catch {}
    } else if (selectionCarte?.data?.latitude && selectionCarte?.data?.longitude) {
      L.circleMarker([Number(selectionCarte.data.latitude), Number(selectionCarte.data.longitude)], {
        radius: 12,
        color: '#FACC15',
        weight: 3.5,
        fillOpacity: 0,
        interactive: false,
      }).addTo(ov);
    }

    if (pointCoupurePreview?.lat && pointCoupurePreview?.lng) {
      const p = pointCoupurePreview;
      L.marker([p.lat, p.lng], {
        icon: L.divIcon({
          className: '',
          iconSize: [34, 34],
          iconAnchor: [17, 17],
          html: `<div style="width:34px;height:34px;border-radius:9999px;background:#BE123C;border:3px solid #FEF08A;color:#FFFFFF;font-weight:900;font-size:14px;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 9px rgba(225,29,72,0.32);">✕</div>`,
        }),
      })
        .bindTooltip(
          `<b>POINT DE COUPURE (${p.distance_m} m)</b><br/>${p.code_cable}${p.poteauProche ? `<br/>Poteau : ${p.poteauProche.code} (${p.poteauProche.dist_m} m)` : ''}`,
          { permanent: true, direction: 'top', offset: [0, -16] }
        )
        .addTo(ov);
    }
  }, [selectionCarte, pointCoupurePreview, onglet]);

  // Prévisualisation en direct du tracé Studio (câble ou Zone ZI en cours de dessin)
  useEffect(() => {
    if (!drawGroupRef.current || !window.L) return;
    const L = window.L;
    drawGroupRef.current.clearLayers();
    if (!studioActif || studioPoints.length === 0) return;

    studioPoints.forEach((pt, idx) => {
      L.circleMarker(pt, { radius: 5, color: '#FFFFFF', weight: 2, fillColor: '#F59E0B', fillOpacity: 1 })
        .bindTooltip(`Point #${idx + 1}`)
        .addTo(drawGroupRef.current);
    });
    if (studioOutil === 'cable' && studioPoints.length >= 2) {
      L.polyline(studioPoints, { color: '#F59E0B', weight: 4, dashArray: '8 5' }).addTo(drawGroupRef.current);
    } else if (studioOutil === 'zi' && studioPoints.length >= 3) {
      L.polygon(studioPoints, { color: '#6366F1', weight: 2.5, fillColor: '#6366F1', fillOpacity: 0.2 }).addTo(drawGroupRef.current);
    }
  }, [studioActif, studioOutil, studioPoints]);

  // Nettoyer l'instance Leaflet quand on quitte l'onglet carte
  useEffect(() => {
    if (onglet !== 'carte' && mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      layerGroupRef.current = null;
      overlayGroupRef.current = null;
      drawGroupRef.current = null;
    }
  }, [onglet]);

  async function creerTicket(e) {
    e.preventDefault();
    setErreur(null);
    try {
      await api.post('/ftth/tickets', {
        ...formTicket,
        ville_zone: villeFiltre || null,
        tube_assigne: formTicket.tube_assigne ? Number(formTicket.tube_assigne) : null,
        fibre_assignee: formTicket.fibre_assignee ? Number(formTicket.fibre_assignee) : null,
        port_assigne: formTicket.port_assigne ? Number(formTicket.port_assigne) : null,
        distance_otdr_m: formTicket.distance_otdr_m ? Number(formTicket.distance_otdr_m) : null,
        poteau_proche_code: formTicket.poteau_proche_code || null,
        latitude: formTicket.latitude ? Number(formTicket.latitude) : null,
        longitude: formTicket.longitude ? Number(formTicket.longitude) : null,
        prestataire_compte_id: formTicket.prestataire_compte_id ? Number(formTicket.prestataire_compte_id) : null,
      });
      setModalTicket(false);
      setPointCoupurePreview(null);
      setMessage('Ticket créé : le brin / port est réservé et le point GPS de panne est affiché sur la carte.');
      viderCacheLocal();
      if (selectionCarte) {
        const code = selectionCarte.data?.code || selectionCarte.data?.code_cable || selectionCarte.data?.code_joint;
        if (code) {
          try { setPlanCarte(await api.get(`/ftth/plan-boite/${encodeURIComponent(code)}`)); } catch {}
        }
      }
      chargerTout(undefined, true);
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function majTicket(ticketId, payload) {
    setErreur(null);
    try {
      await api.patch(`/ftth/tickets/${ticketId}`, payload);
      setMessage(
        payload.statut === 'cloture'
          ? 'Ticket validé et clôturé : le brin / port est passé en Occupé.'
          : 'Ticket mis à jour.'
      );
      viderCacheLocal();
      if (selectionCarte) {
        const code = selectionCarte.data?.code || selectionCarte.data?.code_cable || selectionCarte.data?.code_joint;
        if (code) {
          try { setPlanCarte(await api.get(`/ftth/plan-boite/${encodeURIComponent(code)}`)); } catch {}
        }
      }
      chargerTout(undefined, true);
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function enregistrerJoint(e) {
    e.preventDefault();
    if (!modalJoint) return;
    setErreur(null);
    try {
      const res = await api.post(`/ftth/tickets/${modalJoint.id}/joint`, {
        ...formJoint,
        latitude: formJoint.latitude ? Number(formJoint.latitude) : null,
        longitude: formJoint.longitude ? Number(formJoint.longitude) : null,
        longueur_remplacee_m: formJoint.longueur_remplacee_m ? Number(formJoint.longueur_remplacee_m) : 0,
      });
      setModalJoint(null);
      setMessage(
        res.alerte_multi_joints
          ? `Joint posé (${res.cable_nb_joints} joints sur ce câble). ALERTE : remplacement de portion recommandé.`
          : `Joint enregistré (${res.cable_nb_joints} joint(s) sur ce câble).`
      );
      viderCacheLocal();
      chargerTout(undefined, true);
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function creerElementTerrain(e) {
    e.preventDefault();
    setErreur(null);
    try {
      if (formElement.categorie === 'cable') {
        await api.post('/ftth/cables', {
          code_cable: formElement.code,
          sro_code: formElement.sro_code || null,
          trunk: formElement.trunk || null,
          fonction: formElement.fonction,
          capacite: Number(formElement.capacite) || 12,
          longueur_m: Number(formElement.longueur_m) || 0,
          marqueur_debut: formElement.marqueur_debut || null,
          marqueur_fin: formElement.marqueur_fin || null,
          source: 'console',
        });
      } else {
        await api.post('/ftth/equipements', {
          type: formElement.type,
          code: formElement.code,
          sro_code: formElement.sro_code || null,
          trunk: formElement.trunk || null,
          capacite: Number(formElement.capacite) || 0,
          ports_total: Number(formElement.ports_total) || 8,
          ports_utilises: Number(formElement.ports_utilises) || 0,
          cable_code: formElement.cable_code || null,
          pole_id: formElement.pole_id || null,
          latitude: formElement.latitude ? Number(formElement.latitude) : null,
          longitude: formElement.longitude ? Number(formElement.longitude) : null,
          source: 'console',
        });
      }
      setModalElement(false);
      setMessage('Élément réseau ajouté et visible immédiatement.');
      viderCacheLocal();
      chargerTout(undefined, true);
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function ajouterSoudure(e) {
    e.preventDefault();
    if (!codeBoite) return;
    try {
      await api.post('/ftth/routing', {
        ...formSoudure,
        objet_nom: codeBoite,
        sro_code: planBoite?.equipement?.sro_code || sroFiltre || null,
      });
      setMessage('Ligne de soudure enregistrée dans le plan de boîte.');
      ouvrirPlanBoite(codeBoite);
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function doterStock(e) {
    e.preventDefault();
    try {
      await api.post('/ftth/stock-tampon/doter', {
        ...formDotation,
        prestataire_compte_id: Number(formDotation.prestataire_compte_id),
        quantite: Number(formDotation.quantite),
        seuil_alerte: Number(formDotation.seuil_alerte),
      });
      setMessage('Dotation stock tampon enregistrée.');
      chargerTout();
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function lancerImport(type, files) {
    if (!files || files.length === 0) return;
    setImportEnCours(true);
    setErreur(null);
    setMessage(null);
    try {
      const fd = new FormData();
      if (type === 'rot') {
        Array.from(files).forEach((f) => fd.append('fichiers[]', f));
        const res = await api.post('/ftth/import/rot-images', fd);
        setMessage(res.message || 'Images RoT importées.');
      } else if (type === 'gpkg') {
        const entId = dash?.entreprise_id || compte?.entreprise_id || 1;
        fd.append('entreprise_id', String(entId));
        fd.append('ville_zone', villeImport || villeFiltre || 'Matoto');
        fd.append('fichier', files[0]);
        if (inclurePoteauxImport) fd.append('inclure_poteaux', 'true');
        const r = await fetch('/sig-api/sig/import-gpkg', { method: 'POST', body: fd });
        const res = await r.json();
        if (!r.ok) throw new Error(res.detail || 'Erreur import Python QGIS.');
        const s = res.stats || {};
        setMessage(`Import Python (${s.ville_zone}) : ${s.cables || 0} câbles, ${s.spc || 0} SPC, ${s.pbo || 0} PBO, ${s.zi || 0} ZI, ${s.poteaux || 0} poteaux.`);
      } else if (type === 'xlsx') {
        fd.append('fichier', files[0]);
        const res = await api.post('/ftth/import/routing-xlsx', fd);
        const s = res.stats || {};
        setMessage(`Table de routage importée : ${s.lignes_importees || 0} liaisons optiques (${(s.onglets_traites || []).join(', ')}).`);
      }
      viderCacheLocal();
      chargerTout(undefined, true);
      chargerCarte(true);
    } catch (err) {
      setErreur(err.message || 'Erreur lors de l\'import.');
    } finally {
      setImportEnCours(false);
    }
  }

  async function sauverParametres(e) {
    e.preventDefault();
    try {
      await api.patch('/ftth/parametres', formParams);
      setMessage('Paramètres GFO enregistrés.');
      chargerTout();
    } catch (err) {
      setErreur(err.message);
    }
  }

  const stats = dash?.stats || {};
  const alertes = dash?.alertes || {};
  const totalAlertes = (alertes.multi_joints?.length || 0) + (alertes.pannes_cables?.length || 0) + (alertes.pannes_equipements?.length || 0) + (alertes.pbo_satures?.length || 0);

  // Recalculer la taille Leaflet lors du basculement Plein Écran ou changement de barre Studio
  useEffect(() => {
    const t = setTimeout(() => {
      try { mapRef.current?.invalidateSize(); } catch {}
    }, 120);
    return () => clearTimeout(t);
  }, [pleinEcranCarte, studioActif, simulationCoupure]);

  return (
    <div className={pleinEcranCarte && onglet === 'carte' ? 'fixed inset-0 z-[900] bg-slate-100 p-2 flex flex-col gap-2 overflow-hidden' : onglet === 'carte' ? 'flex flex-col gap-2 h-[calc(100vh-20px)] min-h-[680px]' : 'space-y-4'}>
      {/* BANDEAU CENTRE DE CONTRÔLE COMPACT */}
      <div className="bg-white px-3 py-2 rounded-xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 pr-2 border-r border-slate-200">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <h1 className="text-sm sm:text-base font-extrabold text-[#142D4E] tracking-tight">
              Centre de Contrôle Réseau FTTH
            </h1>
          </div>

          {/* Sélecteur Multi-Villes intégré */}
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => { setVilleFiltre(''); setSroFiltre(''); setSimulationCoupure(null); }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer ${villeFiltre === '' ? 'bg-[#142D4E] text-white border-[#142D4E]' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'}`}
            >
              Toutes
            </button>
            {toArr(dash?.villes_zones).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => { setVilleFiltre(v); setVilleImport(v); setSroFiltre(''); setSimulationCoupure(null); }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer ${villeFiltre === v ? 'bg-[#0284C7] text-white border-[#0284C7]' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}`}
              >
                {v}
              </button>
            ))}
            {peutGererGfo && (
              <form onSubmit={creerNouvelleVille} className="inline-flex items-center gap-1 ml-1">
                <input
                  type="text"
                  placeholder="+ Nouvelle ville..."
                  value={nouvelleVilleNom}
                  onChange={(e) => setNouvelleVilleNom(e.target.value)}
                  className="border border-slate-300 rounded-full px-2.5 py-0.5 text-[11px] w-32 bg-slate-50 focus:bg-white"
                />
                {nouvelleVilleNom.trim() && (
                  <button type="submit" className="px-2 py-0.5 rounded-full bg-[#142D4E] text-white text-[11px] font-bold cursor-pointer">
                    Créer
                  </button>
                )}
              </form>
            )}
          </div>
        </div>

        {/* KPIs compacts en ligne + Actions rapides */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="hidden xl:flex items-center gap-1.5 text-[11px] font-bold pr-2 border-r border-slate-200">
            <span className="px-2 py-0.5 rounded bg-slate-100 text-[#142D4E]">{stats.cables ?? 0} Câbles</span>
            <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">{stats.spc ?? 0} SPC</span>
            <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-700">{stats.pbo ?? 0} PBO</span>
            <span className="px-2 py-0.5 rounded bg-orange-50 text-orange-700">{stats.joints ?? 0} Joint(s)</span>
            <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700">{stats.tickets_ouverts ?? 0} Ticket(s)</span>
          </div>
          <button
            onClick={() => setModalElement(true)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
          >
            + Élément
          </button>
          <button
            onClick={() => setModalTicket(true)}
            className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white text-xs font-bold hover:bg-[#0369A1] cursor-pointer"
          >
            + Nouveau ticket
          </button>
          {onglet === 'carte' && (
            <button
              type="button"
              onClick={() => setPleinEcranCarte((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                pleinEcranCarte ? 'bg-slate-800 text-white border-slate-800' : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {pleinEcranCarte ? 'Quitter plein écran' : 'Plein écran'}
            </button>
          )}
        </div>
      </div>

      {message && (
        <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex justify-between items-center shrink-0">
          <span>{message}</span>
          <button onClick={() => setMessage(null)} className="text-emerald-600 font-bold ml-4 cursor-pointer">x</button>
        </div>
      )}
      {erreur && (
        <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex justify-between items-center shrink-0">
          <span>{erreur}</span>
          <button onClick={() => setErreur(null)} className="text-rose-600 font-bold ml-4 cursor-pointer">x</button>
        </div>
      )}

      {/* Onglets compacts */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'carte', label: 'Carte SIG & Réseau' },
            { id: 'plan', label: 'Schéma Boîtier & Soudures' },
            { id: 'tickets', label: `Tickets (${tickets.length})` },
            { id: 'stock', label: 'Stock Tampon' },
            { id: 'direction', label: 'Direction & SLA' },
            { id: 'alertes', label: `Alertes & Import (${totalAlertes})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => { setOnglet(tab.id); if (tab.id !== 'carte') setPleinEcranCarte(false); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                onglet === tab.id ? 'bg-[#142D4E] text-white shadow-xs' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* KPIs détaillés affichés uniquement sur les onglets hors-carte */}
      {onglet !== 'carte' && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-xs text-slate-500">Câbles</div>
            <div className="text-xl font-bold text-[#142D4E]">{stats.cables ?? 0}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-xs text-slate-500">Boîtes SPC</div>
            <div className="text-xl font-bold text-indigo-700">{stats.spc ?? 0}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-xs text-slate-500">PBO / PBI</div>
            <div className="text-xl font-bold text-sky-700">{stats.pbo ?? 0}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-xs text-slate-500">Joints posés</div>
            <div className="text-xl font-bold text-orange-600">{stats.joints ?? 0}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-xs text-slate-500">Tickets ouverts</div>
            <div className="text-xl font-bold text-rose-600">{stats.tickets_ouverts ?? 0}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-xs text-slate-500">Alertes réseau</div>
            <div className="text-xl font-bold text-amber-600">{totalAlertes}</div>
          </div>
        </div>
      )}

      {/* ONGLET 1 : CARTE SIG CENTRE DE CONTRÔLE PLEINE PAGE */}
      {onglet === 'carte' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <div className="bg-white px-3 py-2 rounded-xl border border-slate-200 flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={sroFiltre}
              onChange={(e) => setSroFiltre(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
            >
              <option value="">Tous les SRO</option>
              {toArr(dash?.sros).map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <input
              type="text"
              placeholder="Rechercher câble, SPC, PBO, poteau..."
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && chargerCarte()}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm flex-1 min-w-[200px]"
            />
            <button onClick={chargerCarte} className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white text-sm font-medium">
              Filtrer
            </button>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 cursor-pointer">
              <input type="checkbox" checked={avecPoteaux} onChange={(e) => setAvecPoteaux(e.target.checked)} />
              Poteaux
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 cursor-pointer">
              <input type="checkbox" checked={avecZi} onChange={(e) => setAvecZi(e.target.checked)} />
              Zones ZI
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-rose-700 cursor-pointer">
              <input type="checkbox" checked={avecHeatmap} onChange={(e) => setAvecHeatmap(e.target.checked)} />
              Points Noirs
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 cursor-pointer">
              <input type="checkbox" checked={avecEquipesLive} onChange={(e) => setAvecEquipesLive(e.target.checked)} />
              Équipes Live
            </label>
            <button
              type="button"
              onClick={() => setFondSatellite((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                fondSatellite ? 'bg-[#142D4E] text-white border-[#142D4E]' : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {fondSatellite ? 'Vue Plan' : 'Vue Satellite'}
            </button>
            {peutGererGfo && (
              <button
                type="button"
                onClick={() => {
                  setStudioActif((v) => !v);
                  setStudioOutil('');
                  setStudioPoints([]);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                  studioActif ? 'bg-amber-500 text-white border-amber-600' : 'bg-sky-50 text-[#142D4E] border-sky-300 hover:bg-sky-100'
                }`}
              >
                {studioActif ? 'Fermer Studio Réseau' : 'Studio Réseau (Dessiner sans QGIS)'}
              </button>
            )}
          </div>

          {/* BARRE D'OUTILS STUDIO RÉSEAU (DESSIN DIRECT SUR LA CARTE SANS QGIS) */}
          {studioActif && peutGererGfo && (
            <div className="bg-amber-50/90 border border-amber-300 rounded-xl p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-[#142D4E]">
                  STUDIO RÉSEAU · Dessinez votre réseau directement sur la carte ({villeFiltre || 'Matoto'})
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'sro', label: '+ Poser SRO' },
                    { id: 'spc', label: '+ Poser SPC' },
                    { id: 'pbo', label: '+ Poser PBO' },
                    { id: 'poteau', label: '+ Poser Poteau' },
                    { id: 'cable', label: 'Tracer un câble' },
                    { id: 'zi', label: 'Dessiner Zone ZI' },
                  ].map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => { setStudioOutil(tool.id); setStudioPoints([]); }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                        studioOutil === tool.id
                          ? 'bg-[#142D4E] text-white border-[#142D4E]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {tool.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={genererSouduresAutoStudio}
                    disabled={studioEnCours}
                    className="px-2.5 py-1 rounded-lg text-xs font-bold bg-[#0284C7] hover:bg-[#0369A1] text-white cursor-pointer"
                  >
                    Générer soudures (Auto)
                  </button>
                </div>
              </div>

              {studioOutil && (
                <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-amber-200 text-xs">
                  <input
                    type="text"
                    placeholder="Code optionnel (auto si vide)"
                    value={studioCode}
                    onChange={(e) => setStudioCode(e.target.value)}
                    className="border border-slate-300 bg-white rounded-lg px-2.5 py-1 text-xs w-48"
                  />
                  {(studioOutil === 'cable' || studioOutil === 'spc') && (
                    <select
                      value={studioCapa}
                      onChange={(e) => setStudioCapa(Number(e.target.value))}
                      className="border border-slate-300 bg-white rounded-lg px-2 py-1 text-xs"
                    >
                      <option value={12}>12 FO</option>
                      <option value={24}>24 FO</option>
                      <option value={48}>48 FO</option>
                      <option value={144}>144 FO</option>
                    </select>
                  )}
                  {studioOutil === 'cable' && (
                    <select
                      value={studioFonction}
                      onChange={(e) => setStudioFonction(e.target.value)}
                      className="border border-slate-300 bg-white rounded-lg px-2 py-1 text-xs"
                    >
                      <option value="TRUNK">TRUNK</option>
                      <option value="DISTRIBUTION">DISTRIBUTION</option>
                      <option value="TRANSPORT">TRANSPORT</option>
                    </select>
                  )}

                  {['sro', 'spc', 'pbo', 'poteau'].includes(studioOutil) ? (
                    <span className="font-semibold text-amber-900">
                      Cliquez directement à l'endroit souhaité sur la carte pour poser un {studioOutil.toUpperCase()}.
                    </span>
                  ) : (
                    <>
                      <span className="font-semibold text-amber-900">
                        {studioPoints.length} point(s) posé(s)
                        {studioOutil === 'cable' && studioPoints.length >= 2 ? ` · Longueur calculée : ${calcLongueurMetres(studioPoints)} m` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={enregistrerTraceStudio}
                        disabled={studioEnCours}
                        className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                      >
                        Valider le tracé
                      </button>
                      <button
                        type="button"
                        onClick={() => setStudioPoints([])}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                      >
                        Effacer
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {simulationCoupure && (
            <div className="bg-rose-950 text-white p-4 rounded-xl border border-rose-500 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="text-sm font-extrabold text-rose-200">
                  SIMULATION DE COUPURE OPTIQUE : {simulationCoupure.code_cable}
                </div>
                <div className="text-xs">
                  <b>{simulationCoupure.nb_spc_impactes}</b> boîtier(s) SPC coupés | <b>{simulationCoupure.nb_pbo_impactes}</b> PBO impactés | Jusqu'à <b>{simulationCoupure.estimation_abonnes_max}</b> abonnés | OLT : {(simulationCoupure.olts_sources || []).slice(0, 4).join(', ') || '-'}
                </div>
                {(simulationCoupure.fibres_secours || []).length > 0 && (
                  <div className="text-[11px] text-amber-300">
                    Brins de secours libres repérés : {simulationCoupure.fibres_secours.slice(0, 3).map((s) => String(s).replace(/^None\s*:\s*/i, '')).join(' | ')}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSimulationCoupure(null)}
                className="px-3 py-1.5 rounded-lg bg-white text-rose-900 text-xs font-bold"
              >
                Fermer simulation
              </button>
            </div>
          )}

          {/* Bandeau d'alerte clignotant si au moins 1 PBO est saturé à 100 % */}
          {(alertes.pbo_satures || []).length > 0 && (
            <div className="bg-rose-600 text-white px-3.5 py-2 rounded-xl shadow-sm flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex items-center gap-2 font-extrabold">
                <span className="relative flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-yellow-300 opacity-85" />
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-yellow-300" />
                </span>
                <span>
                  ALERTE SATURATION : {alertes.pbo_satures.length} PBO saturé(s) à 100 % (
                  {alertes.pbo_satures.slice(0, 3).map((p) => p.code).join(', ')}
                  {alertes.pbo_satures.length > 3 ? '...' : ''})
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const premier = alertes.pbo_satures[0];
                  setFiltresCouches((f) => ({ ...f, pbo: true, saturesOnly: true }));
                  if (premier?.latitude && premier?.longitude && mapRef.current) {
                    mapRef.current.setView([Number(premier.latitude), Number(premier.longitude)], 17);
                  }
                  if (premier) selectionnerSurCarte({ kind: 'pbo', data: premier });
                }}
                className="px-3 py-1 rounded-lg bg-white text-rose-700 font-extrabold hover:bg-rose-50 cursor-pointer"
              >
                Localiser les PBO saturés -&gt;
              </button>
            </div>
          )}

          {/* CONTENEUR CARTE CENTRE DE CONTRÔLE PLEINE PAGE (isolation: isolate -> zéro superposition Leaflet!) */}
          <div className="relative flex-1 min-h-[540px] rounded-xl border border-slate-300 bg-slate-200 overflow-hidden shadow-sm">
            {/* Carte Leaflet isolée dans z-0 pour ne JAMAIS passer au-dessus des tiroirs, menus ou modales */}
            <div className="w-full h-full relative z-0 isolate">
              <div ref={mapContainerRef} className="w-full h-full" />
            </div>

            {/* Légende interactive & Filtres de couches style QGIS en bas à gauche */}
            <div className="absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-slate-700 bg-white/95 backdrop-blur-xs px-2.5 py-1.5 rounded-xl border border-slate-300 shadow-md">
              <button
                type="button"
                onClick={() => setFiltresCouches((f) => ({ ...f, trunk: !f.trunk }))}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-md border cursor-pointer ${filtresCouches.trunk ? 'bg-blue-50 border-blue-300 text-blue-900' : 'opacity-40 border-slate-200'}`}
              >
                <span className="w-3.5 h-1 bg-[#1D4ED8] inline-block rounded" /> Trunk 144FO
              </button>
              <button
                type="button"
                onClick={() => setFiltresCouches((f) => ({ ...f, dist: !f.dist }))}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-md border cursor-pointer ${filtresCouches.dist ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'opacity-40 border-slate-200'}`}
              >
                <span className="w-3.5 h-1 bg-[#059669] inline-block rounded" /> Distribution
              </button>
              <button
                type="button"
                onClick={() => setFiltresCouches((f) => ({ ...f, spc: !f.spc }))}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-md border cursor-pointer ${filtresCouches.spc ? 'bg-indigo-50 border-indigo-300 text-indigo-900' : 'opacity-40 border-slate-200'}`}
              >
                <span className="w-2.5 h-2.5 bg-[#4F46E5] inline-block rotate-45 rounded-[1px]" /> SPC
              </button>
              <button
                type="button"
                onClick={() => setFiltresCouches((f) => ({ ...f, pbo: !f.pbo, saturesOnly: false }))}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-md border cursor-pointer ${filtresCouches.pbo && !filtresCouches.saturesOnly ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'opacity-50 border-slate-200'}`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#10B981] inline-block" /> PBO
              </button>
              <button
                type="button"
                onClick={() => setFiltresCouches((f) => ({ ...f, pbo: true, saturesOnly: !f.saturesOnly }))}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-md border cursor-pointer ${filtresCouches.saturesOnly ? 'bg-rose-600 text-white border-rose-700' : 'bg-rose-50 border-rose-200 text-rose-800'}`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] inline-block" /> Saturés
              </button>
              <button
                type="button"
                onClick={() => setFiltresCouches((f) => ({ ...f, pannes: !f.pannes }))}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-md border cursor-pointer ${filtresCouches.pannes ? 'bg-rose-100 border-rose-400 text-rose-900' : 'opacity-40 border-slate-200'}`}
              >
                <span className="w-3.5 h-3.5 rounded-full bg-[#DC2626] text-white text-[9px] flex items-center justify-center font-black">✕</span> Pannes ({(carteData.tickets_actifs || []).length})
              </button>
            </div>

            {/* Tiroir latéral 3D interactif superposé proprement à droite */}
            {selectionCarte && (
              <div className="absolute top-2.5 right-2.5 bottom-2.5 w-[calc(100%-20px)] sm:w-[455px] z-20 overflow-y-auto rounded-xl shadow-2xl">
                <InspecteurElementReseau
                  selection={selectionCarte}
                  planData={planCarte}
                  chargementPlan={chargementPlanCarte}
                  equipementsCarte={carteData.equipements || []}
                  poteauxCarte={carteData.poteaux || []}
                  jointsCarte={carteData.joints || []}
                  onFermer={() => selectionnerSurCarte(null)}
                  onSelectElement={(nextSel) => selectionnerSurCarte(nextSel)}
                  onOccuperBrin={(codeObj, sroObj, cabRef, brin, etat, dest) =>
                    occuperBrinDirect(codeObj, sroObj, cabRef, brin, etat, dest, true)
                  }
                  onUtiliserBrin={(codeObj, sroObj, brin) => affecterBrinJoint(codeObj, sroObj, brin, true)}
                  onMajPortsPbo={(eq, nb) => majPortsPboDirect(eq, nb, true)}
                  onMajPortIndividuel={(eq, port, etat, client) =>
                    majPortIndividuelDirect(eq, port, etat, client, true)
                  }
                  onSimulerCoupure={(codeCable) => simulerCoupureCable(codeCable)}
                  onPreviewPointCoupure={(pt) => {
                    setPointCoupurePreview(pt);
                    if (pt?.lat && pt?.lng && mapRef.current) {
                      mapRef.current.panTo([pt.lat, pt.lng]);
                    }
                  }}
                  onCreerTicket={(k, item) => ouvrirModalTicketDepuisElement(k, item)}
                  onAssignerBrinTicket={(k, item, brin) => ouvrirModalTicketDepuisElement(k, item, brin)}
                  onValiderTicketBrin={(tk, codeObj) => validerTicketBrinDirect(tk, codeObj, true)}
                  onOuvrirPlanComplet={(codeObj) => ouvrirPlanBoite(codeObj)}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ONGLET 2 : PLAN DE BOÎTE COULEUR EIA/TIA-598 */}
      {onglet === 'plan' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-wrap items-center gap-3">
            <input
              type="text"
              placeholder="Code SPC ou PBO (ex. CKYMTT01-SPC144-01)"
              value={codeBoite}
              onChange={(e) => setCodeBoite(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && ouvrirPlanBoite(codeBoite)}
              className="border border-slate-300 rounded-lg px-3 py-2 text-sm flex-1 min-w-[240px]"
            />
            <button
              onClick={() => ouvrirPlanBoite(codeBoite)}
              className="px-4 py-2 rounded-lg bg-[#142D4E] text-white text-sm font-semibold"
            >
              Afficher le plan de soudure
            </button>
            <input
              type="text"
              placeholder="Filtrer par fibre, câble ou PBO..."
              value={filtreFibre}
              onChange={(e) => setFiltreFibre(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-2 text-sm w-60"
            />
          </div>

          {planBoite ? (
            <div className="space-y-4">
              <InspecteurElementReseau
                selection={{
                  kind: planBoite?.equipement?.type === 'pbo' || planBoite?.equipement?.type === 'pbi'
                    ? 'pbo'
                    : planBoite?.cable
                      ? 'cable'
                      : 'spc',
                  data: planBoite?.equipement || planBoite?.cable || { code: planBoite.code, capacite: 144 },
                }}
                planData={planBoite}
                chargementPlan={false}
                equipementsCarte={carteData.equipements || []}
                poteauxCarte={carteData.poteaux || []}
                jointsCarte={carteData.joints || []}
                onOccuperBrin={(codeObj, sroObj, cabRef, brin, etat, dest) =>
                  occuperBrinDirect(codeObj, sroObj, cabRef, brin, etat, dest, false)
                }
                onUtiliserBrin={(codeObj, sroObj, brin) => affecterBrinJoint(codeObj, sroObj, brin, false)}
                onMajPortsPbo={(eq, nb) => majPortsPboDirect(eq, nb, false)}
                onMajPortIndividuel={(eq, port, etat, client) =>
                  majPortIndividuelDirect(eq, port, etat, client, false)
                }
                onValiderTicketBrin={(tk, codeObj) => validerTicketBrinDirect(tk, codeObj, false)}
                onCreerTicket={(k, item) => ouvrirModalTicketDepuisElement(k, item)}
                onAssignerBrinTicket={(k, item, brin) => ouvrirModalTicketDepuisElement(k, item, brin)}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-3 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setVoirTableauTechnique((v) => !v)}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold hover:bg-slate-200"
                >
                  {voirTableauTechnique ? 'Masquer le tableau technique' : `Afficher le tableau technique ingénieurs (${(planBoite.routing || []).length} lignes)`}
                </button>
                {planBoite.equipement?.rot_image_path && (
                  <a
                    href={planBoite.equipement.rot_image_path}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-semibold"
                  >
                    Ouvrir schéma image RoT original
                  </a>
                )}
              </div>

              {voirTableauTechnique && (
              <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="p-2.5 text-left">OLT / SRO / Splitter</th>
                      <th className="p-2.5 text-left">Câble entrant</th>
                      <th className="p-2.5 text-center">Tube</th>
                      <th className="p-2.5 text-center">Fibre</th>
                      <th className="p-2.5 text-center">Action</th>
                      <th className="p-2.5 text-center">Fibre sort.</th>
                      <th className="p-2.5 text-center">Tube sort.</th>
                      <th className="p-2.5 text-left">Câble sortant</th>
                      <th className="p-2.5 text-left">PBO destination</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(planBoite.routing || [])
                      .filter((r) => {
                        if (!filtreFibre) return true;
                        const s = filtreFibre.toLowerCase();
                        return [r.cable_entrant, r.cable_sortant, r.pbo_destination, r.action, String(r.fibre_entrant)]
                          .some((v) => String(v || '').toLowerCase().includes(s));
                      })
                      .map((r) => {
                        const cTubeIn = getCouleurFibre(r.tube_entrant);
                        const cFibIn = getCouleurFibre(r.fibre_entrant);
                        const cTubeOut = getCouleurFibre(r.tube_sortant);
                        const cFibOut = getCouleurFibre(r.fibre_sortant);
                        const isNoCut = (r.action || '').toLowerCase().includes('no cut');
                        return (
                          <tr key={r.id} className="hover:bg-slate-50">
                            <td className="p-2 text-slate-600">
                              <div className="font-medium text-slate-800">{r.olt_name || '-'} {r.olt_carte ? `C${r.olt_carte}/P${r.olt_port}` : ''}</div>
                              <div className="text-[11px] text-slate-500">{r.splitter_name || ''} {r.splitter_output || ''}</div>
                            </td>
                            <td className="p-2 font-mono">{r.cable_entrant || '-'}</td>
                            <td className="p-2 text-center">
                              <span className="px-2 py-0.5 rounded font-bold border border-slate-300" style={{ backgroundColor: cTubeIn.hex, color: cTubeIn.texte }}>
                                T{r.tube_entrant || '-'}
                              </span>
                            </td>
                            <td className="p-2 text-center">
                              <span className="px-2 py-0.5 rounded font-bold border border-slate-300" style={{ backgroundColor: cFibIn.hex, color: cFibIn.texte }}>
                                F{r.fibre_entrant || '-'}
                              </span>
                            </td>
                            <td className="p-2 text-center">
                              <span className={`px-2 py-0.5 rounded-full font-semibold ${isNoCut ? 'bg-slate-100 text-slate-600' : 'bg-emerald-100 text-emerald-800'}`}>
                                {r.action}
                              </span>
                            </td>
                            <td className="p-2 text-center">
                              <span className="px-2 py-0.5 rounded font-bold border border-slate-300" style={{ backgroundColor: cFibOut.hex, color: cFibOut.texte }}>
                                F{r.fibre_sortant || '-'}
                              </span>
                            </td>
                            <td className="p-2 text-center">
                              <span className="px-2 py-0.5 rounded font-bold border border-slate-300" style={{ backgroundColor: cTubeOut.hex, color: cTubeOut.texte }}>
                                T{r.tube_sortant || '-'}
                              </span>
                            </td>
                            <td className="p-2 font-mono">{r.cable_sortant || '-'}</td>
                            <td className="p-2 font-semibold text-[#0284C7]">{r.pbo_destination || '-'}</td>
                          </tr>
                        );
                      })}
                    {(planBoite.routing || []).length === 0 && (
                      <tr><td colSpan="9" className="p-6 text-center text-slate-400">Aucune liaison optique enregistrée pour cette boîte. Importez la Routing Table Excel ou ajoutez une soudure ci-dessous.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              )}

              {/* Ajout manuel d'une soudure */}
              <form onSubmit={ajouterSoudure} className="bg-white p-4 rounded-xl border border-slate-200 grid grid-cols-2 md:grid-cols-5 gap-3">
                <input required placeholder="Câble entrant" value={formSoudure.cable_entrant} onChange={(e) => setFormSoudure({ ...formSoudure, cable_entrant: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-sm" />
                <input type="number" min="1" max="24" placeholder="Tube in" value={formSoudure.tube_entrant} onChange={(e) => setFormSoudure({ ...formSoudure, tube_entrant: Number(e.target.value) })} className="border rounded-lg px-2.5 py-1.5 text-sm" />
                <input type="number" min="1" max="288" placeholder="Fibre in" value={formSoudure.fibre_entrant} onChange={(e) => setFormSoudure({ ...formSoudure, fibre_entrant: Number(e.target.value) })} className="border rounded-lg px-2.5 py-1.5 text-sm" />
                <select value={formSoudure.action} onChange={(e) => setFormSoudure({ ...formSoudure, action: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-sm">
                  <option value="Splice">Splice</option>
                  <option value="No Cut">No Cut</option>
                  <option value="Joint">Joint</option>
                  <option value="En attente">En attente</option>
                </select>
                <input placeholder="Câble sortant" value={formSoudure.cable_sortant} onChange={(e) => setFormSoudure({ ...formSoudure, cable_sortant: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-sm" />
                <input type="number" min="1" max="24" placeholder="Tube out" value={formSoudure.tube_sortant} onChange={(e) => setFormSoudure({ ...formSoudure, tube_sortant: Number(e.target.value) })} className="border rounded-lg px-2.5 py-1.5 text-sm" />
                <input type="number" min="1" max="288" placeholder="Fibre out" value={formSoudure.fibre_sortant} onChange={(e) => setFormSoudure({ ...formSoudure, fibre_sortant: Number(e.target.value) })} className="border rounded-lg px-2.5 py-1.5 text-sm" />
                <input placeholder="PBO destination" value={formSoudure.pbo_destination} onChange={(e) => setFormSoudure({ ...formSoudure, pbo_destination: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-sm" />
                <button type="submit" className="col-span-2 px-4 py-1.5 rounded-lg bg-[#0284C7] text-white text-sm font-semibold">
                  + Enregistrer soudure
                </button>
              </form>
            </div>
          ) : (
            <div className="bg-white p-8 rounded-xl border border-slate-200 text-center text-slate-500 text-sm">
              Saisissez le code d'une boîte SPC ou PBO (ou cliquez sur une boîte sur la Carte SIG) pour consulter son plan de soudure couleur EIA/TIA-598.
            </div>
          )}
        </div>
      )}

      {/* ONGLET 3 : TICKETS MAINTENANCE (SÉPARÉS À FAIRE / TERMINÉS) */}
      {onglet === 'tickets' && (() => {
        const nbActifs = tickets.filter((t) => t.statut !== 'cloture' && t.statut !== 'rejete').length;
        const nbTermines = tickets.filter((t) => t.statut === 'cloture' || t.statut === 'rejete').length;
        const ticketsAffiches = tickets.filter((t) => {
          const estClos = t.statut === 'cloture' || t.statut === 'rejete';
          return ongletTicketsStatut === 'termines' ? estClos : !estClos;
        });

        return (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setOngletTicketsStatut('actifs')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  ongletTicketsStatut === 'actifs' ? 'bg-[#142D4E] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                En cours ({nbActifs})
              </button>
              <button
                type="button"
                onClick={() => setOngletTicketsStatut('termines')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  ongletTicketsStatut === 'termines' ? 'bg-[#142D4E] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Terminés ({nbTermines})
              </button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
              <tr>
                <th className="p-3 text-left">Référence</th>
                <th className="p-3 text-left">Élément / SRO</th>
                <th className="p-3 text-left">Cause & Priorité</th>
                <th className="p-3 text-left">Prestataire / Tech</th>
                <th className="p-3 text-left">Statut & Garantie</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ticketsAffiches.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="p-3 font-mono font-semibold text-[#142D4E]">
                    {t.reference}
                    {t.est_sous_garantie && (
                      <div className="mt-1 inline-block px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                        SOUS GARANTIE
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    <div className="font-semibold">{t.element_code || t.titre}</div>
                    {t.titre && t.element_code && (
                      <div className="text-[11.5px] text-slate-700">{t.titre}</div>
                    )}
                    <div className="text-xs text-slate-500">{t.element_type.toUpperCase()} | SRO : {t.sro_code || '-'}</div>
                    {(t.distance_otdr_m || t.poteau_proche_code || (t.latitude && t.longitude)) && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                        {t.distance_otdr_m && (
                          <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-900 font-bold">
                            Coupure à {t.distance_otdr_m} m
                          </span>
                        )}
                        {t.poteau_proche_code && (
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold">
                            Poteau : {t.poteau_proche_code}
                          </span>
                        )}
                        {t.latitude && t.longitude && (
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${t.latitude},${t.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-[#0284C7] font-bold hover:bg-sky-100"
                          >
                            Itinéraire GPS -&gt;
                          </a>
                        )}
                      </div>
                    )}
                    {(t.fibre_assignee || t.fibre_reelle) && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {t.fibre_assignee && (
                          <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 text-[10.5px] font-bold">
                            Brin GFO : T{t.tube_assigne || Math.ceil(t.fibre_assignee / 12)} / F{t.fibre_assignee}
                          </span>
                        )}
                        {t.fibre_reelle && Number(t.fibre_reelle) !== Number(t.fibre_assignee) && (
                          <span className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${t.brin_valide_gfo ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900 border border-amber-300'}`}>
                            Terrain : T{t.tube_reel || Math.ceil(t.fibre_reelle / 12)} / F{t.fibre_reelle} {t.brin_valide_gfo ? '(Validé)' : '(À valider GFO)'}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    <div className="text-xs font-medium">{CAUSES.find((c) => c.val === t.cause)?.label || t.cause}</div>
                    <span className={`text-[11px] font-semibold ${t.priorite === 'critique' ? 'text-rose-600' : 'text-amber-600'}`}>
                      Priorité {t.priorite}
                    </span>
                  </td>
                  <td className="p-3 text-xs">
                    <div>Prestataire : <b>{t.prestataire?.nom || 'Non assigné'}</b></div>
                    <div className="mt-1">
                      <select
                        value={t.technicien_compte_id || ''}
                        onChange={(e) => majTicket(t.id, { technicien_compte_id: e.target.value ? Number(e.target.value) : null })}
                        className="border rounded px-2 py-1 text-xs"
                      >
                        <option value="">Affecter technicien...</option>
                        {toArr(dash?.techniciens).map((tc) => (
                          <option key={tc.id} value={tc.id}>{tc.nom}</option>
                        ))}
                      </select>
                    </div>
                  </td>
                  <td className="p-3">
                    <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${STATUT_BADGE[t.statut] || 'bg-slate-100'}`}>
                      {t.statut}
                    </span>
                    {t.garantie_jusqu_au && (
                      <div className="text-[11px] text-slate-500 mt-1">Garantie : {t.garantie_jusqu_au}</div>
                    )}
                  </td>
                  <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      onClick={() => {
                        if (t.element_code) {
                          setCodeBoite(t.element_code);
                          ouvrirPlanBoite(t.element_code);
                          setOnglet('plan');
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-sky-50 text-[#0284C7] border border-sky-200 text-xs font-bold hover:bg-sky-100 cursor-pointer"
                    >
                      Vue 3D
                    </button>
                    <button
                      onClick={() => {
                        setModalDetailTicket(t);
                        setFormDetailTicket({
                          diagnostic: t.diagnostic || '',
                          travaux_effectues: t.travaux_effectues || '',
                          requisition_statut: t.requisition_statut || 'aucune',
                          matCode: '',
                          matQte: 1,
                          tube_assigne: t.tube_assigne ? String(t.tube_assigne) : '',
                          fibre_assignee: t.fibre_assignee ? String(t.fibre_assignee) : '',
                          tube_reel: t.tube_reel ? String(t.tube_reel) : '',
                          fibre_reelle: t.fibre_reelle ? String(t.fibre_reelle) : '',
                          motif_changement_brin: t.motif_changement_brin || '',
                        });
                      }}
                      className="px-2.5 py-1 rounded bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200"
                    >
                      Détails / Photos
                    </button>
                    {t.statut !== 'cloture' && (
                      <>
                        <button
                          onClick={() => {
                            setModalJoint(t);
                            setFormJoint({
                              code_cable: t.element_type === 'cable' ? (t.element_code || '') : '',
                              latitude: t.latitude ? String(t.latitude) : '',
                              longitude: t.longitude ? String(t.longitude) : '',
                              marqueur_cable: '',
                              longueur_remplacee_m: '',
                              notes: '',
                            });
                          }}
                          className="px-2.5 py-1 rounded bg-orange-50 text-orange-700 text-xs font-semibold hover:bg-orange-100"
                        >
                          + Joint
                        </button>
                        {t.statut !== 'repare' && (
                          <button
                            onClick={() => majTicket(t.id, { statut: 'repare' })}
                            className="px-2.5 py-1 rounded bg-teal-50 text-teal-700 text-xs font-semibold hover:bg-teal-100"
                          >
                            Marquer réparé
                          </button>
                        )}
                        {peutGererGfo && (
                          <button
                            onClick={() => majTicket(t.id, { statut: 'cloture' })}
                            className="px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                          >
                            Valider & Clôturer
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {ticketsAffiches.length === 0 && (
                <tr><td colSpan="6" className="p-8 text-center text-slate-400">Aucun ticket dans cette section.</td></tr>
              )}
            </tbody>
          </table>
          </div>
        </div>
        );
      })()}

      {/* ONGLET 4 : STOCK TAMPON PRESTATAIRE */}
      {onglet === 'stock' && (
        <div className="space-y-4">
          {peutGererGfo && (
            <form onSubmit={doterStock} className="bg-white p-4 rounded-xl border border-slate-200 grid grid-cols-1 md:grid-cols-6 gap-3">
              <select
                required
                value={formDotation.prestataire_compte_id}
                onChange={(e) => setFormDotation({ ...formDotation, prestataire_compte_id: e.target.value })}
                className="border rounded-lg px-3 py-2 text-sm"
              >
                <option value="">Choisir prestataire...</option>
                {toArr(dash?.prestataires).map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
              </select>
              <input required placeholder="Code article" value={formDotation.article_code} onChange={(e) => setFormDotation({ ...formDotation, article_code: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
              <input required placeholder="Désignation matériel" value={formDotation.article_nom} onChange={(e) => setFormDotation({ ...formDotation, article_nom: e.target.value })} className="border rounded-lg px-3 py-2 text-sm md:col-span-2" />
              <input required type="number" step="0.1" placeholder="Quantité" value={formDotation.quantite} onChange={(e) => setFormDotation({ ...formDotation, quantite: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#142D4E] text-white text-sm font-semibold">
                Doter stock tampon
              </button>
            </form>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 border-b text-xs">
                <tr>
                  <th className="p-3 text-left">Prestataire</th>
                  <th className="p-3 text-left">Article</th>
                  <th className="p-3 text-right">Doté ({stockTampon.periode_mois})</th>
                  <th className="p-3 text-right">Consommé</th>
                  <th className="p-3 text-right">Restant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {toArr(stockTampon?.lignes).map((l) => (
                  <tr key={l.id}>
                    <td className="p-3 font-semibold">{l.prestataire?.nom || `#${l.prestataire_compte_id}`}</td>
                    <td className="p-3">{l.article_nom} <span className="text-xs text-slate-400">({l.article_code})</span></td>
                    <td className="p-3 text-right">{l.quantite_dotee} {l.unite}</td>
                    <td className="p-3 text-right text-amber-700">{l.quantite_consommee} {l.unite}</td>
                    <td className={`p-3 text-right font-bold ${l.quantite_restante <= l.seuil_alerte ? 'text-rose-600' : 'text-emerald-700'}`}>
                      {l.quantite_restante} {l.unite}
                    </td>
                  </tr>
                ))}
                {(stockTampon.lignes || []).length === 0 && (
                  <tr><td colSpan="5" className="p-8 text-center text-slate-400">Aucune dotation stock tampon enregistrée ce mois-ci.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ONGLET DIRECTION & SLA (LOT 6D) */}
      {onglet === 'direction' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200">
            <h3 className="font-bold text-[#142D4E]">Direction &amp; SLA {villeFiltre ? `· ${villeFiltre}` : ''}</h3>
            <button
              type="button"
              onClick={() => telechargerRapportDirectionPdf(dash, villeFiltre, compte?.entreprise?.nom || 'GFO Guinée')}
              className="px-4 py-2 rounded-lg bg-[#142D4E] hover:bg-[#1e3f6e] text-white text-xs font-bold cursor-pointer"
            >
              Rapport PDF
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
              <h4 className="font-bold text-sm text-[#142D4E]">Avancement des câbles par statut</h4>
              {toArr(dash?.direction?.avancement_cables).map((row) => {
                const totalKm = Math.max(0.01, Number(stats.lineaire_km) || 0.01);
                const pct = Math.min(100, Math.round((Number(row.km || 0) / totalKm) * 100));
                return (
                  <div key={row.statut || 'inconnu'} className="space-y-1">
                    <div className="flex justify-between text-xs font-semibold">
                      <span>{row.statut || 'Non défini'} ({row.total} câbles)</span>
                      <span>{(Number(row.longueur_totale_m || 0) / 1000).toFixed(2)} km ({pct}%)</span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-[#0284C7]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
              <h4 className="font-bold text-sm text-[#142D4E]">Performance & Garanties par Prestataire</h4>
              {(dash?.direction?.performance_prestataires || []).length === 0 ? (
                <p className="text-xs text-slate-400">Aucun ticket assigné à un prestataire sur cette zone pour le moment.</p>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b">
                    <tr>
                      <th className="p-2 text-left">Prestataire</th>
                      <th className="p-2 text-right">Tickets</th>
                      <th className="p-2 text-right">Clôturés</th>
                      <th className="p-2 text-right">Sous garantie</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {toArr(dash?.direction?.performance_prestataires).map((p) => {
                      const nom = (dash?.prestataires || []).find((x) => Number(x.id) === Number(p.prestataire_compte_id))?.nom || `#${p.prestataire_compte_id}`;
                      return (
                        <tr key={p.prestataire_compte_id}>
                          <td className="p-2 font-semibold">{nom}</td>
                          <td className="p-2 text-right">{p.total_tickets}</td>
                          <td className="p-2 text-right text-emerald-700 font-bold">{p.clotures}</td>
                          <td className="p-2 text-right text-rose-600 font-bold">{p.reprises_garantie}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* SUIVI BOQ / MÉTRAGE AUTOMATIQUE & PLANNING PAR SRO (remplace BOQ.xlsx & PLANNING.xlsx) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-bold text-sm text-[#142D4E]">BOQ Câbles &amp; Équipements</h4>
                <button
                  type="button"
                  onClick={() => {
                    const rows = [
                      ['Type', 'Capacite / Categorie', 'Quantite', 'Metrage_m', 'Metrage_km'],
                      ...toArr(dash?.direction?.boq_cables).map((b) => [
                        b.fonction || 'DISTRIBUTION',
                        `${b.capacite} FO`,
                        b.nb_cables,
                        b.longueur_m || 0,
                        ((Number(b.longueur_m) || 0) / 1000).toFixed(2),
                      ]),
                      ['EQUIPEMENT', 'Boitiers SPC', stats.spc || 0, '-', '-'],
                      ['EQUIPEMENT', 'Boitiers PBO / PBI', stats.pbo || 0, '-', '-'],
                      ['EQUIPEMENT', 'Poteaux support', stats.poteaux || 0, '-', '-'],
                      ['EQUIPEMENT', 'Joints de reparation', stats.joints || 0, '-', '-'],
                    ];
                    const csv = rows.map((r) => r.join(';')).join('\n');
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `BOQ_GFO_${villeFiltre || 'Global'}.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  Exporter CSV
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b text-slate-600">
                    <tr>
                      <th className="p-2 text-left">Fonction</th>
                      <th className="p-2 text-left">Capacité</th>
                      <th className="p-2 text-right">Tronçons</th>
                      <th className="p-2 text-right">Linéaire (km)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {toArr(dash?.direction?.boq_cables).map((b, idx) => (
                      <tr key={idx}>
                        <td className="p-2 font-semibold text-slate-700">{b.fonction || 'DISTRIBUTION'}</td>
                        <td className="p-2 font-extrabold text-[#142D4E]">{b.capacite} FO</td>
                        <td className="p-2 text-right">{b.nb_cables}</td>
                        <td className="p-2 text-right font-bold text-[#0284C7]">{((Number(b.longueur_m) || 0) / 1000).toFixed(2)} km</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="grid grid-cols-4 gap-2 pt-2 border-t border-slate-100 text-center text-xs">
                <div className="bg-slate-50 rounded-lg p-2">
                  <div className="text-[10px] text-slate-500">SPC</div>
                  <div className="font-extrabold text-[#142D4E]">{stats.spc ?? 0}</div>
                </div>
                <div className="bg-slate-50 rounded-lg p-2">
                  <div className="text-[10px] text-slate-500">PBO / PBI</div>
                  <div className="font-extrabold text-[#0284C7]">{stats.pbo ?? 0}</div>
                </div>
                <div className="bg-slate-50 rounded-lg p-2">
                  <div className="text-[10px] text-slate-500">Poteaux</div>
                  <div className="font-extrabold text-slate-700">{stats.poteaux ?? 0}</div>
                </div>
                <div className="bg-slate-50 rounded-lg p-2">
                  <div className="text-[10px] text-slate-500">Joints</div>
                  <div className="font-extrabold text-orange-600">{stats.joints ?? 0}</div>
                </div>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
              <h4 className="font-bold text-sm text-[#142D4E]">Suivi par SRO</h4>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b text-slate-600">
                    <tr>
                      <th className="p-2 text-left">SRO</th>
                      <th className="p-2 text-right">Câbles</th>
                      <th className="p-2 text-right">Linéaire</th>
                      <th className="p-2 text-right">Joints</th>
                      <th className="p-2 text-right">Pannes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {toArr(dash?.direction?.planning_sros).map((s) => (
                      <tr key={s.sro_code} className="hover:bg-slate-50">
                        <td className="p-2 font-extrabold text-[#142D4E]">{s.sro_code}</td>
                        <td className="p-2 text-right">{s.nb_cables}</td>
                        <td className="p-2 text-right font-bold text-[#0284C7]">{Number(s.km_total || 0).toFixed(2)} km</td>
                        <td className="p-2 text-right text-orange-600 font-bold">{s.nb_joints || 0}</td>
                        <td className="p-2 text-right text-rose-600 font-bold">{s.nb_pannes || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ONGLET 5 : ALERTES PRÉDICTIVES, IMPORT GFO & PARAMÈTRES */}
      {onglet === 'alertes' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Alertes */}
          <div className="space-y-4">
            <div className="bg-white p-4 rounded-xl border border-orange-200">
              <h3 className="font-bold text-orange-800 mb-2">Alertes Multi-Joints (seuil : {formParams.seuil_alerte_joints} joints)</h3>
              {(alertes.multi_joints || []).length === 0 ? (
                <p className="text-xs text-slate-500">Aucun câble ne dépasse le seuil de joints.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {toArr(alertes?.multi_joints).map((c) => (
                    <li key={c.id} className="p-2 rounded bg-orange-50 flex justify-between">
                      <span><b>{c.code_cable}</b> (SRO {c.sro_code || '-'})</span>
                      <span className="font-bold text-orange-700">{c.nb_joints} joints : remplacer tronçon</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="bg-white p-4 rounded-xl border border-rose-200">
              <h3 className="font-bold text-rose-800 mb-2">Alertes Pannes Récurrentes (seuil : {formParams.seuil_alerte_pannes} pannes)</h3>
              {(alertes.pannes_cables || []).length === 0 && (alertes.pannes_equipements || []).length === 0 ? (
                <p className="text-xs text-slate-500">Aucune zone en récidive critique détectée.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {toArr(alertes?.pannes_cables).map((c) => (
                    <li key={`c-${c.id}`} className="p-2 rounded bg-rose-50 flex justify-between">
                      <span>Câble <b>{c.code_cable}</b></span>
                      <span className="font-bold text-rose-700">{c.nb_pannes} pannes : traiter cause racine</span>
                    </li>
                  ))}
                  {toArr(alertes?.pannes_equipements).map((eq) => (
                    <li key={`e-${eq.id}`} className="p-2 rounded bg-rose-50 flex justify-between">
                      <span>{eq.type.toUpperCase()} <b>{eq.code}</b></span>
                      <span className="font-bold text-rose-700">{eq.nb_pannes} pannes</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="bg-white p-4 rounded-xl border border-sky-200">
              <h3 className="font-bold text-sky-900 mb-2">PBO Saturés (Passerelle MOONA)</h3>
              {(alertes.pbo_satures || []).length === 0 ? (
                <p className="text-xs text-slate-500">Aucun PBO saturé détecté.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {toArr(alertes?.pbo_satures).map((p) => (
                    <li key={p.id} className="p-2 rounded bg-sky-50 flex justify-between">
                      <span><b>{p.code}</b> ({p.ports_utilises}/{p.ports_total} ports)</span>
                      <span className="font-semibold text-sky-700">Densification requise</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Importateur 1 clic + Paramètres GFO */}
          {peutGererGfo && (
            <div className="space-y-4">
              <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-4">
                <h3 className="font-bold text-[#142D4E]">Importateur Réseau GFO (QGIS / Excel / RoT)</h3>

                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="text-sm font-semibold">1. Import Python Universel GeoPackage QGIS (.gpkg)</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      placeholder="Nom de la ville (ex. Sonfonia, Matoto)"
                      value={villeImport}
                      onChange={(e) => setVilleImport(e.target.value)}
                      className="border border-slate-300 rounded-lg px-2.5 py-1 text-xs w-48 bg-white"
                    />
                    <label className="flex items-center gap-1.5 text-xs text-slate-600">
                      <input type="checkbox" checked={inclurePoteauxImport} onChange={(e) => setInclurePoteauxImport(e.target.checked)} />
                      Inclure les poteaux
                    </label>
                  </div>
                  <input
                    type="file"
                    accept=".gpkg"
                    disabled={importEnCours}
                    onChange={(e) => lancerImport('gpkg', e.target.files)}
                    className="text-xs block w-full"
                  />
                </div>

                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="text-sm font-semibold">2. Table de Routage Excel (.xlsx)</div>
                  <input
                    type="file"
                    accept=".xlsx"
                    disabled={importEnCours}
                    onChange={(e) => lancerImport('xlsx', e.target.files)}
                    className="text-xs block w-full"
                  />
                </div>

                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="text-sm font-semibold">3. Plans de Boîte images (RoT/*.jpg)</div>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={importEnCours}
                    onChange={(e) => lancerImport('rot', e.target.files)}
                    className="text-xs block w-full"
                  />
                </div>

                {importEnCours && <div className="text-xs font-semibold text-[#0284C7]">Importation en cours, merci de patienter...</div>}
                <div className="pt-2 border-t border-slate-200 flex flex-wrap justify-between items-center gap-2">
                  <span className="text-xs text-slate-500">Export bureau d'études GFO :</span>
                  <div className="flex gap-2">
                    <a
                      href={`/sig-api/sig/export-gpkg?entreprise_id=${dash?.entreprise_id || compte?.entreprise_id || 1}${villeFiltre ? `&ville_zone=${encodeURIComponent(villeFiltre)}` : ''}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-[#142D4E] text-white text-xs font-semibold hover:bg-[#1e3a5f]"
                    >
                      Exporter QGIS (.gpkg)
                    </a>
                    <a
                      href="/api/v1/ftth/export/cables-csv"
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200"
                    >
                      Exporter Câbles (CSV)
                    </a>
                    <a
                      href={`/api/v1/ftth/export/routing-csv${villeFiltre ? `?ville_zone=${encodeURIComponent(villeFiltre)}` : ''}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold hover:bg-emerald-100"
                    >
                      Exporter Routing (Excel)
                    </a>
                  </div>
                </div>
              </div>

              <form onSubmit={sauverParametres} className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
                <h3 className="font-bold text-[#142D4E]">Paramètres Seuils & Garanties GFO</h3>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <label className="text-xs text-slate-500">Seuil alerte Multi-Joints</label>
                    <input type="number" min="1" value={formParams.seuil_alerte_joints} onChange={(e) => setFormParams({ ...formParams, seuil_alerte_joints: Number(e.target.value) })} className="w-full border rounded-lg px-3 py-1.5 mt-1" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500">Seuil alerte Pannes récurrentes</label>
                    <input type="number" min="1" value={formParams.seuil_alerte_pannes} onChange={(e) => setFormParams({ ...formParams, seuil_alerte_pannes: Number(e.target.value) })} className="w-full border rounded-lg px-3 py-1.5 mt-1" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500">Garantie prestataire (jours)</label>
                    <input type="number" min="7" value={formParams.garantie_jours_defaut} onChange={(e) => setFormParams({ ...formParams, garantie_jours_defaut: Number(e.target.value) })} className="w-full border rounded-lg px-3 py-1.5 mt-1" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500">Mode matériel par défaut</label>
                    <select value={formParams.mode_materiel_defaut} onChange={(e) => setFormParams({ ...formParams, mode_materiel_defaut: e.target.value })} className="w-full border rounded-lg px-3 py-1.5 mt-1">
                      <option value="stock_tampon">Stock tampon mensuel</option>
                      <option value="requisition">Réquisition post-diagnostic</option>
                    </select>
                  </div>
                </div>
                <button type="submit" className="px-4 py-2 rounded-lg bg-[#142D4E] text-white text-sm font-semibold">
                  Enregistrer paramètres
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* ONGLET SAV ABONNÉS MOONA & ESCALADE GFO */}
      {onglet === 'sav' && peutGererSavMoona && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-[#142D4E]">SAV Abonnés MOONA Fibre &amp; Escalade GFO</h2>
              <p className="text-xs text-slate-500">
                Les plaintes clients déposées sur /abonne arrivent ici chez MOONA. Envoyez une équipe MOONA ou escaladez vers GFO Guinée si le défaut vient de l&apos;infrastructure.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <a
                href="/abonne"
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50 text-[#0284C7] text-xs font-bold hover:bg-sky-100"
              >
                Ouvrir Portail Abonné
              </a>
              <button
                type="button"
                onClick={chargerSavMoona}
                className="px-3 py-1.5 rounded-lg bg-[#142D4E] text-white text-xs font-bold cursor-pointer"
              >
                {savCharge ? 'Actualisation...' : 'Actualiser'}
              </button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#142D4E]">
                Tickets SAV reçus ({savData.tickets_sav.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-2.5">Référence</th>
                    <th className="px-3 py-2.5">Ligne &amp; Abonné</th>
                    <th className="px-3 py-2.5">Symptôme &amp; Diagnostic IA</th>
                    <th className="px-3 py-2.5">PBO / Zone</th>
                    <th className="px-3 py-2.5">Statut</th>
                    <th className="px-3 py-2.5 text-right">Actions MOONA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {savData.tickets_sav.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                        Aucun signalement abonné pour le moment.
                      </td>
                    </tr>
                  ) : (
                    savData.tickets_sav.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-extrabold text-[#142D4E]">
                          <div>{t.reference}</div>
                          {t.gfo_ticket_reference && (
                            <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 text-[10px] font-bold">
                              GFO: {t.gfo_ticket_reference}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-slate-800">{t.numero_ligne}</div>
                          <div className="text-slate-600">{t.nom_abonne} {t.telephone ? `(${t.telephone})` : ''}</div>
                        </td>
                        <td className="px-3 py-2.5 max-w-xs">
                          <div className="font-bold text-slate-800">{t.symptome}</div>
                          {t.description && <div className="text-slate-600 mt-0.5">{t.description}</div>}
                          {t.diagnostic_ia && <div className="text-[11px] text-sky-700 mt-0.5">{t.diagnostic_ia}</div>}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold">{t.pbo_code || 'Non lié'}</div>
                          <div className="text-slate-500">{t.quartier || t.ville_zone}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              t.statut === 'resolu'
                                ? 'bg-emerald-100 text-emerald-800'
                                : t.statut === 'escalade_gfo'
                                ? 'bg-purple-100 text-purple-800'
                                : t.statut === 'equipe_envoyee'
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {t.statut}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right space-x-1 whitespace-nowrap">
                          {t.statut !== 'resolu' && t.statut !== 'equipe_envoyee' && (
                            <button
                              type="button"
                              onClick={() => changerStatutSav(t.id, 'equipe_envoyee')}
                              className="px-2 py-1 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Envoyer équipe MOONA
                            </button>
                          )}
                          {t.statut !== 'resolu' && t.statut !== 'escalade_gfo' && (
                            <button
                              type="button"
                              onClick={() => {
                                setModalEscalade(t);
                                setFormEscalade({ motif_escalade: `Défaut réseau confirmé sur ${t.pbo_code || t.ville_zone} (ligne ${t.numero_ligne})`, cause: 'cable_coupe' });
                              }}
                              className="px-2 py-1 rounded-md bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Escalader à GFO Guinée
                            </button>
                          )}
                          {t.statut !== 'resolu' && (
                            <button
                              type="button"
                              onClick={() => changerStatutSav(t.id, 'resolu')}
                              className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Résolu
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Annuaire des lignes abonnés MOONA */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <form onSubmit={enregistrerLigneAbonne} className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
              <h3 className="text-sm font-extrabold text-[#142D4E]">Enregistrer un Numéro de Ligne Abonné</h3>
              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="N° Ligne (ex. MN-2026-003)" value={formLigne.numero_ligne} onChange={(e) => setFormLigne({ ...formLigne, numero_ligne: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs uppercase" />
                <input required placeholder="Nom complet abonné" value={formLigne.nom_abonne} onChange={(e) => setFormLigne({ ...formLigne, nom_abonne: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
                <input placeholder="Téléphone" value={formLigne.telephone} onChange={(e) => setFormLigne({ ...formLigne, telephone: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
                <input placeholder="Ville / Zone (Matoto...)" value={formLigne.ville_zone} onChange={(e) => setFormLigne({ ...formLigne, ville_zone: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
                <input placeholder="Quartier" value={formLigne.quartier} onChange={(e) => setFormLigne({ ...formLigne, quartier: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
                <input placeholder="Code PBO (ex. CKYMTT01-044)" value={formLigne.pbo_code} onChange={(e) => setFormLigne({ ...formLigne, pbo_code: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
                <input type="number" min="1" max="32" placeholder="Port PBO (1-16)" value={formLigne.pbo_port} onChange={(e) => setFormLigne({ ...formLigne, pbo_port: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
              </div>
              <button type="submit" className="w-full py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold cursor-pointer">
                Enregistrer la ligne abonné
              </button>
            </form>

            <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200">
                <h3 className="text-sm font-extrabold text-[#142D4E]">Lignes actives ({savData.lignes.length})</h3>
              </div>
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 text-[10px] uppercase">
                    <tr>
                      <th className="px-3 py-2">N° Ligne</th>
                      <th className="px-3 py-2">Abonné</th>
                      <th className="px-3 py-2">Zone</th>
                      <th className="px-3 py-2">PBO / Port</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {savData.lignes.map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-2 font-extrabold text-[#0284C7]">{l.numero_ligne}</td>
                        <td className="px-3 py-2 font-semibold">{l.nom_abonne}</td>
                        <td className="px-3 py-2 text-slate-600">{l.quartier ? `${l.quartier} (${l.ville_zone})` : l.ville_zone}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">{l.pbo_code || '-'} {l.pbo_port ? `#${l.pbo_port}` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL ESCALADE MOONA -> GFO GUINÉE */}
      {modalEscalade && (
        <div className="fixed inset-0 bg-black/50 z-[1200] flex items-center justify-center p-4">
          <form onSubmit={confirmerEscaladeGfo} className="bg-white rounded-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-base font-extrabold text-[#142D4E]">
              Escalader {modalEscalade.reference} vers GFO Guinée
            </h3>
            <p className="text-xs text-slate-600">
              Un ticket de maintenance infrastructure GFO pré-rempli sera créé sur le PBO <b>{modalEscalade.pbo_code || modalEscalade.ville_zone}</b>. Sa clôture par GFO résoudra automatiquement ce dossier SAV.
            </p>
            <div>
              <label className="text-xs font-bold text-slate-700">Cause réseau suspectée</label>
              <select
                value={formEscalade.cause}
                onChange={(e) => setFormEscalade({ ...formEscalade, cause: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-xs mt-1"
              >
                {CAUSES.map((c) => <option key={c.val} value={c.val}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700">Motif d&apos;escalade technique</label>
              <textarea
                required
                rows={3}
                value={formEscalade.motif_escalade}
                onChange={(e) => setFormEscalade({ ...formEscalade, motif_escalade: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-xs mt-1"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalEscalade(null)} className="px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer">
                Annuler
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold cursor-pointer">
                Créer le ticket GFO Guinée
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL NOUVEAU TICKET — DYNAMIQUE SELON LE TYPE D'ÉLÉMENT */}
      {modalTicket && (() => {
        const causesParType = {
          cable: ['cable_coupe', 'cable_brule', 'cable_vandalise', 'autre'],
          pbo: ['pbo_sature', 'defaut_soudure', 'densification', 'autre'],
          spc: ['defaut_soudure', 'densification', 'autre'],
          poteau: ['poteau_endommage', 'autre'],
          autre: CAUSES.map((c) => c.val),
        };
        const causesAutorisees = CAUSES.filter((c) => (causesParType[formTicket.element_type] || causesParType.autre).includes(c.val));
        const labelCode = {
          cable: 'Code du câble',
          pbo: 'Code du PBO',
          spc: 'Code du SPC',
          poteau: 'Code du poteau',
          autre: 'Référence',
        }[formTicket.element_type] || 'Code';

        return (
          <div className="fixed inset-0 bg-black/50 z-[1200] flex items-center justify-center p-4">
            <form onSubmit={creerTicket} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-[#142D4E]">Nouveau ticket</h3>
                <label className="px-3 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#0284C7] border border-sky-200 text-xs font-bold cursor-pointer">
                  {analyseIaEnCours ? 'Analyse...' : 'Analyser une photo'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={analyseIaEnCours}
                    onChange={(e) => lancerDiagnosticPhotoIa(e.target.files?.[0])}
                  />
                </label>
              </div>

              {/* Choix clair du type d'intervention */}
              <div className="grid grid-cols-4 gap-1.5 bg-slate-100 p-1 rounded-xl">
                {[
                  { id: 'cable', lbl: 'Câble' },
                  { id: 'pbo', lbl: 'PBO' },
                  { id: 'spc', lbl: 'SPC' },
                  { id: 'poteau', lbl: 'Poteau' },
                ].map((tp) => {
                  const actif = formTicket.element_type === tp.id;
                  return (
                    <button
                      key={tp.id}
                      type="button"
                      onClick={() => {
                        const defCause = (causesParType[tp.id] || ['autre'])[0];
                        setFormTicket({ ...formTicket, element_type: tp.id, cause: defCause });
                      }}
                      className={`py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                        actif ? 'bg-white text-[#142D4E] shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tp.lbl}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  placeholder={labelCode}
                  value={formTicket.element_code}
                  onChange={(e) => setFormTicket({ ...formTicket, element_code: e.target.value })}
                  className="border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
                <select
                  value={formTicket.cause}
                  onChange={(e) => setFormTicket({ ...formTicket, cause: e.target.value })}
                  className="border border-slate-200 rounded-xl px-3 py-2.5 text-sm bg-white"
                >
                  {causesAutorisees.map((c) => <option key={c.val} value={c.val}>{c.label}</option>)}
                </select>
              </div>

              {/* Champs spécifiques selon le type sélectionné */}
              {formTicket.element_type === 'cable' && (
                <div className="grid grid-cols-3 gap-2.5">
                  <input
                    type="number"
                    min="0"
                    placeholder="Distance OTDR (m)"
                    value={formTicket.distance_otdr_m}
                    onChange={(e) => setFormTicket({ ...formTicket, distance_otdr_m: e.target.value })}
                    className="border border-slate-200 rounded-xl px-3 py-2 text-sm"
                  />
                  <input
                    type="number"
                    min="1"
                    max="24"
                    placeholder="Tube"
                    value={formTicket.tube_assigne}
                    onChange={(e) => setFormTicket({ ...formTicket, tube_assigne: e.target.value })}
                    className="border border-slate-200 rounded-xl px-3 py-2 text-sm"
                  />
                  <input
                    type="number"
                    min="1"
                    max="288"
                    placeholder="Brin"
                    value={formTicket.fibre_assignee}
                    onChange={(e) => setFormTicket({ ...formTicket, fibre_assignee: e.target.value })}
                    className="border border-slate-200 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
              )}

              {formTicket.element_type === 'spc' && (
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="number"
                    min="1"
                    max="24"
                    placeholder="Tube à souder"
                    value={formTicket.tube_assigne}
                    onChange={(e) => setFormTicket({ ...formTicket, tube_assigne: e.target.value })}
                    className="border border-slate-200 rounded-xl px-3 py-2 text-sm"
                  />
                  <input
                    type="number"
                    min="1"
                    max="288"
                    placeholder="Brin à souder"
                    value={formTicket.fibre_assignee}
                    onChange={(e) => setFormTicket({ ...formTicket, fibre_assignee: e.target.value })}
                    className="border border-slate-200 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
              )}

              {formTicket.element_type === 'pbo' && (
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="number"
                    min="1"
                    max="16"
                    placeholder="Port PBO (1-16)"
                    value={formTicket.port_assigne}
                    onChange={(e) => setFormTicket({ ...formTicket, port_assigne: e.target.value })}
                    className="border border-slate-200 rounded-xl px-3 py-2 text-sm"
                  />
                  <input
                    placeholder="Code SRO"
                    value={formTicket.sro_code}
                    onChange={(e) => setFormTicket({ ...formTicket, sro_code: e.target.value })}
                    className="border border-slate-200 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
              )}

              <input
                required
                placeholder="Objet de l'intervention"
                value={formTicket.titre}
                onChange={(e) => setFormTicket({ ...formTicket, titre: e.target.value })}
                className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
              />

              <textarea
                rows="2"
                placeholder="Note (optionnel)"
                value={formTicket.description}
                onChange={(e) => setFormTicket({ ...formTicket, description: e.target.value })}
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              />

              <div className="grid grid-cols-2 gap-3">
                <select
                  value={formTicket.prestataire_compte_id}
                  onChange={(e) => setFormTicket({ ...formTicket, prestataire_compte_id: e.target.value })}
                  className="border border-slate-200 rounded-xl px-3 py-2.5 text-sm bg-white"
                >
                  <option value="">Prestataire...</option>
                  {toArr(dash?.prestataires).map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
                </select>
                <select
                  value={formTicket.priorite}
                  onChange={(e) => setFormTicket({ ...formTicket, priorite: e.target.value })}
                  className="border border-slate-200 rounded-xl px-3 py-2.5 text-sm bg-white"
                >
                  <option value="critique">Priorité critique</option>
                  <option value="haute">Priorité haute</option>
                  <option value="normale">Priorité normale</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalTicket(false)} className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold cursor-pointer">Annuler</button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-[#142D4E] hover:bg-[#1e3f6e] text-white text-xs font-bold cursor-pointer">Créer</button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* MODAL AJOUT JOINT */}
      {modalJoint && (
        <div className="fixed inset-0 bg-black/50 z-[1200] flex items-center justify-center p-4">
          <form onSubmit={enregistrerJoint} className="bg-white rounded-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-lg font-bold text-[#142D4E]">Déclarer un Joint de réparation ({modalJoint.reference})</h3>
            <input required placeholder="Code câble" value={formJoint.code_cable} onChange={(e) => setFormJoint({ ...formJoint, code_cable: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="Latitude GPS" value={formJoint.latitude} onChange={(e) => setFormJoint({ ...formJoint, latitude: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
              <input placeholder="Longitude GPS" value={formJoint.longitude} onChange={(e) => setFormJoint({ ...formJoint, longitude: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
              <input placeholder="Marqueur câble" value={formJoint.marqueur_cable} onChange={(e) => setFormJoint({ ...formJoint, marqueur_cable: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
              <input type="number" placeholder="Longueur remplacée (m)" value={formJoint.longueur_remplacee_m} onChange={(e) => setFormJoint({ ...formJoint, longueur_remplacee_m: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            </div>
            <textarea rows="2" placeholder="Notes / détails soudures" value={formJoint.notes} onChange={(e) => setFormJoint({ ...formJoint, notes: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalJoint(null)} className="px-4 py-2 rounded-lg border text-sm">Annuler</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-orange-600 text-white text-sm font-semibold">Enregistrer le joint</button>
            </div>
          </form>
        </div>
      )}

      {/* FICHE D'INTERVENTION COMPLÈTE DU TICKET (RÉCAPITULATIF, CHRONOLOGIE, GALERIE PHOTOS, MATÉRIEL & BRIN) */}
      {modalDetailTicket && (
        <div className="fixed inset-0 bg-black/55 z-[1200] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-5 space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl">
            {/* En-tête Fiche d'Intervention */}
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-[#0284C7]">Fiche d&apos;Intervention Réseau</span>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${STATUT_BADGE[modalDetailTicket.statut] || 'bg-slate-100'}`}>
                    {modalDetailTicket.statut}
                  </span>
                  {modalDetailTicket.est_sous_garantie && (
                    <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10.5px] font-extrabold">SOUS GARANTIE</span>
                  )}
                </div>
                <h3 className="text-lg font-extrabold text-[#142D4E] mt-1">
                  {modalDetailTicket.reference} · {modalDetailTicket.element_code || modalDetailTicket.titre}
                </h3>
                {modalDetailTicket.titre && (
                  <p className="text-xs text-slate-600 mt-0.5">{modalDetailTicket.titre}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => telechargerFicheInterventionPdf(modalDetailTicket, compte?.entreprise?.nom || 'GFO Guinée')}
                  className="px-3 py-1.5 rounded-lg bg-[#142D4E] hover:bg-[#1e3f6e] text-xs font-bold text-white cursor-pointer"
                >
                  Télécharger PDF
                </button>
                <button onClick={() => setModalDetailTicket(null)} className="text-slate-400 hover:text-slate-700 text-lg font-bold px-1 cursor-pointer">&times;</button>
              </div>
            </div>

            {/* Bloc 1 : Synthèse & Localisation */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Cause &amp; Priorité</div>
                <div className="font-bold text-slate-800 mt-0.5">{CAUSES.find((c) => c.val === modalDetailTicket.cause)?.label || modalDetailTicket.cause}</div>
                <div className="text-[11px] font-bold text-amber-700">{modalDetailTicket.priorite}</div>
              </div>
              <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Zone / SRO</div>
                <div className="font-bold text-slate-800 mt-0.5">{modalDetailTicket.ville_zone || '-'}</div>
                <div className="text-[11px] text-slate-600">SRO : {modalDetailTicket.sro_code || '-'}</div>
              </div>
              <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Prestataire / Tech</div>
                <div className="font-bold text-slate-800 mt-0.5">{modalDetailTicket.prestataire?.nom || 'Non assigné'}</div>
                <div className="text-[11px] text-slate-600">{modalDetailTicket.technicien?.nom || '-'}</div>
              </div>
              <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <div className="text-[10px] text-slate-500 uppercase">Localisation OTDR</div>
                <div className="font-bold text-rose-700 mt-0.5">
                  {modalDetailTicket.distance_otdr_m ? `À ${modalDetailTicket.distance_otdr_m} m` : 'Sur site'}
                </div>
                {modalDetailTicket.poteau_proche_code && (
                  <div className="text-[11px] text-slate-700">Poteau : {modalDetailTicket.poteau_proche_code}</div>
                )}
                {modalDetailTicket.latitude && modalDetailTicket.longitude && (
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${modalDetailTicket.latitude},${modalDetailTicket.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] font-bold text-[#0284C7] underline"
                  >
                    Google Maps -&gt;
                  </a>
                )}
              </div>
            </div>

            {/* Chronologie d'intervention */}
            <div className="bg-slate-50 rounded-xl border border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <span>Créé : <b>{modalDetailTicket.created_at ? new Date(modalDetailTicket.created_at).toLocaleString('fr-FR') : '-'}</b></span>
              <span>En route : <b>{modalDetailTicket.debut_route_at ? new Date(modalDetailTicket.debut_route_at).toLocaleTimeString('fr-FR') : '-'}</b></span>
              <span>Sur place : <b>{modalDetailTicket.arrivee_site_at ? new Date(modalDetailTicket.arrivee_site_at).toLocaleTimeString('fr-FR') : '-'}</b></span>
              <span>Réparé : <b>{modalDetailTicket.repare_at ? new Date(modalDetailTicket.repare_at).toLocaleTimeString('fr-FR') : '-'}</b></span>
              <span>Clôturé : <b>{modalDetailTicket.cloture_at ? new Date(modalDetailTicket.cloture_at).toLocaleString('fr-FR') : '-'}</b></span>
            </div>

            {modalDetailTicket.description && (
              <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 text-xs text-slate-800 whitespace-pre-line">
                <span className="font-bold text-amber-900 block mb-0.5">Description / Contexte :</span>
                {modalDetailTicket.description}
              </div>
            )}

            {/* Photos adaptées au type d'intervention + Visionneuse Plein Écran */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
              <div className="text-xs font-bold text-[#142D4E]">Photos</div>
              {(() => {
                const tType = modalDetailTicket.element_type || 'cable';
                const slots = tType === 'poteau'
                  ? [
                      { id: 'avant', lbl: 'Avant', urls: toArr(modalDetailTicket.photos_avant_json) },
                      { id: 'apres', lbl: 'Après', urls: toArr(modalDetailTicket.photos_apres_json) },
                    ]
                  : (tType === 'pbo' || tType === 'spc')
                    ? [
                        { id: 'avant', lbl: 'Boîtier ouvert', urls: toArr(modalDetailTicket.photos_avant_json) },
                        { id: 'plan_soudure', lbl: 'Soudure / Cassette', urls: modalDetailTicket.photo_plan_soudure ? [modalDetailTicket.photo_plan_soudure] : [] },
                        { id: 'apres', lbl: 'Boîtier fermé', urls: toArr(modalDetailTicket.photos_apres_json) },
                        ...(modalDetailTicket.cause === 'densification' || modalDetailTicket.photo_jarretierage_sro
                          ? [{ id: 'jarretierage_sro', lbl: 'Jarretiérage SRO', urls: modalDetailTicket.photo_jarretierage_sro ? [modalDetailTicket.photo_jarretierage_sro] : [] }]
                          : []),
                      ]
                    : [
                        { id: 'avant', lbl: 'Avant coupure', urls: toArr(modalDetailTicket.photos_avant_json) },
                        { id: 'plan_soudure', lbl: 'Manchon / Soudure', urls: modalDetailTicket.photo_plan_soudure ? [modalDetailTicket.photo_plan_soudure] : [] },
                        { id: 'apres', lbl: 'Après réparation', urls: toArr(modalDetailTicket.photos_apres_json) },
                      ];

                return (
                  <div className={`grid gap-3 ${slots.length === 2 ? 'grid-cols-2' : slots.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-1 sm:grid-cols-3'}`}>
                    {slots.map((slot) => {
                      const validUrls = slot.urls.filter((u) => u && !brokenImgUrls[u]);
                      const lastUrl = validUrls[validUrls.length - 1];
                      return (
                        <div key={slot.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
                          {lastUrl ? (
                            <button
                              type="button"
                              onClick={() => setLightboxPhoto({ url: lastUrl, label: `${modalDetailTicket.reference} · ${slot.lbl}`, all: validUrls })}
                              className="relative group w-full h-32 bg-slate-900 overflow-hidden cursor-zoom-in"
                            >
                              <img
                                src={lastUrl}
                                alt={slot.lbl}
                                onError={() => setBrokenImgUrls((prev) => ({ ...prev, [lastUrl]: true }))}
                                className="w-full h-full object-cover group-hover:scale-105 transition"
                              />
                              <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-black/65 text-white text-[10px] font-bold">
                                Agrandir {validUrls.length > 1 ? `(${validUrls.length})` : ''}
                              </span>
                            </button>
                          ) : (
                            <div className="h-24 flex items-center justify-center text-[11px] text-slate-400 bg-slate-50/70">
                              Aucune photo
                            </div>
                          )}
                          <div className="p-2 flex items-center justify-between gap-1 border-t border-slate-100">
                            <span className="text-[11px] font-bold text-slate-700 truncate">{slot.lbl}</span>
                            <label className="px-2 py-1 rounded-md bg-sky-50 hover:bg-sky-100 text-[#0284C7] text-[10.5px] font-bold cursor-pointer shrink-0">
                              {lastUrl ? 'Ajouter' : '+ Photo'}
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={async (e) => {
                                  const f = e.target.files?.[0];
                                  if (!f) return;
                                  const fd = new FormData();
                                  fd.append('type', slot.id);
                                  fd.append('photo', f);
                                  try {
                                    const res = await api.post(`/ftth/tickets/${modalDetailTicket.id}/photo`, fd);
                                    setModalDetailTicket(res.ticket);
                                    setMessage('Photo enregistrée.');
                                    chargerTout(undefined, true);
                                  } catch (err) {
                                    setErreur(err.message);
                                  }
                                }}
                              />
                            </label>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* Sélection directe dans le Stock (déduction automatique, zéro saisie manuelle) */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#142D4E]">Matériel utilisé</span>
                {peutGererGfo && (
                  <button
                    type="button"
                    onClick={() => { setModalDetailTicket(null); changerOnglet('stock'); }}
                    className="text-[11px] font-bold text-[#0284C7] hover:underline cursor-pointer"
                  >
                    Gérer le stock →
                  </button>
                )}
              </div>

              {Array.isArray(modalDetailTicket.materiel_consomme_json) && modalDetailTicket.materiel_consomme_json.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {modalDetailTicket.materiel_consomme_json.map((m, idx) => {
                    const uid = m.uid || String(idx);
                    return (
                      <span key={uid} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-slate-800">
                        <span>{m.article || m.nom || m.code || m.code_article}</span>
                        <span className="text-[#0284C7]">× {m.quantite} {m.unite || 'u'}</span>
                        {modalDetailTicket.statut !== 'cloture' && (
                          <button
                            type="button"
                            title="Retirer et remettre en stock"
                            onClick={async () => {
                              try {
                                const res = await api.delete(`/ftth/tickets/${modalDetailTicket.id}/consommer-stock/${encodeURIComponent(uid)}`);
                                if (res?.ticket) setModalDetailTicket(res.ticket);
                                chargerTout(undefined, true);
                              } catch (err) {
                                setErreur(err.message);
                              }
                            }}
                            className="ml-0.5 text-slate-400 hover:text-rose-600 font-bold cursor-pointer"
                          >
                            &times;
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}

              {modalDetailTicket.statut !== 'cloture' && (() => {
                const lignesDispo = toArr(stockTampon?.lignes).filter((l) => {
                  if (Number(l.quantite_restante) <= 0) return false;
                  if (modalDetailTicket.prestataire_compte_id && Number(l.prestataire_compte_id) !== Number(modalDetailTicket.prestataire_compte_id)) {
                    return false;
                  }
                  return true;
                });
                const fallbackDispo = lignesDispo.length > 0
                  ? lignesDispo
                  : toArr(stockTampon?.lignes).filter((l) => Number(l.quantite_restante) > 0);
                const chosenId = formDetailTicket.stockId || (fallbackDispo[0]?.id ? String(fallbackDispo[0].id) : '');

                if (fallbackDispo.length === 0) {
                  return (
                    <div className="text-slate-500">
                      Aucun article disponible dans le stock.
                    </div>
                  );
                }

                return (
                  <div className="grid grid-cols-12 gap-2 pt-1">
                    <select
                      value={chosenId}
                      onChange={(e) => setFormDetailTicket({ ...formDetailTicket, stockId: e.target.value })}
                      className="col-span-7 border border-slate-200 bg-white rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-800"
                    >
                      {fallbackDispo.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.article_nom} — {s.quantite_restante} {s.unite} dispo
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      value={formDetailTicket.matQte}
                      onChange={(e) => setFormDetailTicket({ ...formDetailTicket, matQte: Number(e.target.value) })}
                      className="col-span-2 border border-slate-200 bg-white rounded-lg px-2 py-2 text-xs text-center font-bold"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!chosenId) return;
                        try {
                          const res = await api.post(`/ftth/tickets/${modalDetailTicket.id}/consommer-stock`, {
                            stock_id: Number(chosenId),
                            quantite: formDetailTicket.matQte || 1,
                          });
                          if (res?.ticket) setModalDetailTicket(res.ticket);
                          setFormDetailTicket((prev) => ({ ...prev, matQte: 1 }));
                          setMessage('Matériel déduit du stock.');
                          chargerTout(undefined, true);
                        } catch (err) {
                          setErreur(err.message);
                        }
                      }}
                      className="col-span-3 rounded-lg bg-[#142D4E] hover:bg-[#1e3f6e] text-white font-bold text-xs cursor-pointer"
                    >
                      Utiliser
                    </button>
                  </div>
                );
              })()}
            </div>

            {/* Bloc Brin de Soudure (masqué pour les interventions sur poteau) */}
            {modalDetailTicket.element_type !== 'poteau' && (
            <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold text-[#142D4E]">Consigne &amp; Suivi du Brin de Soudure</span>
                {modalDetailTicket.fibre_assignee ? (
                  <span className="px-2 py-0.5 rounded bg-[#142D4E] text-white font-bold">
                    Assigné GFO : Tube {modalDetailTicket.tube_assigne || Math.ceil(modalDetailTicket.fibre_assignee / 12)} · Brin F{modalDetailTicket.fibre_assignee}
                  </span>
                ) : (
                  <span className="text-slate-500">Aucun brin pré-assigné</span>
                )}
              </div>

              {peutGererGfo && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10.5px] font-semibold text-slate-600">Tube assigné (GFO)</label>
                    <input type="number" min="1" max="24" value={formDetailTicket.tube_assigne} onChange={(e) => setFormDetailTicket({ ...formDetailTicket, tube_assigne: e.target.value })} className="w-full border bg-white rounded px-2 py-1 mt-0.5" />
                  </div>
                  <div>
                    <label className="text-[10.5px] font-semibold text-slate-600">Brin assigné (GFO)</label>
                    <input type="number" min="1" max="288" value={formDetailTicket.fibre_assignee} onChange={(e) => setFormDetailTicket({ ...formDetailTicket, fibre_assignee: e.target.value })} className="w-full border bg-white rounded px-2 py-1 mt-0.5" />
                  </div>
                </div>
              )}

              <div className="pt-1.5 border-t border-sky-200/80 space-y-1.5">
                <div className="font-bold text-slate-700">Brin réellement soudé sur le terrain :</div>
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" min="1" max="24" placeholder="Tube" value={formDetailTicket.tube_reel} onChange={(e) => setFormDetailTicket({ ...formDetailTicket, tube_reel: e.target.value })} className="border bg-white rounded px-2 py-1" />
                  <input type="number" min="1" max="288" placeholder="Brin" value={formDetailTicket.fibre_reelle} onChange={(e) => setFormDetailTicket({ ...formDetailTicket, fibre_reelle: e.target.value })} className="border bg-white rounded px-2 py-1" />
                </div>
                <input
                  type="text"
                  placeholder="Motif du changement terrain..."
                  value={formDetailTicket.motif_changement_brin}
                  onChange={(e) => setFormDetailTicket({ ...formDetailTicket, motif_changement_brin: e.target.value })}
                  className="w-full border bg-white rounded px-2.5 py-1"
                />
                {peutGererGfo && modalDetailTicket.fibre_reelle && !modalDetailTicket.brin_valide_gfo && (
                  <button
                    type="button"
                    onClick={async () => {
                      await majTicket(modalDetailTicket.id, { brin_valide_gfo: true });
                      setModalDetailTicket((prev) => (prev ? { ...prev, brin_valide_gfo: true } : prev));
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                  >
                    Valider le nouveau brin terrain
                  </button>
                )}
              </div>
            </div>
            )}

            {/* Diagnostic & Compte-rendu travaux */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Diagnostic</label>
                <textarea
                  rows="2"
                  placeholder="Constat..."
                  value={formDetailTicket.diagnostic}
                  onChange={(e) => setFormDetailTicket({ ...formDetailTicket, diagnostic: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Travaux effectués</label>
                <textarea
                  rows="2"
                  placeholder="Action réalisée..."
                  value={formDetailTicket.travaux_effectues}
                  onChange={(e) => setFormDetailTicket({ ...formDetailTicket, travaux_effectues: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button type="button" onClick={() => setModalDetailTicket(null)} className="px-4 py-2 rounded-lg border text-xs font-bold cursor-pointer">Fermer</button>
              <button
                type="button"
                onClick={async () => {
                  await majTicket(modalDetailTicket.id, {
                    diagnostic: formDetailTicket.diagnostic,
                    travaux_effectues: formDetailTicket.travaux_effectues,
                    requisition_statut: formDetailTicket.requisition_statut,
                    tube_assigne: formDetailTicket.tube_assigne ? Number(formDetailTicket.tube_assigne) : undefined,
                    fibre_assignee: formDetailTicket.fibre_assignee ? Number(formDetailTicket.fibre_assignee) : undefined,
                    tube_reel: formDetailTicket.tube_reel ? Number(formDetailTicket.tube_reel) : undefined,
                    fibre_reelle: formDetailTicket.fibre_reelle ? Number(formDetailTicket.fibre_reelle) : undefined,
                    motif_changement_brin: formDetailTicket.motif_changement_brin || undefined,
                  });
                  setModalDetailTicket(null);
                }}
                className="px-4 py-2 rounded-lg bg-[#142D4E] hover:bg-[#1e3a5f] text-white text-xs font-bold cursor-pointer"
              >
                Enregistrer la fiche d&apos;intervention
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL AJOUT ÉLÉMENT TERRAIN (SANS QGIS) */}
      {modalElement && (
        <div className="fixed inset-0 bg-black/50 z-[1200] flex items-center justify-center p-4">
          <form onSubmit={creerElementTerrain} className="bg-white rounded-xl max-w-lg w-full p-5 space-y-3">
            <h3 className="text-lg font-bold text-[#142D4E]">Ajouter un élément réseau directement</h3>
            <div className="grid grid-cols-2 gap-3">
              <select value={formElement.categorie} onChange={(e) => setFormElement({ ...formElement, categorie: e.target.value })} className="border rounded-lg px-3 py-2 text-sm">
                <option value="equipement">Équipement (SPC / PBO / Poteau)</option>
                <option value="cable">Câble optique</option>
              </select>
              {formElement.categorie === 'equipement' ? (
                <select value={formElement.type} onChange={(e) => setFormElement({ ...formElement, type: e.target.value })} className="border rounded-lg px-3 py-2 text-sm">
                  <option value="pbo">PBO</option>
                  <option value="pbi">PBI</option>
                  <option value="spc">SPC (Boîte raccordement)</option>
                  <option value="poteau">Poteau</option>
                  <option value="point_difficulte">Point de difficulté</option>
                </select>
              ) : (
                <select value={formElement.fonction} onChange={(e) => setFormElement({ ...formElement, fonction: e.target.value })} className="border rounded-lg px-3 py-2 text-sm">
                  <option value="TRUNK">TRUNK</option>
                  <option value="DISTRIBUTION">DISTRIBUTION</option>
                  <option value="TRANSPORT">TRANSPORT</option>
                </select>
              )}
              <input required placeholder="Code (ex. CKYMTT01-250)" value={formElement.code} onChange={(e) => setFormElement({ ...formElement, code: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
              <input placeholder="SRO (ex. CKYMTT01)" value={formElement.sro_code} onChange={(e) => setFormElement({ ...formElement, sro_code: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
              <input type="number" placeholder="Capacité FO" value={formElement.capacite} onChange={(e) => setFormElement({ ...formElement, capacite: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
              {formElement.categorie === 'equipement' ? (
                <>
                  <input placeholder="Poteau ID" value={formElement.pole_id} onChange={(e) => setFormElement({ ...formElement, pole_id: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
                  <input placeholder="Latitude GPS" value={formElement.latitude} onChange={(e) => setFormElement({ ...formElement, latitude: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
                  <input placeholder="Longitude GPS" value={formElement.longitude} onChange={(e) => setFormElement({ ...formElement, longitude: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
                </>
              ) : (
                <>
                  <input type="number" placeholder="Longueur (m)" value={formElement.longueur_m} onChange={(e) => setFormElement({ ...formElement, longueur_m: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
                  <input placeholder="Marqueur début" value={formElement.marqueur_debut} onChange={(e) => setFormElement({ ...formElement, marqueur_debut: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
                  <input placeholder="Marqueur fin" value={formElement.marqueur_fin} onChange={(e) => setFormElement({ ...formElement, marqueur_fin: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
                </>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalElement(false)} className="px-4 py-2 rounded-lg border text-sm">Annuler</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#142D4E] text-white text-sm font-semibold">Enregistrer</button>
            </div>
          </form>
        </div>
      )}

      {/* VISIONNEUSE PHOTO PLEIN ÉCRAN (LIGHTBOX) */}
      {lightboxPhoto && (
        <div
          onClick={() => setLightboxPhoto(null)}
          className="fixed inset-0 bg-black/90 z-[1400] flex flex-col items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-4xl w-full flex flex-col items-center gap-3"
          >
            <div className="w-full flex items-center justify-between text-white">
              <span className="text-sm font-bold">{lightboxPhoto.label}</span>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                className="px-3 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold cursor-pointer"
              >
                Fermer ✕
              </button>
            </div>
            <img
              src={lightboxPhoto.url}
              alt={lightboxPhoto.label}
              className="max-h-[78vh] w-auto max-w-full rounded-xl object-contain shadow-2xl bg-black"
            />
            {Array.isArray(lightboxPhoto.all) && lightboxPhoto.all.length > 1 && (
              <div className="flex flex-wrap justify-center gap-2">
                {lightboxPhoto.all.map((u, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setLightboxPhoto((prev) => ({ ...prev, url: u }))}
                    className={`w-14 h-14 rounded-lg overflow-hidden border-2 cursor-pointer ${
                      lightboxPhoto.url === u ? 'border-sky-400' : 'border-white/25 opacity-70 hover:opacity-100'
                    }`}
                  >
                    <img src={u} alt="" className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
