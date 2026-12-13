import { useState, useEffect, useMemo } from 'react';
import { api } from '../api.js';
import { Badge, Bouton } from './ui.jsx';

// Utilitaires de formatage sécurisés
function formatNom(val) {
  if (!val) return 'Client';
  if (typeof val === 'object') {
    return val.nom || val.name || val.client_nom || val.nom_client || 'Client';
  }
  return String(val);
}

function formatTel(val, alt) {
  const v = val || alt;
  if (!v) return '';
  if (typeof v === 'object') {
    return v.tel || v.telephone || v.mobile || '';
  }
  return String(v);
}

export function resolvePhotoUrl(p, dossierId) {
  if (!p) return '';
  let raw = '';
  if (typeof p === 'string') raw = p;
  else if (typeof p === 'object') raw = p.url || p.fichier || p.photo || p.src || p.nom || '';
  if (!raw || typeof raw !== 'string') return '';
  if (raw.startsWith('data:image') || raw.startsWith('blob:')) return raw;
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  if (raw.startsWith('/uploads/')) return `https://fibretrack.mantota.com/api${raw}`;
  if (raw.startsWith('uploads/')) return `https://fibretrack.mantota.com/api/${raw}`;
  if (raw.startsWith('/storage/')) return `https://chaptech.fibretrack.mantota.com${raw}`;
  if (dossierId) return `https://fibretrack.mantota.com/api/uploads/photos/${dossierId}/${raw}`;
  return `https://fibretrack.mantota.com/api/uploads/photos/${raw}`;
}

export function resolveVideoUrl(v, dossierId) {
  if (!v) return '';
  let raw = '';
  if (typeof v === 'string') raw = v;
  else if (typeof v === 'object') raw = v.url || v.fichier || v.src || v.video || '';
  if (!raw || typeof raw !== 'string') return '';
  if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('blob:')) return raw;
  if (raw.startsWith('/uploads/')) return `https://fibretrack.mantota.com/api${raw}`;
  if (raw.startsWith('uploads/')) return `https://fibretrack.mantota.com/api/${raw}`;
  if (raw.startsWith('/storage/')) return `https://chaptech.fibretrack.mantota.com${raw}`;
  if (dossierId) return `https://fibretrack.mantota.com/api/uploads/videos/${dossierId}/${raw}`;
  return `https://fibretrack.mantota.com/api/uploads/videos/${raw}`;
}

