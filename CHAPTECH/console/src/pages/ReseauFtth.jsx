import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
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

export default function ReseauFtth() {
  const { compte } = useAuth();
  const role = compte?.role || '';
  const peutGererGfo = ['super_admin', 'admin', 'gfo', 'logistique'].includes(role);
  const estPrestataire = role === 'prestataire';

  const [onglet, setOnglet] = useState(estPrestataire ? 'tickets' : 'carte');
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
  const [charge, setCharge] = useState(true);
  const [message, setMessage] = useState(null);
  const [erreur, setErreur] = useState(null);

  // Sélection interactive directe sur la carte (SPC, PBO, Câble, Poteau, Joint)
  const [selectionCarte, setSelectionCarte] = useState(null);
  const [planCarte, setPlanCarte] = useState(null);
  const [chargementPlanCarte, setChargementPlanCarte] = useState(false);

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
    sro_code: '', element_type: 'cable', element_code: '', priorite: 'haute',
    cause: 'cable_coupe', titre: '', description: '', latitude: '', longitude: '',
    prestataire_compte_id: '', mode_materiel: 'stock_tampon',
  });

  const [modalJoint, setModalJoint] = useState(null);
  const [modalDetailTicket, setModalDetailTicket] = useState(null);
  const [formDetailTicket, setFormDetailTicket] = useState({
    diagnostic: '', travaux_effectues: '', requisition_statut: 'aucune', matCode: '', matQte: 1,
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

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const layerGroupRef = useRef(null);
  const lastFitKeyRef = useRef('');

  async function selectionnerSurCarte(sel) {
    setSelectionCarte(sel);
    setTimeout(() => {
      try { mapRef.current?.invalidateSize(); } catch {}
    }, 80);
    if (!sel) {
      setPlanCarte(null);
      return;
    }
    if (sel.kind === 'spc' || sel.kind === 'pbo' || sel.kind === 'joint') {
      const code = sel.data?.code || sel.data?.code_joint;
      if (!code) return;
      setChargementPlanCarte(true);
      try {
        const res = await api.get(`/ftth/plan-boite/${encodeURIComponent(code)}`);
        setPlanCarte(res);
      } catch {
        setPlanCarte({ code, equipement: sel.data, routing: [] });
      } finally {
        setChargementPlanCarte(false);
      }
    } else {
      setPlanCarte(null);
    }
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
      if (depuisCarte) {
        const res = await api.get(`/ftth/plan-boite/${encodeURIComponent(eq.code)}`);
        setPlanCarte(res);
      } else {
        ouvrirPlanBoite(eq.code);
      }
      chargerCarte();
    } catch (err) {
      setErreur(err.message);
    }
  }

  function ouvrirModalTicketDepuisElement(kindElem, item) {
    const typeClean = kindElem === 'pbi' ? 'pbo' : (kindElem === 'joint' ? 'spc' : kindElem);
    const codeElem = item?.code || item?.code_cable || item?.code_joint || '';
    setFormTicket((prev) => ({
      ...prev,
      element_type: ['cable', 'spc', 'pbo', 'poteau'].includes(typeClean) ? typeClean : 'autre',
      element_code: codeElem,
      sro_code: item?.sro_code || sroFiltre || '',
      latitude: item?.latitude ? String(item.latitude) : '',
      longitude: item?.longitude ? String(item.longitude) : '',
      titre: `Intervention ${typeClean.toUpperCase()} ${codeElem}`,
    }));
    setModalTicket(true);
  }

  async function chargerTout(villeOverride) {
    const v = villeOverride !== undefined ? villeOverride : villeFiltre;
    setCharge(true);
    setErreur(null);
    try {
      const qv = v ? `?ville_zone=${encodeURIComponent(v)}` : '';
      const [d, t, st] = await Promise.all([
        api.get(`/ftth/dashboard${qv}`),
        api.get('/ftth/tickets'),
        api.get('/ftth/stock-tampon'),
      ]);
      setDash(d);
      if (d?.parametres) {
        setFormParams({
          seuil_alerte_joints: d.parametres.seuil_alerte_joints ?? 3,
          seuil_alerte_pannes: d.parametres.seuil_alerte_pannes ?? 5,
          garantie_jours_defaut: d.parametres.garantie_jours_defaut ?? 60,
          mode_materiel_defaut: d.parametres.mode_materiel_defaut ?? 'stock_tampon',
        });
      }
      setTickets(Array.isArray(t) ? t : []);
      setStockTampon(st || { periode_mois: new Date().toISOString().slice(0, 7), lignes: [] });
    } catch (e) {
      setErreur(e.message || 'Impossible de charger le module Réseau FTTH.');
    } finally {
      setCharge(false);
    }
  }

  async function chargerCarte() {
    try {
      const params = new URLSearchParams();
      if (villeFiltre) params.set('ville_zone', villeFiltre);
      if (sroFiltre) params.set('sro', sroFiltre);
      if (recherche) params.set('q', recherche);
      if (avecPoteaux) params.set('avec_poteaux', '1');
      if (avecZi) params.set('avec_zi', '1');
      const res = await api.get(`/ftth/carte?${params.toString()}`);
      setCarteData(res || { cables: [], equipements: [], poteaux: [], zis: [], joints: [], tickets_actifs: [] });
    } catch (e) {
      setErreur(e.message);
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

  // Initialisation et mise à jour de la carte Leaflet
  useEffect(() => {
    if (onglet !== 'carte' || !mapContainerRef.current || !window.L) return;
    const L = window.L;

    if (!mapRef.current) {
      mapRef.current = L.map(mapContainerRef.current).setView([9.58, -13.62], 13);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 20,
        attribution: '&copy; OpenStreetMap',
      }).addTo(mapRef.current);
      layerGroupRef.current = L.layerGroup().addTo(mapRef.current);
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

    // 2. Câbles (clic direct -> ouvre le schéma de coupe et détails du câble)
    (carteData.cables || []).forEach((c) => {
      try {
        const pts = c.geometrie_json ? JSON.parse(c.geometrie_json) : null;
        if (Array.isArray(pts) && pts.length > 1) {
          const isTrunk = (c.fonction || '').toUpperCase() === 'TRUNK';
          const isSelected = selectionCarte?.kind === 'cable' && selectionCarte?.data?.code_cable === c.code_cable;
          const color = isSelected
            ? '#FACC15'
            : (c.nb_joints >= (formParams.seuil_alerte_joints || 3) ? '#DC2626' : (isTrunk ? '#0284C7' : '#10B981'));
          const line = L.polyline(pts, {
            color,
            weight: isSelected ? 6 : (isTrunk ? 4 : 2.5),
            opacity: 0.95,
          }).addTo(group);
          line.bindTooltip(`${c.code_cable} (${c.capacite}FO)`, { sticky: true });
          line.on('click', () => selectionnerSurCarte({ kind: 'cable', data: c }));
          pts.forEach((p) => { if (Array.isArray(p) && p.length === 2) bounds.push(p); });
        }
      } catch {}
    });

    // 3. Poteaux (dessinés sous les boîtiers pour garder SPC/PBO prioritaires, clic direct -> élévation technique du poteau)
    (carteData.poteaux || []).forEach((pt) => {
      if (!pt.latitude || !pt.longitude) return;
      const isSelected = selectionCarte?.kind === 'poteau' && selectionCarte?.data?.code === pt.code;
      const m = L.circleMarker([Number(pt.latitude), Number(pt.longitude)], {
        radius: isSelected ? 8 : 5,
        color: isSelected ? '#FACC15' : '#1E293B',
        weight: isSelected ? 3 : 1.3,
        fillColor: isSelected ? '#F59E0B' : '#64748B',
        fillOpacity: 0.92,
      }).addTo(group);
      m.bindTooltip(`Poteau ${pt.code}`);
      m.on('click', () => selectionnerSurCarte({ kind: 'poteau', data: pt }));
    });

    // 4. Equipements (SPC, PBO, PBI, Points difficulté -> clic direct ouvre le boîtier interactif)
    const impactSet = new Set([
      ...(simulationCoupure?.spc_impactes || []),
      ...(simulationCoupure?.pbo_impactes || []),
    ]);
    (carteData.equipements || []).forEach((eq) => {
      if (!eq.latitude || !eq.longitude) return;
      const latlng = [Number(eq.latitude), Number(eq.longitude)];
      bounds.push(latlng);
      const estImpacte = impactSet.has(eq.code);
      const isSelected = selectionCarte?.data?.code === eq.code;
      let color = '#10B981';
      let radius = 6.5;
      if (estImpacte) {
        color = '#EF4444';
        radius = 10;
      } else if (eq.type === 'spc') {
        color = '#4F46E5';
        radius = 8.5;
      } else if (eq.type === 'pbo' || eq.type === 'pbi') {
        const sature = eq.ports_total > 0 && eq.ports_utilises >= eq.ports_total;
        color = sature ? '#DC2626' : '#0EA5E9';
        radius = 6.5;
      } else if (eq.type === 'point_difficulte') {
        color = '#F59E0B';
        radius = 7;
      }

      const marker = L.circleMarker(latlng, {
        radius: isSelected ? radius + 3 : radius,
        color: isSelected ? '#FACC15' : '#FFFFFF',
        weight: isSelected ? 3 : 2,
        fillColor: color,
        fillOpacity: 0.95,
      }).addTo(group);

      marker.bindTooltip(`${(eq.type || 'EQ').toUpperCase()} : ${eq.code}`);
      marker.on('click', () => {
        const kind = eq.type === 'spc' ? 'spc' : (eq.type === 'pbo' || eq.type === 'pbi' ? 'pbo' : 'spc');
        selectionnerSurCarte({ kind, data: eq });
      });
    });

    // 5. Joints de réparation (clic direct -> ouvre le joint)
    (carteData.joints || []).forEach((j) => {
      if (!j.latitude || !j.longitude) return;
      bounds.push([Number(j.latitude), Number(j.longitude)]);
      const m = L.circleMarker([Number(j.latitude), Number(j.longitude)], {
        radius: 8.5, color: '#FFFFFF', weight: 2, fillColor: '#F97316', fillOpacity: 1,
      }).addTo(group);
      m.bindTooltip(`Joint ${j.code_joint}`);
      m.on('click', () => selectionnerSurCarte({ kind: 'joint', data: j }));
    });

    const fitKey = `${villeFiltre}|${sroFiltre}|${(carteData.cables || []).length}|${(carteData.equipements || []).length}`;
    if (bounds.length > 0 && lastFitKeyRef.current !== fitKey) {
      lastFitKeyRef.current = fitKey;
      mapRef.current.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 });
    }
  }, [onglet, carteData, simulationCoupure, selectionCarte]);

  // Nettoyer l'instance Leaflet quand on quitte l'onglet carte
  useEffect(() => {
    if (onglet !== 'carte' && mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    }
  }, [onglet]);

  async function creerTicket(e) {
    e.preventDefault();
    setErreur(null);
    try {
      await api.post('/ftth/tickets', {
        ...formTicket,
        latitude: formTicket.latitude ? Number(formTicket.latitude) : null,
        longitude: formTicket.longitude ? Number(formTicket.longitude) : null,
        prestataire_compte_id: formTicket.prestataire_compte_id ? Number(formTicket.prestataire_compte_id) : null,
      });
      setModalTicket(false);
      setMessage('Ticket de maintenance créé avec succès.');
      chargerTout();
      chargerCarte();
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function majTicket(ticketId, payload) {
    setErreur(null);
    try {
      await api.patch(`/ftth/tickets/${ticketId}`, payload);
      setMessage('Ticket mis à jour.');
      chargerTout();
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
      chargerTout();
      chargerCarte();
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
      chargerTout();
      chargerCarte();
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
      chargerTout();
      chargerCarte();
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

  return (
    <div className="space-y-5">
      {/* En-tête */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#142D4E]">Réseau FTTH & Maintenance</h1>
          <p className="text-sm text-slate-500">SIG optique, plans de boîte EIA/TIA-598, tickets GFO / Prestataires, joints et alertes prédictives.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setModalElement(true)}
            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50"
          >
            + Ajouter élément terrain
          </button>
          <button
            onClick={() => setModalTicket(true)}
            className="px-4 py-2 rounded-lg bg-[#0284C7] text-white text-sm font-semibold hover:bg-[#0369A1]"
          >
            + Nouveau ticket panne
          </button>
        </div>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex justify-between items-center">
          <span>{message}</span>
          <button onClick={() => setMessage(null)} className="text-emerald-600 font-bold ml-4">x</button>
        </div>
      )}
      {erreur && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm flex justify-between items-center">
          <span>{erreur}</span>
          <button onClick={() => setErreur(null)} className="text-rose-600 font-bold ml-4">x</button>
        </div>
      )}

      {/* Barre Multi-Villes (Matoto, Sonfonia, + Nouvelle Ville) */}
      <div className="bg-white p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-slate-500 mr-1">Ville / Zone :</span>
          <button
            type="button"
            onClick={() => { setVilleFiltre(''); setSroFiltre(''); setSimulationCoupure(null); }}
            className={`px-3 py-1 rounded-full text-xs font-bold border ${villeFiltre === '' ? 'bg-[#142D4E] text-white border-[#142D4E]' : 'bg-slate-50 text-slate-600 border-slate-200'}`}
          >
            Toutes les villes
          </button>
          {(dash?.villes_zones || []).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => { setVilleFiltre(v); setVilleImport(v); setSroFiltre(''); setSimulationCoupure(null); }}
              className={`px-3 py-1 rounded-full text-xs font-bold border ${villeFiltre === v ? 'bg-[#0284C7] text-white border-[#0284C7]' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}`}
            >
              {v}
            </button>
          ))}
        </div>
        {peutGererGfo && (
          <form onSubmit={creerNouvelleVille} className="flex items-center gap-1.5">
            <input
              type="text"
              placeholder="Nouvelle ville (ex. Coyah)..."
              value={nouvelleVilleNom}
              onChange={(e) => setNouvelleVilleNom(e.target.value)}
              className="border border-slate-300 rounded-lg px-2.5 py-1 text-xs w-44"
            />
            <button type="submit" className="px-2.5 py-1 rounded-lg bg-[#142D4E] text-white text-xs font-bold">
              + Créer ville
            </button>
          </form>
        )}
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">Câbles</div>
          <div className="text-2xl font-bold text-[#142D4E]">{stats.cables ?? 0}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">Boîtes SPC</div>
          <div className="text-2xl font-bold text-indigo-700">{stats.spc ?? 0}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">PBO / PBI</div>
          <div className="text-2xl font-bold text-sky-700">{stats.pbo ?? 0}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">Joints posés</div>
          <div className="text-2xl font-bold text-orange-600">{stats.joints ?? 0}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">Tickets ouverts</div>
          <div className="text-2xl font-bold text-rose-600">{stats.tickets_ouverts ?? 0}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">Alertes réseau</div>
          <div className="text-2xl font-bold text-amber-600">{totalAlertes}</div>
        </div>
      </div>

      {/* Onglets */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'carte', label: 'Carte SIG & Réseau' },
          { id: 'plan', label: 'Schéma Boîtier & Soudures' },
          { id: 'tickets', label: `Tickets Maintenance (${tickets.length})` },
          { id: 'stock', label: 'Stock Tampon' },
          { id: 'direction', label: 'Direction & SLA' },
          { id: 'alertes', label: `Alertes & Import (${totalAlertes})` },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setOnglet(tab.id)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
              onglet === tab.id ? 'bg-[#142D4E] text-white' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ONGLET 1 : CARTE SIG */}
      {onglet === 'carte' && (
        <div className="space-y-3">
          <div className="bg-white p-3 rounded-xl border border-slate-200 flex flex-wrap items-center gap-3">
            <select
              value={sroFiltre}
              onChange={(e) => setSroFiltre(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
            >
              <option value="">Tous les SRO</option>
              {(dash?.sros || []).map((s) => <option key={s} value={s}>{s}</option>)}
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
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
              <input type="checkbox" checked={avecPoteaux} onChange={(e) => setAvecPoteaux(e.target.checked)} />
              Poteaux
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
              <input type="checkbox" checked={avecZi} onChange={(e) => setAvecZi(e.target.checked)} />
              Zones ZI
            </label>
          </div>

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
                    Brins de secours libres repérés : {simulationCoupure.fibres_secours.slice(0, 3).join(' | ')}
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

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className={`${selectionCarte ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white rounded-xl border border-slate-200 overflow-hidden`}>
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>Cliquez sur un <b>câble</b>, un <b>boîtier SPC/PBO</b>, un <b>joint</b> ou un <b>poteau</b> sur la carte pour inspecter son schéma interactif.</span>
                {selectionCarte && (
                  <button
                    type="button"
                    onClick={() => selectionnerSurCarte(null)}
                    className="text-[#0284C7] font-bold hover:underline shrink-0 ml-2"
                  >
                    Plein écran carte
                  </button>
                )}
              </div>
              <div ref={mapContainerRef} style={{ height: '540px', width: '100%' }} />
            </div>

            {selectionCarte && (
              <div className="lg:col-span-5">
                <InspecteurElementReseau
                  selection={selectionCarte}
                  planData={planCarte}
                  chargementPlan={chargementPlanCarte}
                  equipementsCarte={[...(carteData.equipements || []), ...(carteData.poteaux || [])]}
                  jointsCarte={carteData.joints || []}
                  onFermer={() => selectionnerSurCarte(null)}
                  onSelectElement={(nextSel) => selectionnerSurCarte(nextSel)}
                  onUtiliserBrin={(codeObj, sroObj, brin) => affecterBrinJoint(codeObj, sroObj, brin, true)}
                  onMajPortsPbo={(eq, nb) => majPortsPboDirect(eq, nb, true)}
                  onSimulerCoupure={(codeCable) => simulerCoupureCable(codeCable)}
                  onCreerTicket={(k, item) => ouvrirModalTicketDepuisElement(k, item)}
                  onOuvrirPlanComplet={(codeObj) => ouvrirPlanBoite(codeObj)}
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-slate-600 bg-white p-3 rounded-xl border border-slate-200">
            <span className="flex items-center gap-1.5"><span className="w-3 h-1 bg-[#0284C7] inline-block" /> Câble TRUNK</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-1 bg-[#10B981] inline-block" /> Câble Distribution</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-1 bg-[#DC2626] inline-block" /> Câble Multi-Joints</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#4F46E5] inline-block" /> SPC</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#0EA5E9] inline-block" /> PBO libre</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] inline-block" /> PBO saturé</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#F97316] inline-block" /> Joint posé</span>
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
                  kind: planBoite?.equipement?.type === 'pbo' || planBoite?.equipement?.type === 'pbi' ? 'pbo' : 'spc',
                  data: planBoite?.equipement || { code: planBoite.code, capacite: 144 },
                }}
                planData={planBoite}
                chargementPlan={false}
                equipementsCarte={[...(carteData.equipements || []), ...(carteData.poteaux || [])]}
                jointsCarte={carteData.joints || []}
                onUtiliserBrin={(codeObj, sroObj, brin) => affecterBrinJoint(codeObj, sroObj, brin, false)}
                onMajPortsPbo={(eq, nb) => majPortsPboDirect(eq, nb, false)}
                onCreerTicket={(k, item) => ouvrirModalTicketDepuisElement(k, item)}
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

      {/* ONGLET 3 : TICKETS MAINTENANCE & JOINTS */}
      {onglet === 'tickets' && (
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
              {tickets.map((t) => (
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
                    <div className="text-xs text-slate-500">{t.element_type.toUpperCase()} | SRO : {t.sro_code || '-'}</div>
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
                        {(dash?.techniciens || []).map((tc) => (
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
                        setModalDetailTicket(t);
                        setFormDetailTicket({
                          diagnostic: t.diagnostic || '',
                          travaux_effectues: t.travaux_effectues || '',
                          requisition_statut: t.requisition_statut || 'aucune',
                          matCode: '',
                          matQte: 1,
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
              {tickets.length === 0 && (
                <tr><td colSpan="6" className="p-8 text-center text-slate-400">Aucun ticket de maintenance réseau pour le moment.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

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
                {(dash?.prestataires || []).map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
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
                {(stockTampon.lignes || []).map((l) => (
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
            <div>
              <h3 className="font-bold text-[#142D4E]">Tableau de bord Direction GFO {villeFiltre ? `(${villeFiltre})` : '(Global)'}</h3>
              <p className="text-xs text-slate-500">Avancement déploiement, métrage câble et performance SLA des prestataires.</p>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 rounded-lg bg-[#142D4E] text-white text-xs font-bold"
            >
              Imprimer Rapport Direction (PDF)
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
              <h4 className="font-bold text-sm text-[#142D4E]">Avancement des câbles par statut</h4>
              {(dash?.direction?.avancement_cables || []).map((row) => {
                const totalC = Math.max(1, Number(stats.cables) || 1);
                const pct = Math.round((Number(row.total) / totalC) * 100);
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
                    {(dash?.direction?.performance_prestataires || []).map((p) => {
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
                  {alertes.multi_joints.map((c) => (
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
                  {(alertes.pannes_cables || []).map((c) => (
                    <li key={`c-${c.id}`} className="p-2 rounded bg-rose-50 flex justify-between">
                      <span>Câble <b>{c.code_cable}</b></span>
                      <span className="font-bold text-rose-700">{c.nb_pannes} pannes : traiter cause racine</span>
                    </li>
                  ))}
                  {(alertes.pannes_equipements || []).map((eq) => (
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
                  {alertes.pbo_satures.map((p) => (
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

      {/* MODAL NOUVEAU TICKET */}
      {modalTicket && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={creerTicket} className="bg-white rounded-xl max-w-lg w-full p-5 space-y-3">
            <h3 className="text-lg font-bold text-[#142D4E]">Nouveau Ticket de Maintenance Réseau</h3>
            <div className="grid grid-cols-2 gap-3">
              <select value={formTicket.element_type} onChange={(e) => setFormTicket({ ...formTicket, element_type: e.target.value })} className="border rounded-lg px-3 py-2 text-sm">
                <option value="cable">Câble</option>
                <option value="spc">Boîte SPC</option>
                <option value="pbo">Boîte PBO</option>
                <option value="poteau">Poteau</option>
                <option value="autre">Autre</option>
              </select>
              <input placeholder="Code élément (ex. CKYMTT01-144FO-02)" value={formTicket.element_code} onChange={(e) => setFormTicket({ ...formTicket, element_code: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
              <select value={formTicket.cause} onChange={(e) => setFormTicket({ ...formTicket, cause: e.target.value })} className="border rounded-lg px-3 py-2 text-sm">
                {CAUSES.map((c) => <option key={c.val} value={c.val}>{c.label}</option>)}
              </select>
              <select value={formTicket.priorite} onChange={(e) => setFormTicket({ ...formTicket, priorite: e.target.value })} className="border rounded-lg px-3 py-2 text-sm">
                <option value="critique">Critique (Coupure TRUNK)</option>
                <option value="haute">Haute (Distribution)</option>
                <option value="normale">Normale (PBO / Maintenance)</option>
              </select>
            </div>
            <input required placeholder="Titre de l'intervention" value={formTicket.titre} onChange={(e) => setFormTicket({ ...formTicket, titre: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
            <textarea rows="2" placeholder="Description / détails terrain" value={formTicket.description} onChange={(e) => setFormTicket({ ...formTicket, description: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
            <div className="grid grid-cols-2 gap-3">
              <select value={formTicket.prestataire_compte_id} onChange={(e) => setFormTicket({ ...formTicket, prestataire_compte_id: e.target.value })} className="border rounded-lg px-3 py-2 text-sm">
                <option value="">Assigner un prestataire...</option>
                {(dash?.prestataires || []).map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
              </select>
              <input placeholder="SRO (ex. CKYMTT01)" value={formTicket.sro_code} onChange={(e) => setFormTicket({ ...formTicket, sro_code: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalTicket(false)} className="px-4 py-2 rounded-lg border text-sm">Annuler</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#0284C7] text-white text-sm font-semibold">Créer le ticket</button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL AJOUT JOINT */}
      {modalJoint && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={enregistrerJoint} className="bg-white rounded-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-lg font-bold text-[#142D4E]">Déclarer un Joint de réparation ({modalJoint.reference})</h3>
            <input required placeholder="ID Câble (ex. CKYMTT01-144FO-02)" value={formJoint.code_cable} onChange={(e) => setFormJoint({ ...formJoint, code_cable: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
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

      {/* MODAL DÉTAILS TICKET (DIAGNOSTIC, PHOTOS, MATÉRIEL & RÉQUISITION) */}
      {modalDetailTicket && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-xl w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center">
              <h3 className="text-lg font-bold text-[#142D4E]">Fiche Ticket {modalDetailTicket.reference}</h3>
              <button onClick={() => setModalDetailTicket(null)} className="text-slate-400 font-bold">x</button>
            </div>
            <div className="text-xs text-slate-600">
              Élément : <b>{modalDetailTicket.element_code || modalDetailTicket.titre}</b> | Mode matériel : <b>{modalDetailTicket.mode_materiel}</b> | Réquisition : <b>{modalDetailTicket.requisition_statut}</b>
            </div>
            <textarea
              rows="2"
              placeholder="Diagnostic terrain..."
              value={formDetailTicket.diagnostic}
              onChange={(e) => setFormDetailTicket({ ...formDetailTicket, diagnostic: e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-sm"
            />
            <textarea
              rows="2"
              placeholder="Travaux effectués..."
              value={formDetailTicket.travaux_effectues}
              onChange={(e) => setFormDetailTicket({ ...formDetailTicket, travaux_effectues: e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                placeholder="Code article consommé (ex. JOINT-144)"
                value={formDetailTicket.matCode}
                onChange={(e) => setFormDetailTicket({ ...formDetailTicket, matCode: e.target.value })}
                className="col-span-2 border rounded-lg px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                min="0.1"
                step="0.1"
                placeholder="Qté"
                value={formDetailTicket.matQte}
                onChange={(e) => setFormDetailTicket({ ...formDetailTicket, matQte: Number(e.target.value) })}
                className="border rounded-lg px-3 py-1.5 text-xs"
              />
            </div>
            {peutGererGfo && (
              <div className="flex items-center gap-2 text-xs">
                <span>Statut réquisition logistique :</span>
                <select
                  value={formDetailTicket.requisition_statut}
                  onChange={(e) => setFormDetailTicket({ ...formDetailTicket, requisition_statut: e.target.value })}
                  className="border rounded px-2 py-1"
                >
                  <option value="aucune">Aucune</option>
                  <option value="demandee">Demandée</option>
                  <option value="validee">Validée</option>
                  <option value="livree">Livrée</option>
                  <option value="refusee">Refusée</option>
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-lg border">
              {['avant', 'apres', 'plan_soudure', 'jarretierage_sro'].map((ptype) => (
                <label key={ptype} className="block">
                  <span className="font-semibold block mb-1">Photo {ptype.replace('_', ' ')}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const fd = new FormData();
                      fd.append('type', ptype);
                      fd.append('photo', f);
                      try {
                        const res = await api.post(`/ftth/tickets/${modalDetailTicket.id}/photo`, fd);
                        setModalDetailTicket(res.ticket);
                        setMessage(`Photo ${ptype} enregistrée.`);
                        chargerTout();
                      } catch (err) {
                        setErreur(err.message);
                      }
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalDetailTicket(null)} className="px-4 py-2 rounded-lg border text-sm">Fermer</button>
              <button
                type="button"
                onClick={async () => {
                  const mats = Array.isArray(modalDetailTicket.materiel_consomme_json) ? [...modalDetailTicket.materiel_consomme_json] : [];
                  if (formDetailTicket.matCode.trim()) {
                    mats.push({ code: formDetailTicket.matCode.trim(), quantite: formDetailTicket.matQte || 1 });
                  }
                  await majTicket(modalDetailTicket.id, {
                    diagnostic: formDetailTicket.diagnostic,
                    travaux_effectues: formDetailTicket.travaux_effectues,
                    requisition_statut: formDetailTicket.requisition_statut,
                    materiel_consomme_json: mats,
                  });
                  setModalDetailTicket(null);
                }}
                className="px-4 py-2 rounded-lg bg-[#142D4E] text-white text-sm font-semibold"
              >
                Enregistrer fiche
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL AJOUT ÉLÉMENT TERRAIN (SANS QGIS) */}
      {modalElement && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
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
    </div>
  );
}