function parseJSON(val, fallback = null) {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

export default function FicheDossierModal({
  dossierId,
  initialDossier,
  onClose,
  onDossierUpdated,
  defaultTab = 'tous'
}) {
  const [dossier, setDossier] = useState(initialDossier || null);
  const [chargement, setChargement] = useState(!initialDossier?.photos);
  const [erreur, setErreur] = useState(null);
  const [ongletActif, setOngletActif] = useState(defaultTab); // 'tous' | 'infos' | 'technique' | 'poteaux' | 'materiel' | 'medias'

  // Modales secondaires
  const [photoEnGrand, setPhotoEnGrand] = useState(null);
  const [videoEnLecture, setVideoEnLecture] = useState(null);
  const [modeCorrection, setModeCorrection] = useState(false);
  const [motifCorrection, setMotifCorrection] = useState('');
  const [envoiCorrection, setEnvoiCorrection] = useState(false);
  const [succesCorrection, setSuccesCorrection] = useState(null);
  const [modalCelPros, setModalCelPros] = useState(false);
  const [ongletCelPros, setOngletCelPros] = useState('cloture'); // 'cloture' | 'conformite' | 'saisie'
  const [modalPVCloture, setModalPVCloture] = useState(false);
  const [copieSucces, setCopieSucces] = useState(false);
  const [modelesEntreprise, setModelesEntreprise] = useState([]);
  const [infosEntreprise, setInfosEntreprise] = useState(null);

  useEffect(() => {
    let monte = true;
    api.get('/fiches').then((res) => {
      if (!monte || !res) return;
      setModelesEntreprise(res.fiches || []);
      setInfosEntreprise(res.entreprise || null);
    }).catch(() => {});
    return () => { monte = false; };
  }, []);

  useEffect(() => {
    if (!dossierId) return;
    let actif = true;
    async function chargerDetails() {
      try {
        setChargement(true);
        const data = await api.get(`/interventions/${dossierId}`);
        if (actif && data) {
          setDossier(data);
        }
      } catch (err) {
        if (actif && !initialDossier) {
          setErreur(err?.message || "Impossible de charger les détails du dossier.");
        }
      } finally {
        if (actif) setChargement(false);
      }
    }
    chargerDetails();
    return () => { actif = false; };
  }, [dossierId, initialDossier]);

  if (!dossierId) return null;

  const d = dossier || initialDossier || {};

  // Extraction propre des champs
  const nomClient = formatNom(d.client_nom || d.nom_client || d.nom_dossier);
  const tel = formatTel(d.client_tel, d.telephone_ligne) || formatTel(d.mobile, '');
  const mobileAlt = d.mobile && d.mobile !== tel ? d.mobile : '';
  const adresse = d.adresse || d.adresse_zone || 'Non renseignée';
  const villeNom = d.ville?.nom || 'Zone Bénin';
  const chefNom = d.chef_nom || d.nom_technicien || d.equipe?.chef?.nom || '—';
  const equipeNom = d.equipe?.nom || d.nom_equipe || 'Non assignée';

  // Calcul du temps passé sur le terrain / sur place
  const dureeAffichee = useMemo(() => {
    if (d.duree_texte) return d.duree_texte;
    const startStr = d.sur_place_a || d.en_route_a || d.accepte_a;
    const endStr = d.cloture_a || d.date || d.updated_at;
    if (!startStr) return null;
    try {
      const parseMs = (s) => (s ? Date.parse(String(s).includes('T') ? s : String(s).replace(' ', 'T')) : 0);
      const t1 = parseMs(startStr);
      const t2 = parseMs(endStr) || Date.now();
      if (!t1 || t2 <= t1) return null;
      const mins = Math.round((t2 - t1) / 60000);
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return h > 0 ? `${h}h ${m > 0 ? `${m}m` : ''}` : `${mins} min`;
    } catch {
      return null;
    }
  }, [d.duree_texte, d.sur_place_a, d.en_route_a, d.accepte_a, d.cloture_a, d.date, d.updated_at]);

  // Points GPS et Poteaux
  const tousPointsGps = useMemo(() => {
    let raw = d.pointsGps || d.points_gps;
    if (typeof raw === 'string') raw = parseJSON(raw, []);
    return Array.isArray(raw) ? raw : [];
  }, [d.pointsGps, d.points_gps]);

  const poteauxReleves = useMemo(() => {
    const rawPoles = tousPointsGps.filter((p) => {
      if (!p) return false;
      const typeStr = String(p.type || p.label || '').toLowerCase();
      const roleStr = String(p.sous_type || p.role || '').toLowerCase();
      return typeStr.includes('poteau') || roleStr.includes('travers') || roleStr.includes('implant') || roleStr.includes('arm');
    });

    // Dédoublonnage strict des poteaux par numéro (P1, P2, P3...) et par position GPS
    const dedup = [];
    const seenNums = new Set();
    const seenGps = new Set();
    rawPoles.forEach((p, idx) => {
      const num = p.numero !== undefined && p.numero !== null && p.numero !== '' ? String(p.numero) : null;
      const lat = p.lat ?? p.latitude;
      const lng = p.lng ?? p.longitude;
      const gpsKey = lat != null && lng != null ? `${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}` : null;

      if (num && seenNums.has(num)) return;
      if (gpsKey && seenGps.has(gpsKey)) return;

      if (num) seenNums.add(num);
      if (gpsKey) seenGps.add(gpsKey);
      dedup.push({
        ...p,
        numero: num ? Number(num) : idx + 1
      });
    });

    return dedup.sort((a, b) => Number(a.numero || 0) - Number(b.numero || 0));
  }, [tousPointsGps]);

  // Coordonnées client
  const clientLat = d.latitude ?? (tousPointsGps.find(p => String(p.type || '').toLowerCase().includes('abonn') || String(p.type || '').toLowerCase().includes('client'))?.lat ?? tousPointsGps[0]?.lat);
  const clientLng = d.longitude ?? (tousPointsGps.find(p => String(p.type || '').toLowerCase().includes('abonn') || String(p.type || '').toLowerCase().includes('client'))?.lng ?? tousPointsGps[0]?.lng);

  // Photos
  const toutesPhotos = useMemo(() => {
    const map = new Map();

    const formatPhotoLabel = (p, defaultLabel) => {
      const slot = String(p?.slot || p?.type || p?.nom || '').toLowerCase();
      if (slot.includes('mesure_fat')) return '1. Mesure Puissance FAT';
      if (slot === 'fat' || slot.includes('pbo')) return '2. PBO / FAT Extérieur';
      if (slot.includes('fibre_fat')) return '3. Fibre Raccordée FAT';
      if (slot.includes('cable_ext')) return '4. Câble Façade Extérieur';
      if (slot.includes('cable_int')) return '5. Câble Intérieur Client';
      if (slot.includes('mesure_pto')) return '6. Mesure Puissance PTO';
      if (slot.includes('ont_sn') || slot.includes('sn_ont')) return '7. ONT & Étiquette SN / MAC';
      if (slot.includes('debit_cable')) return '8. Test Débit (Câble)';
      if (slot.includes('debit_wifi') || slot.includes('debit')) return '9. Test Débit (Wi-Fi)';
      if (slot.includes('contrat')) return '10. Fiche / Contrat Client';
      const m = slot.match(/poteau_?(\d+)/);
      if (m) return `Poteau P${m[1]}`;
      if (slot.includes('additionnelle')) return 'Photo Additionnelle';
      return p?.label || p?.description || defaultLabel;
    };

    // 1. Photos de ct_photos
    const photosArr = Array.isArray(d.photos) ? d.photos : parseJSON(d.photos, []);
    (photosArr || []).forEach((p) => {
      if (!p) return;
      const src = resolvePhotoUrl(p, dossierId);
      if (src && !map.has(src)) {
        map.set(src, {
          ...p,
          url: src,
          label: formatPhotoLabel(p, p.type || p.nom || 'Photo Chantier'),
          categorie: 'chantier'
        });
      }
    });

    // 2. Photos whatsapp_photos
    const waArr = Array.isArray(d.whatsapp_photos) ? d.whatsapp_photos : parseJSON(d.whatsapp_photos, []);
    (waArr || []).forEach((p) => {
      if (!p) return;
      const src = resolvePhotoUrl(p, dossierId);
      if (src && !map.has(src)) {
        map.set(src, {
          ...p,
          url: src,
          label: formatPhotoLabel(p, 'Photo CelPros'),
          categorie: 'whatsapp'
        });
      }
    });

    // 3. Photos issues des poteaux GPS
    tousPointsGps.forEach((pt, idx) => {
      if (pt && (pt.photo || pt.photo_url)) {
        const src = resolvePhotoUrl(pt.photo || pt.photo_url, dossierId);
        if (src && !map.has(src)) {
          map.set(src, {
            ...pt,
            url: src,
            label: `Poteau P${pt.numero || idx + 1} (${pt.sous_type || pt.proprietaire || 'Appui'})`,
            categorie: 'poteau'
          });
        }
      }
    });

    return Array.from(map.values());
  }, [d.photos, d.whatsapp_photos, tousPointsGps, dossierId]);

  // Vidéos
  const toutesVideos = useMemo(() => {
    const raw = Array.isArray(d.videos_terrain) ? d.videos_terrain : parseJSON(d.videos_terrain, []);
    return (raw || []).map((v) => {
      const url = resolveVideoUrl(v, dossierId);
      return {
        ...(typeof v === 'object' ? v : {}),
        url,
        nom: (typeof v === 'object' ? v.name || v.nom : null) || 'Vidéo Chantier',
      };
    }).filter(v => Boolean(v.url));
  }, [d.videos_terrain, dossierId]);

  // Matériel posé
  const materielListe = useMemo(() => {
    let raw = d.materiel_pose;
    if (typeof raw === 'string') raw = parseJSON(raw, {});
    if (!raw) return [];
    if (Array.isArray(raw)) {
      return raw.map((item) => ({
        libelle: item.designation || item.nom || item.libelle || item.article || 'Article',
        quantite: item.quantite ?? item.qte ?? 1,
      }));
    }
    if (typeof raw === 'object') {
      return Object.entries(raw)
        .filter(([_, qte]) => Number(qte) > 0)
        .map(([cle, qte]) => ({
          libelle: cle.toUpperCase().replace(/_/g, ' '),
          quantite: qte,
        }));
    }
    return [];
  }, [d.materiel_pose]);

  // -------------------------------------------------------------
  // GÉNÉRATEURS DE RAPPORTS OFFICIELS CLÔTURE & CELTIIS CELPROS
  // -------------------------------------------------------------

  function fmt2(n) {
    const num = Number(n ?? 0);
    if (isNaN(num)) return '00';
    return num < 10 ? `0${num}` : String(num);
  }

  function fmtMeter(v, fallback = 0) {
    const num = Number(v !== undefined && v !== null && v !== '' ? v : fallback);
    return isNaN(num) ? `${v}m` : `${num.toFixed(1)}m`;
  }

  function fmtPower(v, defaultVal = '') {
    if (v === undefined || v === null || v === '') return defaultVal ? `${defaultVal} dBm` : '';
    let num = Number(v);
    if (isNaN(num)) return `${v} dBm`;
    if (num > 0) num = -num;
    return `${num.toFixed(2)} dBm`;
  }

  function formatMsanFat(msan, fatRef) {
    const m = (msan || '').trim();
    const f = (fatRef || '').trim();
    if (!m && !f) return '';
    if (!m) return f.toUpperCase().includes('FAT') ? f : `FAT${f}`;
    if (!f) return m;
    if (m.toLowerCase().includes(f.toLowerCase())) return m;
    const fLabel = f.toUpperCase().startsWith('FAT') ? f : `FAT${f}`;
    return `${m}  ${fLabel}`;
  }

  function isPoleArme(p) {
    if (!p) return false;
    return Boolean(p.arme || p.armed) || ['armé', 'arme'].includes(String(p.sous_type || '').toLowerCase().trim());
  }

  function isPoleImplante(p) {
    if (!p) return false;
    return Boolean(p.implante || p.implanted) || ['implanté', 'implante'].includes(String(p.sous_type || '').toLowerCase().trim());
  }

  function isPoleTraverse(p) {
    if (!p) return false;
    if (Boolean(p.traverse || p.traversed)) return true;
    if (isPoleImplante(p)) return false;
    return ['traversé', 'traverse', ''].includes(String(p.sous_type || '').toLowerCase().trim());
  }

  function isSbeePole(p) {
    if (!p) return false;
    const txt = `${p.proprietaire || ''} ${p.type_poteau || ''} ${p.nom || ''}`.toLowerCase();
    return txt.includes('sbee');
  }

  function isPetitJeanPole(p) {
    if (!p) return false;
    const txt = `${p.proprietaire || ''} ${p.type_poteau || ''} ${p.nom || ''}`.toLowerCase();
    return txt.includes('petit') || txt.includes('jean') || txt.includes('pj');
  }

  function getGpsCoordinatesString(p) {
    if (!p) return '';
    const lat = p.lat ?? p.latitude;
    const lng = p.lng ?? p.longitude;
    if (lat == null || lng == null) return '';
    return `${lat},${lng}`;
  }

  // 1. RAPPORT OFFICIEL CLÔTURE (WHATSAPP / CLÔTURE COMPLET)
  function genererRapportOfficielCloture() {
    let mp = d.materiel_pose;
    if (typeof mp === 'string') mp = parseJSON(mp, {});
    if (!mp || typeof mp !== 'object' || Array.isArray(mp)) mp = {};
    const val = (key) => fmt2(mp[key]);

    const dateVal = d.date || d.date_dossier || new Date().toISOString();
    const dateIso = String(dateVal).slice(0, 10);
    const msanFat = formatMsanFat(d.msan, d.fat_ref);

    const poles = poteauxReleves;
    const poteauxTraverses = poles.filter(isPoleTraverse);
    const poteauxImplantes = poles.filter(isPoleImplante);
    const poteauxArmes = poles.filter(isPoleArme);

    const pts = tousPointsGps;
    const abonnePt = pts.find((p) => p && ['abonné', 'abonne', 'client'].includes(String(p.type || '').toLowerCase()));
    const fatPt = pts.find((p) => p && String(p.type || '').toLowerCase() === 'fat');

    const waPhotos = Array.isArray(d.whatsapp_photos) ? d.whatsapp_photos : [];
    const fatPhoto = waPhotos.find((p) => p && (p.slot === 'fat' || p.type === 'fat') && p.lat != null && p.lng != null);
    const abonnePhoto = waPhotos.find((p) => p && (p.slot === 'ont_sn' || p.slot === 'cable_interne' || p.slot === 'mesure_pto') && p.lat != null && p.lng != null);

    let latAbonne = '';
    if (abonnePt && (abonnePt.lat != null || abonnePt.latitude != null)) {
      latAbonne = getGpsCoordinatesString(abonnePt);
    } else if (d.latitude && d.longitude) {
      latAbonne = `${d.latitude},${d.longitude}`;
    } else if (abonnePhoto) {
      latAbonne = `${abonnePhoto.lat},${abonnePhoto.lng}`;
    }

    let latFat = '';
    if (fatPt && (fatPt.lat != null || fatPt.latitude != null)) {
      latFat = getGpsCoordinatesString(fatPt);
    } else if (d.latitude_fat && d.longitude_fat) {
      latFat = `${d.latitude_fat},${d.longitude_fat}`;
    } else if (fatPhoto) {
      latFat = `${fatPhoto.lat},${fatPhoto.lng}`;
    }

    const uniqueTraverses = poteauxTraverses.length || (poles.length - poteauxImplantes.length);
    const rawTraverses = Number(d.nb_poteaux_traverses ?? 0);
    const nbTraverses = uniqueTraverses > 0 ? (rawTraverses > uniqueTraverses ? uniqueTraverses : (rawTraverses || uniqueTraverses)) : rawTraverses;

    const uniqueArmes = poteauxArmes.length;
    const rawArmes = Number(d.nb_poteaux_armes ?? 0);
    const nbArmes = uniqueArmes > 0 ? (rawArmes > uniqueArmes ? uniqueArmes : (rawArmes || uniqueArmes)) : rawArmes;

    const uniqueImplantes = poteauxImplantes.length;
    const rawImplantes = Number(d.nb_poteaux_implantes ?? 0);
    const nbImplantes = uniqueImplantes > 0 ? (rawImplantes > uniqueImplantes ? uniqueImplantes : (rawImplantes || uniqueImplantes)) : rawImplantes;

    const pjPoles = poles.filter(isPetitJeanPole);
    const pjImplantes = pjPoles.filter(isPoleImplante);
    const pjNonImplantes = pjPoles.filter((p) => !isPoleImplante(p));
    const otherImplantes = poles.filter((p) => !isPetitJeanPole(p) && isPoleImplante(p));

    const chefEquipe = (chefNom || d.nom_technicien || equipeNom || "Chef d'équipe").trim();

    const cpcSizes = [50, 100, 150, 200, 250, 300, 350];
    const lin = Number(d.lineaire_m || 0);
    const getCpcVal = (size) => {
      const explicit = mp[`cpc_${size}`] ?? mp[`cpc${size}`];
      if (explicit !== undefined && explicit !== null && explicit !== '') {
        return fmt2(explicit);
      }
      const hasAnyCpc = cpcSizes.some((s) => mp[`cpc_${s}`] || mp[`cpc${s}`]);
      if (!hasAnyCpc && lin > 0 && lin === size) {
        return '01';
      }
      return '00';
    };

    const ontQte = mp.ont ?? mp.otp ?? d.ont_qte ?? (d.sn || d.ont_sn ? 1 : 1);
    const ptoQte = mp.pto ?? d.pto_qte ?? 1;
    const jarretiereQte = mp.jarretiere ?? (d.jarretiere ? 1 : 1);
    const pitonQte = mp.piton !== undefined && mp.piton !== null && mp.piton !== '' ? mp.piton : 1;
    const crochetsQte = mp.crochets !== undefined && mp.crochets !== null && mp.crochets !== ''
      ? mp.crochets
      : (poles.length * 2 || 2);

    const cleanNomClient = (nomClient || '').trim();
    const cleanLigne = (tel || '').trim();
    const cleanMobile = (mobileAlt || d.mobile || '').trim();
    const cleanMac = (d.mac || '').trim();
    const cleanSn = (d.ont_sn || d.sn || '').trim();
    const cleanPort = (d.port != null ? String(d.port) : '').trim();
    const cleanPortsDispo = (d.ports_disponibles || (d.port_disponible ? `Port ${d.port_disponible}` : '')).trim();
    const cleanTypeCable = (d.type_cable || 'CPC').trim();
    const cleanEtat = (d.etat || 'PON').trim();

    let realisesNb = d.tournee_ordre || 1;
    let recusNb = d.tournee_total || d.tournee_ordre || 1;

    const lignes = [
      `*Chef d'Équipe : ${chefEquipe}*`,
      ``,
      `*${fmt2(realisesNb)} Réalisés / ${fmt2(recusNb)} Reçus*`,
      ``,
      `*RACCORDEMENT*`,
      ``,
      `*${dateIso}*`,
      ``,
      `*Client: ${cleanNomClient}*`,
      ``,
      `*Etat:${cleanEtat}*`,
      ``,
      `*Msan: ${msanFat}*`,
      ``,
      `*Port:${cleanPort}*`,
      `*Ports disponibles: ${cleanPortsDispo}*`,
      `*Type de câble : ${cleanTypeCable}*`,
      `*Départ :${fmtMeter(d.depart_m, 0)}*`,
      `*Arrivée :${fmtMeter(d.arrivee_m, lin || 0)}*`,
      `*Linéaire:${fmtMeter(d.lineaire_m, lin || 0)}*`,
      `*Puissance FAT: ${fmtPower(d.puissance_fat_dbm)}*`,
      `*Puissance PTO: ${fmtPower(d.puissance_pto_dbm)}*`,
      `*MAC: ${cleanMac}*`,
      `*SN : ${cleanSn}*`,
      ...(d.debit_descendant || d.debit_montant || d.debit_ping
        ? [
            `*Débit Descendant (Wi-Fi) : ${d.debit_descendant || '-'} Mb/s*`,
            `*Débit Montant (Wi-Fi) : ${d.debit_montant || '-'} Mb/s*`,
            `*Latence / Ping (Wi-Fi) : ${d.debit_ping || '-'} ms*`,
          ]
        : []),
      `*Nombre de poteaux armés : ${fmt2(nbArmes)}*`,
      `*Nombre de poteaux traversés : ${fmt2(nbTraverses)}*`,
      pjImplantes.length > 0 && otherImplantes.length === 0
        ? `*Nombre de poteaux Petit Jean implantés: ${fmt2(pjImplantes.length)}*`
        : `*Nombre de poteaux implantés: ${fmt2(nbImplantes)}*`,
      `*ONT: ${fmt2(ontQte)}*`,
      `*PTO: ${fmt2(ptoQte)}*`,
      `*Jarretière: ${fmt2(jarretiereQte)}*`,
      `*Pince:${val('pince')}*`,
      `*Crochets:${fmt2(crochetsQte)}*`,
      `*Susp: ${val('susp')}*`,
      `*Piton: ${fmt2(pitonQte)}*`,
      `*Cheville: ${val('cheville')}*`,
      `*Connecteur: ${val('connecteur')}*`,
      `*Closer: ${val('closer')}*`,
      `*Câble Fibre 1FO: ${val('cable_1fo') !== '00' ? val('cable_1fo') : val('cable_fibre_1fo')}*`,
      `*Ligne: ${cleanLigne}*`,
      `*Mobile:${cleanMobile}*`,
      `*Traverse 13T: ${val('traverse_13t')}*`,
      `*Traverse 15T: ${val('traverse_15t')}*`,
      `*CPC 50: ${getCpcVal(50)}*`,
      `*CPC 100: ${getCpcVal(100)}*`,
      `*CPC 150: ${getCpcVal(150)}*`,
      `*CPC 200: ${getCpcVal(200)}*`,
      `*CPC 250: ${getCpcVal(250)}*`,
      `*CPC 300: ${getCpcVal(300)}*`,
      `*CPC 350: ${getCpcVal(350)}*`,
      ``,
      `*GPS Poteaux traversés*`,
    ];

    const sbeeTraverses = poteauxTraverses.filter(isSbeePole);
    const otherTraverses = poteauxTraverses.filter((p) => !isSbeePole(p) && !isPetitJeanPole(p));

    lignes.push(`*GPS poteaux SBEE*`);
    if (sbeeTraverses.length > 0) {
      sbeeTraverses.forEach((p, idx) => {
        const num = p.numero || idx + 1;
        lignes.push(`*GPS PT${num}: ${getGpsCoordinatesString(p)}*`);
      });
    } else if (poteauxTraverses.length > 0 && pjPoles.length === 0) {
      poteauxTraverses.forEach((p, idx) => {
        const num = p.numero || idx + 1;
        lignes.push(`*GPS PT${num}: ${getGpsCoordinatesString(p)}*`);
      });
    }
    lignes.push(``);

    if (pjNonImplantes.length > 0) {
      lignes.push(`*GPS poteaux Petit Jean*`);
      pjNonImplantes.forEach((p, idx) => {
        const num = p.numero || sbeeTraverses.length + idx + 1;
        lignes.push(`*GPS PT${num}: ${getGpsCoordinatesString(p)}*`);
      });
      lignes.push(``);
    }

    if (pjImplantes.length > 0) {
      lignes.push(pjImplantes.length > 1 ? `*GPS poteaux Petit Jean implantés*` : `*GPS poteau Petit Jean implanté*`);
      pjImplantes.forEach((p, idx) => {
        const num = p.numero || idx + 1;
        lignes.push(`*GPS PT${num}: ${getGpsCoordinatesString(p)}*`);
      });
      lignes.push(``);
    }

    if (otherTraverses.length > 0) {
      lignes.push(`*GPS autres poteaux*`);
      otherTraverses.forEach((p, idx) => {
        const num = p.numero || idx + 1;
        lignes.push(`*GPS PT${num}: ${getGpsCoordinatesString(p)}*`);
      });
      lignes.push(``);
    }

    lignes.push(`*Poteaux armés : ${fmt2(nbArmes)}*`);
    if (poteauxArmes.length > 0) {
      lignes.push(`*GPS poteaux armés*`);
      poteauxArmes.forEach((p, idx) => {
        const num = p.numero || idx + 1;
        lignes.push(`*GPS PT${num}: ${getGpsCoordinatesString(p)}*`);
      });
    }
    lignes.push(``);

    if (otherImplantes.length > 0) {
      lignes.push(`*Poteaux implanté : ${fmt2(otherImplantes.length)}*`);
      lignes.push(`*GPS poteaux implantés*`);
      otherImplantes.forEach((p, idx) => {
        const num = p.numero || idx + 1;
        lignes.push(`*GPS PT${num}: ${getGpsCoordinatesString(p)}*`);
      });
      lignes.push(``);
    }

    lignes.push(`*GPS abonné: ${latAbonne}*`);
    lignes.push(``);
    lignes.push(`*GPS FAT: ${latFat}*`);

    return lignes.join('\n');
  }

  // 2. RAPPORT DE CONFORMITÉ CELTIIS
  function genererRapportConformite() {
    const dateVal = d.date || d.date_dossier || new Date().toISOString();
    const dateFr = String(dateVal).slice(0, 10).split('-').reverse().join('/');
    const msanFat = formatMsanFat(d.msan, d.fat_ref);

    const poles = poteauxReleves;
    const poteauxTraverses = poles.filter(isPoleTraverse);
    const poteauxImplantes = poles.filter(isPoleImplante);
    const poteauxArmes = poles.filter(isPoleArme);

    const sbeePoles = poteauxTraverses.filter(isSbeePole);
    const pjPoles = poles.filter(isPetitJeanPole);
    const pjImplantes = pjPoles.filter(isPoleImplante);
    const pjNonImplantes = pjPoles.filter((p) => !isPoleImplante(p));
    const otherTraverses = poteauxTraverses.filter((p) => !isSbeePole(p) && !isPetitJeanPole(p));
    const otherImplantes = poles.filter((p) => !isPetitJeanPole(p) && isPoleImplante(p));

    const countSbee = sbeePoles.length || (poteauxTraverses.length > 0 && pjPoles.length === 0 ? poteauxTraverses.length : 0);
    const countPjNonImp = pjNonImplantes.length;
    const countPjImp = pjImplantes.length;
    const countOther = otherTraverses.length;
    const countOtherImp = otherImplantes.length;

    const pts = tousPointsGps;
    const abonnePt = pts.find((p) => p && ['abonné', 'abonne', 'client'].includes(String(p.type || '').toLowerCase()));
    const fatPt = pts.find((p) => p && String(p.type || '').toLowerCase() === 'fat');

    const waPhotos = Array.isArray(d.whatsapp_photos) ? d.whatsapp_photos : [];
    const fatPhoto = waPhotos.find((p) => p && (p.slot === 'fat' || p.type === 'fat') && p.lat != null && p.lng != null);
    const abonnePhoto = waPhotos.find((p) => p && (p.slot === 'ont_sn' || p.slot === 'cable_interne' || p.slot === 'mesure_pto') && p.lat != null && p.lng != null);

    let latAbonne = '';
    if (abonnePt && (abonnePt.lat != null || abonnePt.latitude != null)) {
      const lat = abonnePt.lat ?? abonnePt.latitude;
      const lng = abonnePt.lng ?? abonnePt.longitude;
      latAbonne = `${lat}, ${lng}`;
    } else if (d.latitude && d.longitude) {
      latAbonne = `${d.latitude}, ${d.longitude}`;
    } else if (abonnePhoto) {
      latAbonne = `${abonnePhoto.lat}, ${abonnePhoto.lng}`;
    }

    let latFat = '';
    if (fatPt && (fatPt.lat != null || fatPt.latitude != null)) {
      const lat = fatPt.lat ?? fatPt.latitude;
      const lng = fatPt.lng ?? fatPt.longitude;
      latFat = `${lat}, ${lng}`;
    } else if (d.latitude_fat && d.longitude_fat) {
      latFat = `${d.latitude_fat}, ${d.longitude_fat}`;
    } else if (fatPhoto) {
      latFat = `${fatPhoto.lat}, ${fatPhoto.lng}`;
    }

    const nbArmes = Math.min(Number(d.nb_poteaux_armes ?? poteauxArmes.length), poteauxArmes.length);
    const nbTraverses = Math.min(Number(d.nb_poteaux_traverses ?? (poteauxTraverses.length || (poles.length - poteauxImplantes.length))), poteauxTraverses.length || (poles.length - poteauxImplantes.length));
    const nbImplantes = Math.min(Number(d.nb_poteaux_implantes ?? poteauxImplantes.length), poteauxImplantes.length);

    const equipeName = (chefNom || d.nom_technicien || equipeNom || 'Équipe').trim();
    const lin = d.lineaire_m || 0;
    const cleanNomClient = (nomClient || '').trim();
    const cleanLigne = (tel || '').trim();

    const lignes = [
      `Équipe : ${equipeName}`,
      ``,
      `${dateFr}`,
      ``,
      `RACCORDEMENT — CONFORMITÉ`,
      ``,
      `Client : ${cleanNomClient}`,
      ``,
      `Ligne : ${cleanLigne}`,
      ``,
      `MSAN : ${msanFat}`,
      ``,
      `Linéaire : ${lin} m`,
      ``,
      `GPS FAT : ${latFat}`,
      ``,
      `GPS abonné : ${latAbonne}`,
      ``,
      `Poteaux traversés : ${fmt2(nbTraverses)}`,
      ``,
      `Poteaux SBEE : ${fmt2(countSbee)}`,
    ];

    if (countPjNonImp > 0) {
      lignes.push(``);
      lignes.push(`${countPjNonImp > 1 ? 'Poteaux' : 'Poteau'} Petit Jean : ${fmt2(countPjNonImp)}`);
    }

    if (countPjImp > 0) {
      lignes.push(``);
      lignes.push(`${countPjImp > 1 ? 'Poteaux' : 'Poteau'} Petit Jean implantés : ${fmt2(countPjImp)}`);
    }

    if (countOther > 0) {
      lignes.push(``);
      lignes.push(`Autres poteaux : ${fmt2(countOther)}`);
    }

    if (countOtherImp > 0) {
      lignes.push(``);
      lignes.push(`Poteaux implantés : ${fmt2(countOtherImp)}`);
    } else if (countPjImp === 0) {
      lignes.push(``);
      lignes.push(`Poteaux implantés : ${fmt2(nbImplantes)}`);
    }

    lignes.push(``);
    lignes.push(`Poteaux armés : ${fmt2(nbArmes)}`);

    if (d.debit_descendant || d.debit_montant || d.debit_ping) {
      lignes.push(``);
      lignes.push(`Débit Wi-Fi : ${d.debit_descendant || '-'} Mb/s (Desc.) / ${d.debit_montant || '-'} Mb/s (Mont.) / ${d.debit_ping || '-'} ms (Ping)`);
    }

    const displaySbee = sbeePoles.length > 0 ? sbeePoles : (poles.length > 0 && pjPoles.length === 0 ? poles : []);
    if (displaySbee.length > 0) {
      lignes.push(``);
      lignes.push(`GPS poteaux SBEE :`);
      lignes.push(``);
      displaySbee.forEach((p, idx) => {
        const num = p.numero || idx + 1;
        const lat = p.lat ?? p.latitude;
        const lng = p.lng ?? p.longitude;
        lignes.push(`PT ${num} : ${lat}, ${lng}`);
      });
    }

    return lignes.join('\n');
  }

  // 3. FICHE TECHNIQUE SAISIE CELPROS
  function genererTexteCelPros() {
    return [
      `RAPPORT INTERVENTION RACCORDEMENT FIBRE — CELTIIS CELPROS`,
      `-------------------------------------------------------`,
      `Réf Dossier / ID : ${dossierId}`,
      `Date & Heure      : ${d.date ? String(d.date).slice(0, 16).replace('T', ' ') : '—'}`,
      `Nom Client        : ${nomClient}`,
      `Téléphone Client  : ${tel} ${mobileAlt ? `(Alt: ${mobileAlt})` : ''}`,
      `Repère Visuel     : ${d.client_repere || '—'}`,
      `Adresse           : ${adresse}`,
      `Zone / Ville      : ${villeNom}`,
      `Équipe            : ${equipeNom} (Chef: ${chefNom})`,
      `Temps sur place   : ${dureeAffichee || '—'}`,
      ``,
      `PARAMÈTRES TECHNIQUES :`,
      `Réf FAT / PBO     : ${d.fat_ref || '—'}`,
      `Port FAT          : ${d.port ?? '—'}`,
      `Ports disponibles : ${d.ports_disponibles || (d.port_disponible ? `Port ${d.port_disponible}` : '—')}`,
      `Puissance FAT     : ${d.puissance_fat_dbm != null ? `${d.puissance_fat_dbm} dBm` : '—'}`,
      `Puissance PTO     : ${d.puissance_pto_dbm != null ? `${d.puissance_pto_dbm} dBm` : '—'}`,
      `SN ONT            : ${d.ont_sn || d.sn || '—'}`,
      `Adresse MAC       : ${d.mac || '—'}`,
      `Câble Drop déroulé: ${d.lineaire_m != null ? `${d.lineaire_m} m` : '—'} (Départ: ${d.depart_m ?? '0'}m / Arrivée: ${d.arrivee_m ?? '—'}m)`,
      `Poteaux traversés : ${d.nb_poteaux_traverses ?? poteauxReleves.length ?? 0}`,
      `Poteaux implantés : ${d.nb_poteaux_implantes ?? 0}`,
      `Poteaux armés     : ${d.nb_poteaux_armes ?? 0}`,
      ``,
      `LOCALISATION :`,
      `Coordonnées GPS   : ${clientLat && clientLng ? `${Number(clientLat).toFixed(6)}, ${Number(clientLng).toFixed(6)}` : 'Non renseignées'}`,
      ``,
      `STATUT : ${d.statut === 'termine' ? 'CONFORME / ACTIVÉ' : String(d.statut || 'EN COURS').toUpperCase()}`,
      d.remarque_libre || d.notes ? `\nREMARQUES TECHNICIEN :\n${d.remarque_libre || d.notes}` : '',
    ].filter(Boolean).join('\n');
  }

  function getRapportActifTexte() {
    if (ongletCelPros === 'cloture') return genererRapportOfficielCloture();
    if (ongletCelPros === 'conformite') return genererRapportConformite();
    return genererTexteCelPros();
  }

  function copierCelPros() {
    navigator.clipboard.writeText(getRapportActifTexte()).then(() => {
      setCopieSucces(true);
      setTimeout(() => setCopieSucces(false), 3000);
    });
  }

  function telechargerRapportTxt() {
    const text = getRapportActifTexte();
    const filename = `Rapport_${ongletCelPros}_${(nomClient || 'client').replace(/[^a-zA-Z0-9]/g, '_')}_${String(dossierId).slice(0, 8)}.txt`;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  // Soumission correction
  async function soumettreDemandeCorrection(e) {
    e.preventDefault();
    if (!motifCorrection.trim()) return;

    setEnvoiCorrection(true);
    setErreur(null);
    try {
      const res = await api.post(`/interventions/${dossierId}/demander-correction`, {
        motif: motifCorrection.trim(),
      });
      setSuccesCorrection("Demande de correction transmise au technicien sur FibreTrack.");
      setModeCorrection(false);
      const dossierMaj = res.intervention || { ...d, statut: 'a_corriger', motif_non_traite: motifCorrection.trim() };
      setDossier(dossierMaj);
      if (onDossierUpdated) onDossierUpdated(dossierMaj);
    } catch (err) {
      setErreur(err?.message || "Échec de l'envoi de la demande de correction.");
    } finally {
      setEnvoiCorrection(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/70 p-2 sm:p-4 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-5xl xl:max-w-6xl 2xl:max-w-7xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden my-4 max-h-[94vh] flex flex-col text-slate-800 transition-all duration-200">
        
        {/* EN-TÊTE PRINCIPAL */}
        <div className="flex flex-wrap items-center justify-between border-b border-slate-200 px-5 py-4 bg-slate-900 text-white gap-3">
          <div className="flex items-center gap-3">
            <span className="font-mono font-bold text-xs bg-slate-800 text-sky-300 px-2.5 py-1 rounded-md border border-slate-700">
              #{dossierId.slice(0, 8).toUpperCase()}
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                  {nomClient}
                </h2>
                <Badge valeur={d.statut || d.statut_distribution} />
                {d.type_intervention === 'sav' && (
                  <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase bg-amber-500 text-slate-950">
                    SAV Dépannage
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-2">
                <span>{villeNom}</span>
                <span>&bull;</span>
                <span>Équipe : <strong className="text-slate-200">{equipeNom}</strong></span>
                <span>&bull;</span>
                <span>Tech : <strong className="text-slate-200">{chefNom}</strong></span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setModalCelPros(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition shadow-xs cursor-pointer"
              title="Générer la fiche texte standard Celtiis CelPros"
            >
              <span>📋</span>
              <span className="hidden sm:inline">Copier CelPros</span>
            </button>

            <button
              type="button"
              onClick={() => setModalPVCloture(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition shadow-xs cursor-pointer"
              title="Consulter et imprimer le Procès-Verbal de Recette"
            >
              <span>📄</span>
              <span className="hidden sm:inline">PV Recette</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition cursor-pointer"
              title="Fermer"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"/>
                <line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>
        </div>

        {/* BARRE D'ONGLETS DE NAVIGATION */}
        <div className="flex items-center gap-1.5 border-b border-slate-200 px-5 py-2.5 bg-slate-50 overflow-x-auto text-xs font-medium">
          {[
            { id: 'tous', label: 'Vue Globale (Tout)' },
            { id: 'infos', label: 'Client & Suivi Terrain' },
            { id: 'technique', label: 'Mesures Optiques' },
            { id: 'poteaux', label: `Poteaux & GPS (${poteauxReleves.length})` },
            { id: 'materiel', label: `Matériel (${materielListe.length})` },
            { id: 'medias', label: `Photos (${toutesPhotos.length}) & Vidéos (${toutesVideos.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setOngletActif(tab.id)}
              className={`px-3 py-1.5 rounded-lg transition-all font-semibold whitespace-nowrap cursor-pointer ${
                ongletActif === tab.id
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* CORPS DÉFILABLE AVEC TOUTES LES SECTIONS */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6 flex-1 text-sm bg-slate-100/50">

          {/* Alertes & Notifications */}
          {succesCorrection && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800 flex items-center gap-2 shadow-2xs">
              <span>✅</span>
              <span>{succesCorrection}</span>
            </div>
          )}

          {(d.statut === 'a_corriger' || d.motif_correction) && (
            <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-amber-900 space-y-1 shadow-2xs">
              <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider text-amber-800">
                <span>⚠️</span>
                <span>Dossier renvoyé pour correction</span>
              </div>
              <p className="text-xs font-medium">
                <strong>Motif spécifié :</strong> {d.motif_correction || d.motif_non_traite || d.notes || "Vérifications requises par la supervision"}
              </p>
            </div>
          )}

          {/* Formulaire repliable : Demander une correction */}
          {modeCorrection && (
            <form onSubmit={soumettreDemandeCorrection} className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 space-y-3 shadow-md">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-xs uppercase tracking-wider text-amber-900">
                  Demander une correction au technicien terrain
                </h4>
                <button
                  type="button"
                  onClick={() => setModeCorrection(false)}
                  className="text-xs text-slate-500 hover:text-slate-800 underline cursor-pointer"
                >
                  Annuler
                </button>
              </div>
              <p className="text-xs text-slate-600">
                Précisez les anomalies détectées (ex: photo du PTO floue, puissance optique hors normes, matériel manquant). Le dossier réapparaîtra chez le technicien avec ce motif.
              </p>
              <textarea
                required
                rows={3}
                placeholder="Ex : La photo du boîtier FAT est illisible et le linear_m ne correspond pas aux poteaux traversés..."
                value={motifCorrection}
                onChange={(e) => setMotifCorrection(e.target.value)}
                className="w-full rounded-lg border border-amber-300 bg-white p-3 text-xs text-slate-900 outline-none focus:border-amber-600 focus:ring-1 focus:ring-amber-600"
              />
              <div className="flex justify-end gap-2">
                <Bouton variante="neutre" type="button" onClick={() => setModeCorrection(false)}>
                  Fermer
                </Bouton>
                <button
                  type="submit"
                  disabled={envoiCorrection || !motifCorrection.trim()}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs transition shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {envoiCorrection ? 'Transmission…' : 'Envoyer la demande de correction'}
                </button>
              </div>
            </form>
          )}

          {/* 1. SECTION SUIVI TERRAIN & TEMPS PASSÉ SUR PLACE */}
          {(ongletActif === 'tous' || ongletActif === 'infos') && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs">
              <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-2">
                <h3 className="font-bold text-xs uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <span>⏱️</span>
                  <span>Timeline Terrain & Durée Réelle d'Intervention</span>
                </h3>
                {dureeAffichee && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-800 font-bold text-xs">
                    <span>⏱️ Temps passé sur place :</span>
                    <strong className="font-mono text-emerald-900">{dureeAffichee}</strong>
                  </span>
                )}
              </div>

              {/* Étapes Terrain 4 jalons */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                <div className={`p-3 rounded-lg border text-xs ${d.accepte_a ? 'bg-sky-50 border-sky-200 text-sky-950' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                  <div className="flex items-center gap-1 font-bold mb-1">
                    <span>1.</span>
                    <span>Accepté</span>
                    {d.accepte_a && <span>✓</span>}
                  </div>
                  <div className="font-mono text-[11px] font-semibold">{d.accepte_a ? String(d.accepte_a).slice(11, 16) : '—'}</div>
                  <div className="text-[10px] text-slate-500">{d.accepte_a ? String(d.accepte_a).slice(0, 10) : 'Attente prise'}</div>
                </div>

                <div className={`p-3 rounded-lg border text-xs ${d.en_route_a ? 'bg-amber-50 border-amber-200 text-amber-950' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                  <div className="flex items-center gap-1 font-bold mb-1">
                    <span>2.</span>
                    <span>En Route</span>
                    {d.en_route_a && <span>🚗</span>}
                  </div>
                  <div className="font-mono text-[11px] font-semibold">{d.en_route_a ? String(d.en_route_a).slice(11, 16) : '—'}</div>
                  <div className="text-[10px] text-slate-500">{d.en_route_a ? String(d.en_route_a).slice(0, 10) : 'Non démarré'}</div>
                </div>

                <div className={`p-3 rounded-lg border text-xs ${d.sur_place_a ? 'bg-indigo-50 border-indigo-200 text-indigo-950' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                  <div className="flex items-center gap-1 font-bold mb-1">
                    <span>3.</span>
                    <span>Sur Place</span>
                    {d.sur_place_a && <span>📍</span>}
                  </div>
                  <div className="font-mono text-[11px] font-semibold">{d.sur_place_a ? String(d.sur_place_a).slice(11, 16) : '—'}</div>
                  <div className="text-[10px] text-slate-500">{d.sur_place_a ? String(d.sur_place_a).slice(0, 10) : 'Arrivée client'}</div>
                </div>

                <div className={`p-3 rounded-lg border text-xs ${d.cloture_a || d.statut === 'termine' ? 'bg-emerald-50 border-emerald-200 text-emerald-950' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                  <div className="flex items-center gap-1 font-bold mb-1">
                    <span>4.</span>
                    <span>Clôturé</span>
                    {(d.cloture_a || d.statut === 'termine') && <span>🏆</span>}
                  </div>
                  <div className="font-mono text-[11px] font-semibold">{d.cloture_a ? String(d.cloture_a).slice(11, 16) : (d.date ? String(d.date).slice(11, 16) : '—')}</div>
                  <div className="text-[10px] text-slate-500">{d.cloture_a ? String(d.cloture_a).slice(0, 10) : (d.date ? String(d.date).slice(0, 10) : 'En cours')}</div>
                </div>
              </div>
            </div>
          )}

          {/* 2. SECTION COORDONNÉES CLIENT & REPÈRE VISUEL */}
          {(ongletActif === 'tous' || ongletActif === 'infos') && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs">
              <h3 className="font-bold text-xs uppercase tracking-wider text-slate-600 flex items-center gap-1.5 border-b border-slate-100 pb-2">
                <span>👤</span>
                <span>Coordonnées Client & Localisation Terrain</span>
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <span className="text-slate-400 block text-[11px]">Nom complet abonné :</span>
                  <span className="font-bold text-slate-900 text-sm">{nomClient}</span>
                </div>

                <div>
                  <span className="text-slate-400 block text-[11px]">Téléphone direct :</span>
                  {tel ? (
                    <a href={`tel:${tel}`} className="inline-flex items-center gap-1 font-mono font-bold text-sky-700 bg-sky-50 px-2 py-0.5 rounded hover:bg-sky-100 transition">
                      <span>📞</span>
                      <span>{tel}</span>
                    </a>
                  ) : (
                    <span className="italic text-slate-400">Non renseigné</span>
                  )}
                  {mobileAlt && (
                    <span className="block text-[11px] text-slate-500 font-mono mt-0.5">Alt: {mobileAlt}</span>
                  )}
                </div>

                <div>
                  <span className="text-slate-400 block text-[11px]">Zone & Ville :</span>
                  <span className="font-semibold text-slate-800">{adresse} &bull; <strong className="text-sky-700">{villeNom}</strong></span>
                </div>
              </div>

              {/* Repère Visuel Client & GPS */}
              <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-xs text-amber-950">
                  <span className="font-bold uppercase tracking-wider text-[10px] text-amber-800 flex items-center gap-1 mb-1">
                    <span>🏠</span>
                    <span>Repère Visuel Client (Indication sur place) :</span>
                  </span>
                  <p className="font-semibold text-slate-900">
                    {d.client_repere || d.repere_visuel || 'Aucun repère particulier renseigné'}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex flex-col justify-between">
                  <span className="font-bold uppercase tracking-wider text-[10px] text-slate-500 flex items-center gap-1 mb-1">
                    <span>📍</span>
                    <span>Position GPS Client :</span>
                  </span>
                  {clientLat && clientLng ? (
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-mono font-semibold text-slate-800">
                        {Number(clientLat).toFixed(6)}, {Number(clientLng).toFixed(6)}
                      </span>
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${clientLat},${clientLng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-bold text-[11px] transition shadow-xs"
                      >
                        <span>🧭</span>
                        <span>Ouvrir Itinéraire</span>
                      </a>
                    </div>
                  ) : (
                    <span className="italic text-slate-400">Coordonnées GPS non transmises</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 3. SECTION MESURES OPTIQUES & CÂBLAGE */}
          {(ongletActif === 'tous' || ongletActif === 'technique') && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs">
              <h3 className="font-bold text-xs uppercase tracking-wider text-slate-600 flex items-center gap-1.5 border-b border-slate-100 pb-2">
                <span>⚡</span>
                <span>Mesures Optiques & Câblage Drop</span>
              </h3>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">Puissance FAT</span>
                  <span className="font-mono font-bold text-base text-slate-900 block mt-0.5">
                    {d.puissance_fat_dbm != null ? `${d.puissance_fat_dbm} dBm` : '—'}
                  </span>
                  <span className="text-[10px] text-slate-500">Norme: -15 à -24 dBm</span>
                </div>

                <div className="rounded-xl bg-emerald-50/80 p-3 border border-emerald-200">
                  <span className="text-emerald-800 block text-[10px] uppercase font-bold">Puissance PTO (Prise)</span>
                  <span className="font-mono font-bold text-base text-emerald-900 block mt-0.5">
                    {d.puissance_pto_dbm != null ? `${d.puissance_pto_dbm} dBm` : '—'}
                  </span>
                  <span className="text-[10px] text-emerald-700">Norme: -16 à -25 dBm</span>
                </div>

                <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">Linéaire Déroulé</span>
                  <span className="font-mono font-bold text-base text-sky-800 block mt-0.5">
                    {d.lineaire_m != null ? `${d.lineaire_m} m` : '—'}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Départ: {d.depart_m ?? '0'}m &bull; Arrivée: {d.arrivee_m ?? '—'}m
                  </span>
                </div>

                <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">Poteaux Relevés</span>
                  <span className="font-mono font-bold text-base text-slate-900 block mt-0.5">
                    {poteauxReleves.length || d.nb_poteaux_traverses || 0}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {d.nb_poteaux_traverses ?? 0} trav. / {d.nb_poteaux_implantes ?? 0} impl.
                  </span>
                </div>
              </div>

              {/* Boîtier FAT & Réseau */}
              {(() => {
                let customObj = {};
                if (d.fiches_custom_json) {
                  try {
                    customObj = typeof d.fiches_custom_json === 'string' ? JSON.parse(d.fiches_custom_json) : d.fiches_custom_json;
                  } catch {}
                }
                const restantsExplicit = customObj?.ports_restants_explicit;
                const portsRestantsVal = restantsExplicit != null && restantsExplicit !== ''
                  ? Number(restantsExplicit)
                  : (d.port_disponible != null && Number(d.port_disponible) > 0
                      ? Number(d.port_disponible)
                      : (d.ports_disponibles != null && Number(d.ports_disponibles) > 0 ? Number(d.ports_disponibles) : null));

                return (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs pt-2">
                    <div>
                      <span className="text-slate-400 block text-[11px]">Réf Boîtier FAT :</span>
                      <span className="font-mono font-bold text-purple-900">{d.fat_ref || 'Non renseigné'}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[11px]">Port Utilisé :</span>
                      <span className="font-mono font-semibold text-sky-800">{d.port ? `Port P${String(d.port).replace(/[^0-9]/g, '') || d.port}` : 'Non renseigné'}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[11px]">Ports Restants FAT :</span>
                      <span className={`font-mono font-bold ${portsRestantsVal === 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {portsRestantsVal != null ? `${portsRestantsVal} libre(s)` : 'Calcul auto'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[11px]">MSAN / OLT :</span>
                      <span className="font-mono font-medium text-slate-800">{d.msan || 'Standard'}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[11px]">Type de Câble :</span>
                      <span className="font-medium text-slate-800">{d.type_cable || 'Fibre Drop 1FO'}</span>
                    </div>
                  </div>
                );
              })()}

              {/* Équipement & Speedtest */}
              <div className="border-t border-slate-100 pt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-slate-400 block text-[11px]">S/N ONT :</span>
                  <span className="font-mono font-bold text-slate-900">{d.ont_sn || d.sn || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Adresse MAC :</span>
                  <span className="font-mono font-semibold text-slate-800">{d.mac || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Débits Speedtest :</span>
                  <span className="font-semibold text-emerald-800">
                    {d.debit_descendant ? `↓ ${d.debit_descendant} Mb/s` : '—'} {d.debit_montant ? `↑ ${d.debit_montant} Mb/s` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Ping mesuré :</span>
                  <span className="font-mono font-medium text-slate-800">{d.debit_ping ? `${d.debit_ping} ms` : '—'}</span>
                </div>
              </div>
            </div>
          )}

          {/* 4. SECTION POTEAUX & TRACÉ GPS DÉTAILLÉ */}
          {(ongletActif === 'tous' || ongletActif === 'poteaux') && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs">
              <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-2">
                <h3 className="font-bold text-xs uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <span>📍</span>
                  <span>Fiches Détaillées de Tous les Poteaux & Appuis ({poteauxReleves.length})</span>
                </h3>
                <a
                  href={`/cartographie?dossierId=${dossierId}`}
                  className="inline-flex items-center gap-1 text-xs font-bold text-sky-700 hover:text-sky-800 hover:underline"
                >
                  <span>Voir le tracé complet sur la carte SIG &rarr;</span>
                </a>
              </div>

              {poteauxReleves.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {poteauxReleves.map((pt, idx) => {
                    const photoSrc = resolvePhotoUrl(pt.photo || pt.photo_url, dossierId);
                    return (
                      <div
                        key={idx}
                        className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs space-y-2 hover:border-sky-300 transition-all flex flex-col justify-between"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="font-bold text-slate-900 text-sm">
                              Poteau #{pt.numero || idx + 1}
                            </span>
                            <span className="block text-[11px] text-slate-500 font-medium">
                              {pt.sous_type || pt.role || 'Traversé'} &bull; {pt.proprietaire || 'Appui Telecom'}
                            </span>
                          </div>
                          {photoSrc && (
                            <img
                              src={photoSrc}
                              alt={`Poteau ${pt.numero || idx + 1}`}
                              onClick={() => setPhotoEnGrand({ fullSrc: photoSrc, label: `Poteau #${pt.numero || idx + 1}` })}
                              className="w-12 h-12 object-cover rounded-lg border border-slate-200 cursor-pointer hover:scale-105 transition-transform"
                            />
                          )}
                        </div>

                        <div className="pt-1 border-t border-slate-200/60 space-y-1 text-[11px]">
                          {pt.lat != null && pt.lng != null ? (
                            <a
                              href={`https://www.google.com/maps?q=${pt.lat},${pt.lng}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-sky-700 hover:underline"
                            >
                              <span>📍</span>
                              <span>{Number(pt.lat).toFixed(6)}, {Number(pt.lng).toFixed(6)}</span>
                            </a>
                          ) : (
                            <span className="italic text-slate-400">GPS non capturé</span>
                          )}
                          {pt.precision_m && (
                            <span className="text-[10px] text-slate-400 block">Précision: ±{Math.round(pt.precision_m)}m</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs italic text-slate-400 p-2">
                  Aucun détail individuel de poteau n'a été rattaché à ce dossier.
                </p>
              )}

              {/* Tous les autres points GPS éventuels */}
              {tousPointsGps.length > poteauxReleves.length && (
                <div className="pt-2">
                  <span className="text-[11px] font-bold text-slate-500 block mb-1">
                    Autres points relevés ({tousPointsGps.length - poteauxReleves.length}) :
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {tousPointsGps
                      .filter(p => !poteauxReleves.includes(p))
                      .map((pt, idx) => (
                        <a
                          key={idx}
                          href={`https://www.google.com/maps?q=${pt.lat},${pt.lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-[11px] text-slate-700 font-mono transition"
                        >
                          <span>📍</span>
                          <span>{pt.type || 'Point'} : {Number(pt.lat).toFixed(5)}, {Number(pt.lng).toFixed(5)}</span>
                        </a>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. SECTION MATÉRIEL POSÉ & CONSOMMÉ */}
          {(ongletActif === 'tous' || ongletActif === 'materiel') && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs">
              <h3 className="font-bold text-xs uppercase tracking-wider text-slate-600 flex items-center gap-1.5 border-b border-slate-100 pb-2">
                <span>📦</span>
                <span>Matériel Posé & Déduit du Stock ({materielListe.length})</span>
              </h3>

              {materielListe.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {materielListe.map((m, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between"
                    >
                      <span className="font-semibold text-xs text-slate-800 truncate pr-2">{m.libelle}</span>
                      <span className="font-mono font-bold text-sm text-sky-800 bg-white px-2 py-0.5 rounded border border-slate-200">
                        {m.quantite}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs italic text-slate-400 p-2">Aucun matériel posé déclaré.</p>
              )}
            </div>
          )}

          {/* 6. SECTION GALERIE PHOTOS, MÉDIAS & VIDÉOS */}
          {(ongletActif === 'tous' || ongletActif === 'medias') && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4 shadow-2xs">
              <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-2">
                <h3 className="font-bold text-xs uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <span>📸</span>
                  <span>Galerie Médias Complète ({toutesPhotos.length} photos &bull; {toutesVideos.length} vidéos)</span>
                </h3>
              </div>

              {/* Vidéos de terrain */}
              {toutesVideos.length > 0 && (
                <div className="space-y-2">
                  <span className="text-xs font-bold text-indigo-900 flex items-center gap-1">
                    <span>🎬</span>
                    <span>Vidéos du Chantier ({toutesVideos.length}) :</span>
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {toutesVideos.map((v, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 flex items-center justify-between gap-3"
                      >
                        <div className="truncate">
                          <span className="font-bold text-xs text-indigo-950 block truncate">{v.nom || `Vidéo ${idx + 1}`}</span>
                          <span className="text-[11px] text-indigo-700">Format MP4 / WebM</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setVideoEnLecture(v)}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition shadow-xs cursor-pointer flex items-center gap-1"
                        >
                          <span>▶️</span>
                          <span>Lire la vidéo</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Photos de chantier & CelPros */}
              {toutesPhotos.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {toutesPhotos.map((p, idx) => (
                    <div
                      key={idx}
                      onClick={() => setPhotoEnGrand({ fullSrc: p.url, label: p.label, lat: p.lat, lng: p.lng, horodatage: p.horodatage })}
                      className="group relative rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xs cursor-pointer hover:border-sky-500 hover:ring-2 hover:ring-sky-200 transition-all flex flex-col"
                    >
                      <div className="h-28 bg-slate-100 overflow-hidden relative">
                        <img
                          src={p.url}
                          alt={p.label || `Photo ${idx + 1}`}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          onError={(e) => {
                            if (!e.target.dataset.tried) {
                              e.target.dataset.tried = '1';
                              e.target.src = p.fichier || p.photo;
                            }
                          }}
                        />
                        <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-bold">
                          🔍 Agrandir
                        </div>
                      </div>
                      <div className="p-2 text-[11px] font-semibold text-slate-800 bg-white flex items-center justify-between border-t border-slate-100">
                        <span className="truncate pr-1">{p.label || `Photo ${idx + 1}`}</span>
                        <span className="text-[10px] text-sky-600 font-bold shrink-0">Zoom</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs italic text-slate-400 p-2">Aucune photo enregistrée sur ce dossier.</p>
              )}

              {/* Signatures Client & Technicien */}
              {(d.signature_client || d.signature_technicien) && (
                <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {d.signature_client && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                      <span className="font-bold text-slate-600 block mb-1">Signature du Client</span>
                      <img
                        src={resolvePhotoUrl(d.signature_client, dossierId)}
                        alt="Signature Client"
                        onClick={() => setPhotoEnGrand({ fullSrc: resolvePhotoUrl(d.signature_client, dossierId), label: 'Signature Client' })}
                        className="h-16 object-contain bg-white rounded border border-slate-200 p-1 cursor-pointer"
                      />
                    </div>
                  )}

                  {d.signature_technicien && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                      <span className="font-bold text-slate-600 block mb-1">Signature du Technicien</span>
                      <img
                        src={resolvePhotoUrl(d.signature_technicien, dossierId)}
                        alt="Signature Technicien"
                        onClick={() => setPhotoEnGrand({ fullSrc: resolvePhotoUrl(d.signature_technicien, dossierId), label: 'Signature Technicien' })}
                        className="h-16 object-contain bg-white rounded border border-slate-200 p-1 cursor-pointer"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 7. SECTION REMARQUES, DICTÉE VOCALE & NOTES DU TECHNICIEN */}
          {(ongletActif === 'tous' || ongletActif === 'infos') && (d.remarque_libre || d.notes) && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 shadow-2xs">
              <h3 className="font-bold text-xs uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <span>🎙️</span>
                <span>Remarques du Technicien / Dictée Vocale</span>
              </h3>
              <p className="text-xs text-slate-800 whitespace-pre-line bg-slate-50 p-3 rounded-lg border border-slate-200 font-medium">
                {d.remarque_libre || d.notes}
              </p>
            </div>
          )}

          {/* 8. SECTION FICHES NUMÉRIQUES PERSONNALISÉES DE L'ENTREPRISE */}
          {(() => {
            let customObj = {};
            if (d.fiches_custom_json) {
              try {
                customObj = typeof d.fiches_custom_json === 'string' ? JSON.parse(d.fiches_custom_json) : d.fiches_custom_json;
              } catch {}
            }
            const fichesReponses = customObj?.fiches_reponses;
            if (!fichesReponses || typeof fichesReponses !== 'object' || Object.keys(fichesReponses).length === 0) {
              return null;
            }
            return (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3 shadow-2xs">
                <div className="flex items-center justify-between border-b border-indigo-100 pb-2">
                  <h3 className="font-bold text-xs uppercase tracking-wider text-indigo-950">
                    Fiches Numériques Entreprise ({infosEntreprise?.nom || 'Personnalisées'})
                  </h3>
                  <span className="text-[10px] font-bold text-indigo-700 bg-white px-2 py-0.5 rounded border border-indigo-200">
                    Remplies sur l'APK Terrain
                  </span>
                </div>
                {Object.entries(fichesReponses).map(([codeFiche, champsMap]) => {
                  const modele = modelesEntreprise.find((m) => m.code === codeFiche || String(m.id) === String(codeFiche));
                  const labelMap = {};
                  (modele?.schema_json?.sections || []).forEach((s) => {
                    (s.champs || []).forEach((c) => { labelMap[c.id] = c.label; });
                  });
                  return (
                    <div key={codeFiche} className="rounded-xl bg-white border border-slate-200 p-3 space-y-2 text-xs">
                      <p className="font-extrabold text-slate-900">{modele?.titre || `Fiche ${codeFiche}`}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {Object.entries(champsMap || {}).map(([champId, val]) => (
                          <div key={champId} className="rounded-lg bg-slate-50 border border-slate-100 px-2.5 py-1.5">
                            <span className="block text-[11px] text-slate-500">{labelMap[champId] || champId}</span>
                            <span className="font-bold text-slate-900">
                              {typeof val === 'boolean' ? (val ? 'Oui' : 'Non') : String(val ?? '-')}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

        </div>

        {/* PIED DE MODAL AVEC ACTIONS */}
        <div className="border-t border-slate-200 px-5 py-3.5 bg-slate-50 flex items-center justify-between gap-3 flex-wrap">
          <Bouton variante="neutre" type="button" onClick={onClose}>
            Fermer
          </Bouton>

          <div className="flex items-center gap-2">
            {!modeCorrection && (
              <button
                type="button"
                onClick={() => setModeCorrection(true)}
                className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs transition shadow-xs cursor-pointer inline-flex items-center gap-1.5"
                title="Renvoyer ce dossier au technicien avec un motif"
              >
                <span>✏️</span>
                <span>Demander une correction</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setModalCelPros(true)}
              className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs transition shadow-xs cursor-pointer inline-flex items-center gap-1.5"
            >
              <span>📋</span>
              <span>Synthèse CelPros</span>
            </button>
          </div>
        </div>

        {/* LIGHTBOX HD IMAGE */}
        {photoEnGrand && (
          <div
            className="fixed inset-0 z-[99999] bg-slate-950/85 backdrop-blur-sm flex flex-col items-center justify-center p-3 sm:p-6"
            onClick={() => setPhotoEnGrand(null)}
          >
            <div
              className="relative max-w-4xl max-h-[90vh] bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-4 py-2.5 bg-slate-950/90 border-b border-slate-800 text-white">
                <span className="text-xs font-bold tracking-wide truncate">
                  {photoEnGrand.label || 'Photo Chantier HD'}
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href={photoEnGrand.fullSrc}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-[11px] font-semibold text-white transition inline-flex items-center gap-1"
                  >
                    <span>Ouvrir HD &rarr;</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setPhotoEnGrand(null)}
                    className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition"
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="p-2 flex items-center justify-center bg-black/50 overflow-auto">
                <img
                  src={photoEnGrand.fullSrc}
                  alt="Agrandissement"
                  className="max-h-[75vh] w-auto max-w-full object-contain rounded-lg shadow-lg"
                />
              </div>

              {(photoEnGrand.lat != null || photoEnGrand.horodatage) && (
                <div className="px-4 py-2 bg-slate-950 border-t border-slate-800 text-[11px] text-slate-300 flex items-center justify-between gap-2">
                  {photoEnGrand.lat != null && (
                    <span className="text-sky-400 font-mono">
                      📍 {Number(photoEnGrand.lat).toFixed(6)}, {Number(photoEnGrand.lng).toFixed(6)}
                    </span>
                  )}
                  {photoEnGrand.horodatage && (
                    <span className="text-slate-500 font-mono">{String(photoEnGrand.horodatage)}</span>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* LECTEUR VIDÉO HTML5 */}
        {videoEnLecture && (
          <div
            className="fixed inset-0 z-[99999] bg-slate-950/90 backdrop-blur-sm flex flex-col items-center justify-center p-3 sm:p-6"
            onClick={() => setVideoEnLecture(null)}
          >
            <div
              className="relative w-full max-w-3xl bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-4 py-3 bg-slate-950 border-b border-slate-800 text-white">
                <span className="text-xs font-bold tracking-wide flex items-center gap-2">
                  <span>🎬</span>
                  <span>{videoEnLecture.nom || 'Vidéo Terrain'}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setVideoEnLecture(null)}
                  className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition"
                >
                  ✕
                </button>
              </div>

              <div className="p-3 bg-black flex items-center justify-center">
                <video
                  src={videoEnLecture.url}
                  controls
                  autoPlay
                  className="max-h-[70vh] w-full rounded-lg"
                />
              </div>
            </div>
          </div>
        )}

        {/* MODALE RAPPORTS OFFICIELS DE CLÔTURE & SYNTHÈSE CELTIIS CELPROS */}
        {modalCelPros && (
          <div
            className="fixed inset-0 z-[99999] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
            onClick={() => setModalCelPros(false)}
          >
            <div
              className="relative w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 p-5 sm:p-6 flex flex-col gap-4 max-h-[92vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2">
                  <span className="p-1.5 rounded-lg bg-sky-100 text-sky-700 text-base">📋</span>
                  <div>
                    <h3 className="font-bold text-base text-slate-900 leading-tight">
                      Rapports Officiels de Clôture & Fiche CelPros
                    </h3>
                    <p className="text-xs text-slate-500">
                      Rapports intégraux générés à la finalisation du dossier sur le terrain
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setModalCelPros(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                  title="Fermer"
                >
                  ✕
                </button>
              </div>

              {/* Barre d'onglets des 3 rapports */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setOngletCelPros('cloture')}
                  className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    ongletCelPros === 'cloture'
                      ? 'bg-white text-sky-700 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>📋</span>
                  <span>Rapport Officiel Clôture</span>
                </button>

                <button
                  type="button"
                  onClick={() => setOngletCelPros('conformite')}
                  className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    ongletCelPros === 'conformite'
                      ? 'bg-white text-emerald-700 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>✅</span>
                  <span>Rapport Conformité Celtiis</span>
                </button>

                <button
                  type="button"
                  onClick={() => setOngletCelPros('saisie')}
                  className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    ongletCelPros === 'saisie'
                      ? 'bg-white text-purple-700 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>📝</span>
                  <span>Fiche Saisie CelPros</span>
                </button>
              </div>

              {/* Barre d'actions rapides */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-xs text-slate-600 font-medium">
                  {ongletCelPros === 'cloture' && 'Format officiel WhatsApp / Clôture complet avec métrages et GPS poteaux'}
                  {ongletCelPros === 'conformite' && 'Format officiel synthèse et conformité terrain Celtiis'}
                  {ongletCelPros === 'saisie' && 'Fiche technique structurée champ par champ'}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={telechargerRapportTxt}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
                    title="Télécharger ce rapport sous forme de fichier texte .txt"
                  >
                    📥 Télécharger .txt
                  </button>

                  <button
                    type="button"
                    onClick={copierCelPros}
                    className={`px-3.5 py-1.5 rounded-lg text-white text-xs font-bold transition shadow-xs cursor-pointer flex items-center gap-1.5 ${
                      copieSucces
                        ? 'bg-emerald-600 hover:bg-emerald-500'
                        : 'bg-sky-600 hover:bg-sky-500'
                    }`}
                  >
                    {copieSucces ? (
                      <>
                        <span>✓</span>
                        <span>Copié dans le presse-papier !</span>
                      </>
                    ) : (
                      <>
                        <span>📋</span>
                        <span>Copier ce rapport</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Zone de texte du rapport actif */}
              <textarea
                readOnly
                rows={16}
                value={getRapportActifTexte()}
                className="w-full rounded-xl border border-slate-300 bg-slate-900 text-slate-100 p-4 font-mono text-xs leading-relaxed focus:outline-none shadow-inner select-all"
              />

              <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                <span>
                  💡 Astuce : Cliquez sur <strong>Copier ce rapport</strong> pour l'envoyer directement ou le coller dans CelPros.
                </span>
                <Bouton variante="neutre" onClick={() => setModalCelPros(false)}>
                  Fermer
                </Bouton>
              </div>
            </div>
          </div>
        )}

        {/* MODALE PROCÈS-VERBAL IMPRIMABLE (PV DE CLÔTURE) */}
        {modalPVCloture && (
          <div
            className="fixed inset-0 z-[99999] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-6 overflow-y-auto print:p-0 print:bg-white print:static"
            onClick={() => setModalPVCloture(false)}
          >
            <div
              className="relative w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 md:p-8 flex flex-col gap-6 max-h-[92vh] overflow-y-auto print:max-h-none print:overflow-visible print:border-none print:shadow-none print:p-0 text-slate-900"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Barre masquée à l'impression */}
              <div className="flex items-center justify-between border-b border-slate-200 pb-3 print:hidden">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-bold text-xs uppercase">
                    PV Recette
                  </span>
                  <span className="font-bold text-slate-800 text-sm">Procès-Verbal de Recette & Clôture</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition shadow-xs cursor-pointer flex items-center gap-1.5"
                  >
                    <span>🖨️</span>
                    <span>Imprimer / PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalPVCloture(false)}
                    className="p-1 rounded text-slate-400 hover:text-slate-700"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Document officiel imprimable */}
              <div className="space-y-6">
                <div className="border-b-2 border-slate-900 pb-4 flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h1 className="text-xl font-black uppercase tracking-tight text-slate-900">TELECOM BTP SERVICES</h1>
                    <p className="text-xs font-semibold text-sky-700 uppercase tracking-wider">
                      Raccordement Fibre Optique FTTH — Opérateur Celtiis Bénin (CelPros)
                    </p>
                  </div>
                  <div className="text-right text-xs">
                    <div className="font-mono font-bold text-slate-900">RÉF DOSSIER : #{dossierId.slice(0, 8).toUpperCase()}</div>
                    <div className="text-slate-600 mt-0.5">Date : <strong>{d.date ? String(d.date).slice(0, 16).replace('T', ' ') : '—'}</strong></div>
                    <div className="inline-block mt-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[11px]">
                      {d.statut === 'termine' ? 'RACCORDEMENT CONFORME' : String(d.statut || 'EN COURS').toUpperCase()}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 text-xs">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                    <strong className="block text-slate-900 border-b border-slate-200 pb-1 uppercase">Abonné Client</strong>
                    <div>Nom : <strong>{nomClient}</strong></div>
                    <div>Téléphone : <span className="font-mono">{tel}</span></div>
                    <div>Adresse : {adresse}</div>
                    <div>Ville : {villeNom}</div>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                    <strong className="block text-slate-900 border-b border-slate-200 pb-1 uppercase">Équipe & Technique</strong>
                    <div>Équipe : <strong>{equipeNom}</strong></div>
                    <div>Chef / Tech : <strong>{chefNom}</strong></div>
                    <div>FAT : <span className="font-mono">{d.fat_ref || '—'}</span> &bull; Port {d.port ?? '—'}</div>
                    <div>Durée réelle : <strong>{dureeAffichee || '—'}</strong></div>
                  </div>
                </div>

                {/* Mesures optiques PV */}
                <div className="grid grid-cols-4 gap-2 text-center text-xs">
                  <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-slate-500 block text-[10px] uppercase">Puissance FAT</span>
                    <strong className="font-mono text-slate-900">{d.puissance_fat_dbm != null ? `${d.puissance_fat_dbm} dBm` : '—'}</strong>
                  </div>
                  <div className="p-2.5 bg-emerald-50 rounded-lg border border-emerald-200">
                    <span className="text-emerald-800 block text-[10px] uppercase">Puissance PTO</span>
                    <strong className="font-mono text-emerald-900">{d.puissance_pto_dbm != null ? `${d.puissance_pto_dbm} dBm` : '—'}</strong>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-slate-500 block text-[10px] uppercase">Linéaire Drop</span>
                    <strong className="font-mono text-slate-900">{d.lineaire_m != null ? `${d.lineaire_m} m` : '—'}</strong>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-slate-500 block text-[10px] uppercase">Poteaux</span>
                    <strong className="font-mono text-slate-900">{poteauxReleves.length}</strong>
                  </div>
                </div>

                {/* Matériel & Signatures */}
                {materielListe.length > 0 && (
                  <div className="text-xs">
                    <strong className="block text-slate-900 uppercase mb-1">Matériel Installé sur site :</strong>
                    <div className="flex flex-wrap gap-2">
                      {materielListe.map((m, idx) => (
                        <span key={idx} className="px-2 py-1 bg-slate-100 rounded border border-slate-200">
                          {m.libelle} : <strong>{m.quantite}</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-6 pt-4 border-t border-slate-200 text-xs">
                  <div className="border border-slate-200 rounded-xl p-3 h-32 flex flex-col justify-between">
                    <span className="font-bold text-slate-600 uppercase text-[10px]">Signature Client & Accord</span>
                    {d.signature_client ? (
                      <img src={resolvePhotoUrl(d.signature_client, dossierId)} alt="Signature" className="h-16 object-contain" />
                    ) : (
                      <span className="text-slate-400 italic">Signature recueillie</span>
                    )}
                  </div>
                  <div className="border border-slate-200 rounded-xl p-3 h-32 flex flex-col justify-between">
                    <span className="font-bold text-slate-600 uppercase text-[10px]">Signature Technicien & Conformité</span>
                    {d.signature_technicien ? (
                      <img src={resolvePhotoUrl(d.signature_technicien, dossierId)} alt="Signature" className="h-16 object-contain" />
                    ) : (
                      <span className="text-slate-400 italic">{chefNom}</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
