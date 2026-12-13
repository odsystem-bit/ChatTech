import { useEffect, useRef, useState, useMemo } from 'react';
import { api } from '../api.js';
import { Bouton } from '../components/ui.jsx';
import FicheDossierModal from '../components/FicheDossierModal.jsx';

function getNomClient(d) {
  if (!d) return 'Client';
  if (typeof d.client_nom === 'string' && d.client_nom && d.client_nom !== '[object Object]') return d.client_nom;
  if (typeof d.nom_client === 'string' && d.nom_client && d.nom_client !== '[object Object]') return d.nom_client;
  if (d.client_nom && typeof d.client_nom === 'object') {
    return d.client_nom.nom || d.client_nom.name || d.client_nom.client || 'Client';
  }
  return 'Client';
}

function resolvePhotoUrl(raw, dossierId) {
  if (!raw) return null;
  if (typeof raw === 'object') raw = raw.fichier || raw.url || '';
  if (!raw || typeof raw !== 'string') return null;
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  if (raw.startsWith('/storage/')) return `https://chaptech.fibretrack.mantota.com${raw}`;
  if (raw.startsWith('uploads/')) return `https://fibretrack.mantota.com/api/${raw}`;
  return `https://fibretrack.mantota.com/api/uploads/photos/${dossierId}/${raw}`;
}

// Calcul géodésique Haversine (distance en mètres)
function calculerDistanceHaversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export default function Cartographie() {
  const [modeVueDate, setModeVueDate] = useState('complete'); // 'complete' (vue globale) | 'date' (filtrée)
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [villeId, setVilleId] = useState('');
  const [equipeId, setEquipeId] = useState('');
  const [filtreStatut, setFiltreStatut] = useState('tous');
  const [recherche, setRecherche] = useState('');

  const [dossiers, setDossiers] = useState([]);
  const [villes, setVilles] = useState([]);
  const [equipes, setEquipes] = useState([]);
  const [chargement, setChargement] = useState(true);

  // Référentiel des FAT
  const [tousLesFats, setTousLesFats] = useState([]);
  const [chargementFats, setChargementFats] = useState(false);
  const [fatSelectionne, setFatSelectionne] = useState(null);

  // Recherche de proximité (Trouver FAT proches)
  const [modeRechercheProche, setModeRechercheProche] = useState(false);
  const [pointRecherche, setPointRecherche] = useState(null); // { lat, lng }
  const [rayonRecherche, setRayonRecherche] = useState(300); // 300m par défaut
  const [fatsProches, setFatsProches] = useState([]);

  // Responsive Mobile / Tablette
  const [voletMobileOuvert, setVoletMobileOuvert] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  const [dossierSelectionne, setDossierSelectionne] = useState(null);
  const [ficheDossierId, setFicheDossierId] = useState(null);
  const [photoEnGrand, setPhotoEnGrand] = useState(null);

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layersGroupRef = useRef(null);
  const fatsGroupRef = useRef(null);
  const searchGroupRef = useRef(null);

  const afficherToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 2500);
  };

  // Charger les référentiels (villes, équipes)
  useEffect(() => {
    Promise.all([
      api.get('/villes').catch(() => []),
      api.get('/equipes').catch(() => []),
    ]).then(([vData, eData]) => {
      setVilles(Array.isArray(vData) ? vData : vData?.data || []);
      setEquipes(Array.isArray(eData) ? eData : eData?.data || []);
    });
  }, []);

  // Charger les dossiers (vue globale complète ou filtrée par date)
  const chargerDossiers = () => {
    setChargement(true);
    const params = new URLSearchParams();
    if (modeVueDate === 'date' && date) {
      params.append('date', date);
    } else {
      params.append('date', 'tous');
    }
    if (villeId) params.append('ville_id', villeId);

    api
      .get(`/dossiers/du-jour?${params.toString()}`)
      .then((res) => {
        const list = res?.dossiers || [];
        setDossiers(list);
      })
      .catch((err) => {
        console.error('Erreur chargement dossiers carto:', err);
      })
      .finally(() => {
        setChargement(false);
      });
  };

  // Charger le référentiel des boîtiers FAT
  const chargerFats = () => {
    setChargementFats(true);
    const params = new URLSearchParams();
    if (villeId) {
      const vObj = villes.find((v) => String(v.id) === String(villeId));
      if (vObj?.nom) params.append('ville', vObj.nom);
    }

    api
      .get(`/fats${params.toString() ? `?${params.toString()}` : ''}`)
      .then((res) => {
        const list = res?.fats || (Array.isArray(res) ? res : []);
        setTousLesFats(list);
      })
      .catch((err) => {
        console.warn('API FAT directe non joignable, fallback depuis dossiers:', err);
      })
      .finally(() => {
        setChargementFats(false);
      });
  };

  useEffect(() => {
    chargerDossiers();
  }, [date, modeVueDate, villeId]);

  useEffect(() => {
    chargerFats();
  }, [villeId, villes]);

  // Si l'API FAT est vide, extraire automatiquement les FATs uniques présents dans les dossiers
  const fatsUnifies = useMemo(() => {
    const mapFats = new Map();

    // 1. FATs venant de la base / API
    tousLesFats.forEach((f) => {
      if (f.reference) {
        mapFats.set(f.reference.toUpperCase().trim(), {
          ...f,
          reference: f.reference,
          latitude: Number(f.latitude),
          longitude: Number(f.longitude),
          capacite_ports: Number(f.capacite_ports || 8),
          ports_occupes: Number(f.ports_occupes || 0),
          clients_connectes: [],
        });
      }
    });

    // 2. Extraire et associer les dossiers
    dossiers.forEach((d) => {
      const ref = (d.fat_ref || '').toUpperCase().trim();
      if (!ref) return;

      const fatPt = d.points_gps?.find((p) => String(p.type).toUpperCase() === 'FAT');
      const lat = Number(d.latitude_fat || fatPt?.lat);
      const lng = Number(d.longitude_fat || fatPt?.lng);

      if (!mapFats.has(ref)) {
        if (lat && lng) {
          mapFats.set(ref, {
            id: `fat_${ref.toLowerCase()}`,
            reference: d.fat_ref,
            latitude: lat,
            longitude: lng,
            capacite_ports: 8,
            ports_occupes: 1,
            photo_url: d.fat_photo_url || null,
            quartier: d.adresse || 'Secteur raccordement',
            ville: d.ville?.nom || '',
            dernier_technicien: d.equipe?.nom || 'Équipe terrain',
            clients_connectes: [
              { id: d.id, nom: getNomClient(d), adresse: d.adresse, statut: d.statut || d.statut_distribution },
            ],
          });
        }
      } else {
        const existant = mapFats.get(ref);
        if (!existant.latitude && lat) existant.latitude = lat;
        if (!existant.longitude && lng) existant.longitude = lng;
        if (d.fat_photo_url && !existant.photo_url) existant.photo_url = d.fat_photo_url;
        if (!existant.clients_connectes.some((c) => c.id === d.id)) {
          existant.clients_connectes.push({
            id: d.id,
            nom: getNomClient(d),
            adresse: d.adresse,
            statut: d.statut || d.statut_distribution,
          });
          existant.ports_occupes = Math.min(existant.capacite_ports, existant.clients_connectes.length);
        }
      }
    });

    return Array.from(mapFats.values()).filter((f) => f.latitude && f.longitude);
  }, [tousLesFats, dossiers]);

  // Filtrage des dossiers
  const dossiersFiltres = useMemo(() => {
    return dossiers.filter((d) => {
      if (equipeId && String(d.equipe_id) !== String(equipeId)) return false;
      if (filtreStatut !== 'tous') {
        const s = d.statut_distribution || d.statut;
        if (filtreStatut === 'termine' && s !== 'termine') return false;
        if (filtreStatut === 'en_cours' && s !== 'en_cours') return false;
        if (filtreStatut === 'a_dispatcher' && s !== 'a_dispatcher') return false;
      }
      if (recherche.trim()) {
        const q = recherche.toLowerCase();
        const nom = getNomClient(d).toLowerCase();
        const fat = (d.fat_ref || '').toLowerCase();
        const tel = (d.client_tel || d.mobile || '').toLowerCase();
        if (!nom.includes(q) && !fat.includes(q) && !tel.includes(q)) return false;
      }
      return true;
    });
  }, [dossiers, equipeId, filtreStatut, recherche]);

  // Statistiques
  const statsCarto = useMemo(() => {
    let clientsGeo = 0;
    let poteauxGeo = 0;

    dossiersFiltres.forEach((d) => {
      const cLat = d.latitude || d.points_gps?.find((p) => ['ABONNÉ', 'ABONNE', 'ONT', 'CLIENT'].includes(String(p.type).toUpperCase()))?.lat;
      const cLng = d.longitude || d.points_gps?.find((p) => ['ABONNÉ', 'ABONNE', 'ONT', 'CLIENT'].includes(String(p.type).toUpperCase()))?.lng;
      if (cLat && cLng) clientsGeo++;

      const pts = d.points_gps || d.pointsGps || [];
      pts.forEach((p) => {
        if (p.type === 'Poteau' && p.lat && p.lng) poteauxGeo++;
      });
    });

    return {
      clientsGeo,
      poteauxGeo,
      fatsTotal: fatsUnifies.length,
      totalDossiers: dossiersFiltres.length,
    };
  }, [dossiersFiltres, fatsUnifies]);

  // Initialisation de la carte Leaflet
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;
    if (typeof window.L === 'undefined') {
      console.warn('Leaflet non disponible.');
      return;
    }

    const L = window.L;

    const map = L.map(mapContainerRef.current, {
      center: [6.3654, 2.4183],
      zoom: 13,
      zoomControl: false,
    });

    L.control.zoom({ position: 'topright' }).addTo(map);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    }).addTo(map);

    layersGroupRef.current = L.featureGroup().addTo(map);
    fatsGroupRef.current = L.featureGroup().addTo(map);
    searchGroupRef.current = L.featureGroup().addTo(map);
    mapInstanceRef.current = map;

    setTimeout(() => {
      map.invalidateSize();
    }, 250);

    const resizeObserver = new ResizeObserver(() => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.invalidateSize();
      }
    });
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Gestion du clic sur la carte pour la recherche de FAT proches
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    const onMapClick = (e) => {
      if (!modeRechercheProche) return;
      const { lat, lng } = e.latlng;
      lancerRechercheProximite(lat, lng, rayonRecherche);
    };

    map.on('click', onMapClick);
    return () => {
      map.off('click', onMapClick);
    };
  }, [modeRechercheProche, rayonRecherche, fatsUnifies]);

  // Helpers icônes Leaflet custom
  const createIcon = (type, label = '', isSelected = false, data = {}) => {
    if (typeof window.L === 'undefined') return null;
    const L = window.L;

    if (type === 'client') {
      return L.divIcon({
        className: 'custom-map-icon',
        html: `
          <div style="
            width: ${isSelected ? '36px' : '30px'};
            height: ${isSelected ? '36px' : '30px'};
            border-radius: 50%;
            background: ${isSelected ? '#0072CE' : '#08182B'};
            border: 3px solid #ffffff;
            box-shadow: 0 4px 12px rgba(0, 114, 206, ${isSelected ? '0.7' : '0.4'});
            display: flex;
            align-items: center;
            justify-content: center;
            color: #ffffff;
            font-size: 13px;
            font-weight: 800;
            transition: all 0.2s ease;
          ">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
              <polyline points="9 22 9 12 15 12 15 22"/>
            </svg>
          </div>
        `,
        iconSize: [isSelected ? 36 : 30, isSelected ? 36 : 30],
        iconAnchor: [isSelected ? 18 : 15, isSelected ? 18 : 15],
      });
    }

    if (type === 'fat') {
      const isComplet = (data.ports_occupes || 0) >= (data.capacite_ports || 8);
      const bgGrad = isSelected
        ? 'linear-gradient(135deg, #0072CE 0%, #00B4FF 100%)'
        : isComplet
        ? 'linear-gradient(135deg, #be123c 0%, #e11d48 100%)'
        : 'linear-gradient(135deg, #6d28d9 0%, #8b5cf6 100%)';

      return L.divIcon({
        className: 'custom-map-icon',
        html: `
          <div style="
            position: relative;
            width: ${isSelected ? '38px' : '32px'};
            height: ${isSelected ? '38px' : '32px'};
            border-radius: 10px;
            background: ${bgGrad};
            border: 2.5px solid #ffffff;
            box-shadow: 0 4px 14px rgba(109, 40, 217, 0.5);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            color: #ffffff;
            cursor: pointer;
            transition: transform 0.15s ease;
          ">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="2" y="2" width="20" height="8" rx="2" ry="2"/>
              <rect x="2" y="14" width="20" height="8" rx="2" ry="2"/>
              <line x1="6" y1="6" x2="6.01" y2="6"/>
              <line x1="6" y1="18" x2="6.01" y2="18"/>
            </svg>
            <span style="
              position: absolute;
              bottom: -6px;
              right: -6px;
              font-size: 8.5px;
              font-weight: 800;
              padding: 1px 4px;
              border-radius: 6px;
              background: #08182B;
              color: #00B4FF;
              border: 1px solid #ffffff;
            ">
              ${data.ports_occupes ?? 0}/${data.capacite_ports ?? 8}
            </span>
          </div>
        `,
        iconSize: [isSelected ? 38 : 32, isSelected ? 38 : 32],
        iconAnchor: [isSelected ? 19 : 16, isSelected ? 19 : 16],
      });
    }

    if (type === 'cible') {
      return L.divIcon({
        className: 'custom-map-icon',
        html: `
          <div style="
            width: 32px;
            height: 32px;
            border-radius: 50%;
            background: #ef4444;
            border: 3px solid #ffffff;
            box-shadow: 0 0 0 4px rgba(239, 68, 68, 0.35);
            display: flex;
            align-items: center;
            justify-content: center;
            color: #ffffff;
            font-size: 14px;
          ">
            🎯
          </div>
        `,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });
    }

    // Poteau
    return L.divIcon({
      className: 'custom-map-icon',
      html: `
        <div style="
          width: 26px;
          height: 26px;
          border-radius: 50%;
          background: #ea580c;
          border: 2px solid #ffffff;
          box-shadow: 0 3px 8px rgba(234, 88, 12, 0.4);
          display: flex;
          align-items: center;
          justify-content: center;
          color: #ffffff;
          font-size: 11px;
          font-weight: 800;
        ">
          ${label || 'P'}
        </div>
      `,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
  };

  // 1. Dessiner les Boîtiers FAT sur la carte
  useEffect(() => {
    if (!mapInstanceRef.current || !fatsGroupRef.current) return;
    if (typeof window.L === 'undefined') return;

    const L = window.L;
    const group = fatsGroupRef.current;
    group.clearLayers();

    fatsUnifies.forEach((fat) => {
      const isSelected = fatSelectionne?.reference === fat.reference;
      const marker = L.marker([fat.latitude, fat.longitude], {
        icon: createIcon('fat', fat.reference, isSelected, fat),
      });

      // Hover : Tooltip informatif
      const portsLibres = Math.max(0, (fat.capacite_ports || 8) - (fat.ports_occupes || 0));
      marker.bindTooltip(
        `
        <div style="font-family: inherit; font-size: 11.5px; padding: 2px 4px; line-height: 1.4;">
          <div style="font-weight: 800; color: #6d28d9; font-size: 12.5px;">🟣 Boîtier FAT : ${fat.reference}</div>
          <div style="color: #475569; font-size: 10.5px;">${fat.quartier ? `${fat.quartier}, ` : ''}${fat.ville || ''}</div>
          <div style="color: #0f172a; font-family: monospace; font-size: 10.5px; margin-top: 2px;">
            GPS: ${fat.latitude.toFixed(5)}, ${fat.longitude.toFixed(5)}
          </div>
          <div style="margin-top: 3px; font-weight: 700; color: ${portsLibres > 0 ? '#16a34a' : '#dc2626'};">
            ⚡ ${fat.ports_occupes || 0}/${fat.capacite_ports || 8} ports (${portsLibres} libre${portsLibres > 1 ? 's' : ''})
          </div>
          <div style="font-size: 9.5px; color: #94a3b8; margin-top: 2px;">Cliquez pour la photo HD & actions</div>
        </div>
      `,
        { direction: 'top', offset: [0, -18], opacity: 0.96 }
      );

      // Clic : sélectionne le FAT et ouvre le panneau
      marker.on('click', () => {
        setFatSelectionne(fat);
        setDossierSelectionne(null);
        if (mapInstanceRef.current) {
          mapInstanceRef.current.setView([fat.latitude, fat.longitude], 16, { animate: true });
        }
      });

      marker.addTo(group);
    });
  }, [fatsUnifies, fatSelectionne]);

  // 2. Dessiner les Dossiers (Clients, Poteaux, Tracé Fibre)
  useEffect(() => {
    if (!mapInstanceRef.current || !layersGroupRef.current) return;
    if (typeof window.L === 'undefined') return;

    const L = window.L;
    const group = layersGroupRef.current;
    group.clearLayers();

    const bounds = [];

    dossiersFiltres.forEach((d) => {
      const isSelected = dossierSelectionne?.id === d.id;
      const points = [];
      const nomClient = getNomClient(d);

      // FAT associé au dossier (point départ)
      const fatLat = d.latitude_fat || d.points_gps?.find((p) => String(p.type).toUpperCase() === 'FAT')?.lat;
      const fatLng = d.longitude_fat || d.points_gps?.find((p) => String(p.type).toUpperCase() === 'FAT')?.lng;
      if (fatLat && fatLng) {
        const fatCoord = [Number(fatLat), Number(fatLng)];
        points.push(fatCoord);
        bounds.push(fatCoord);
      }

      // Poteaux du parcours
      const ptsGps = d.points_gps || d.pointsGps || [];
      const poles = ptsGps
        .filter((p) => p.type === 'Poteau' && p.lat && p.lng)
        .sort((a, b) => Number(a.numero || 0) - Number(b.numero || 0));

      poles.forEach((pole) => {
        const pCoord = [Number(pole.lat), Number(pole.lng)];
        points.push(pCoord);
        bounds.push(pCoord);

        const mPole = L.marker(pCoord, { icon: createIcon('pole', pole.numero) });
        const matchedPh = d.photos?.find((ph) => {
          const f = String(ph.fichier || ph.nom || '');
          return f.includes(`poteau_${pole.numero}`) || f.includes(`poteau${pole.numero}`) || f.includes(`autre_poteau_${pole.numero}`);
        });
        const photoUrl = resolvePhotoUrl(pole.photo || matchedPh?.fichier, d.id);

        mPole.bindPopup(`
          <div style="font-family: inherit; font-size: 12px; min-width: 190px;">
            <div style="font-weight: 800; color: #ea580c; margin-bottom: 3px;">
              📍 Poteau #${pole.numero} (${pole.sous_type || 'Traversé'})
            </div>
            <div><strong>GPS :</strong> ${Number(pole.lat).toFixed(5)}, ${Number(pole.lng).toFixed(5)}</div>
            ${pole.lieu ? `<div style="color: #64748b; font-size: 11px; margin-top: 2px;">${pole.lieu}</div>` : ''}
            ${pole.precision_m ? `<div style="font-size: 10.5px; color: #16a34a;">Précision : ±${Number(pole.precision_m).toFixed(1)}m</div>` : ''}
            ${
              photoUrl
                ? `
              <div style="margin-top: 8px;">
                <img src="${photoUrl}" style="width: 100%; height: 95px; object-fit: cover; border-radius: 6px; cursor: pointer;" onclick="window.__openPhotoInGrand('${photoUrl}', 'Poteau #${pole.numero}')" />
              </div>
            `
                : '<div style="margin-top: 6px; font-size: 11px; color: #94a3b8; font-style: italic;">Sans photo enregistrée</div>'
            }
          </div>
        `);
        mPole.addTo(group);
      });

      // Abonné / Client raccordé (point arrivée)
      const cLat = d.latitude || d.points_gps?.find((p) => ['ABONNÉ', 'ABONNE', 'ONT', 'CLIENT'].includes(String(p.type).toUpperCase()))?.lat;
      const cLng = d.longitude || d.points_gps?.find((p) => ['ABONNÉ', 'ABONNE', 'ONT', 'CLIENT'].includes(String(p.type).toUpperCase()))?.lng;
      if (cLat && cLng) {
        const clientCoord = [Number(cLat), Number(cLng)];
        points.push(clientCoord);
        bounds.push(clientCoord);

        const mClient = L.marker(clientCoord, { icon: createIcon('client', '', isSelected) });
        mClient.bindPopup(`
          <div style="font-family: inherit; font-size: 12.5px; min-width: 210px;">
            <div style="font-weight: 800; color: #0072CE; font-size: 13.5px; margin-bottom: 2px;">
              🏠 ${nomClient}
            </div>
            <div style="color: #475569; font-size: 11.5px; margin-bottom: 4px;">
              ${d.adresse || 'Adresse non renseignée'}
            </div>
            <div style="display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 6px;">
              <span style="font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: #e0f2fe; color: #0072CE;">
                ${d.equipe?.nom || 'Équipe non assignée'}
              </span>
              <span style="font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: #f1f5f9; color: #475569;">
                FAT: ${d.fat_ref || 'N/A'}
              </span>
            </div>
            <button
              onclick="window.__selectDossierById('${d.id}')"
              style="
                width: 100%;
                margin-top: 6px;
                padding: 6px 10px;
                background: #0072CE;
                color: #ffffff;
                font-size: 11.5px;
                font-weight: 700;
                border: none;
                border-radius: 6px;
                cursor: pointer;
              "
            >
              Tracer le parcours & Détails →
            </button>
          </div>
        `);

        mClient.on('click', () => {
          setDossierSelectionne(d);
          setFatSelectionne(null);
        });

        mClient.addTo(group);
      }

      // Tracé Fibre (Polyline)
      if (points.length >= 2) {
        const polyline = L.polyline(points, {
          color: isSelected ? '#0072CE' : '#94a3b8',
          weight: isSelected ? 4.5 : 2.5,
          dashArray: isSelected ? null : '6, 8',
          opacity: isSelected ? 0.95 : 0.65,
        });

        polyline.on('click', () => {
          setDossierSelectionne(d);
          setFatSelectionne(null);
        });

        polyline.addTo(group);
      }
    });

    if (bounds.length > 0 && !dossierSelectionne && !fatSelectionne && !pointRecherche) {
      mapInstanceRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
    }
  }, [dossiersFiltres, dossierSelectionne]);

  // 3. Dessiner le cercle et les résultats de la recherche "Trouver FAT proches"
  const lancerRechercheProximite = (lat, lng, rayon) => {
    if (!mapInstanceRef.current || !searchGroupRef.current) return;
    const L = window.L;
    const sGroup = searchGroupRef.current;
    sGroup.clearLayers();

    setPointRecherche({ lat, lng });

    // Marqueur de recherche (cible)
    const cibleMarker = L.marker([lat, lng], { icon: createIcon('cible') });
    cibleMarker.addTo(sGroup);

    // Cercle du rayon de recherche
    const cercle = L.circle([lat, lng], {
      radius: rayon,
      color: '#0072CE',
      fillColor: '#00B4FF',
      fillOpacity: 0.18,
      weight: 2,
      dashArray: '5, 5',
    });
    cercle.addTo(sGroup);

    // Calculer les FATs à l'intérieur du rayon
    const resultats = fatsUnifies
      .map((f) => {
        const dist = calculerDistanceHaversineM(lat, lng, f.latitude, f.longitude);
        return { ...f, distance_m: dist };
      })
      .filter((f) => f.distance_m <= rayon)
      .sort((a, b) => a.distance_m - b.distance_m);

    setFatsProches(resultats);

    // Centrer la carte sur le cercle
    mapInstanceRef.current.fitBounds(cercle.getBounds(), { padding: [40, 40] });
  };

  // Handlers globaux pour les popups
  useEffect(() => {
    window.__openPhotoInGrand = (url, titre) => {
      setPhotoEnGrand({ url, titre });
    };
    window.__selectDossierById = (id) => {
      const found = dossiers.find((x) => x.id === id);
      if (found) {
        setDossierSelectionne(found);
        setFatSelectionne(null);
        if (mapInstanceRef.current) {
          const lat = found.latitude || found.latitude_fat;
          const lng = found.longitude || found.longitude_fat;
          if (lat && lng) {
            mapInstanceRef.current.setView([Number(lat), Number(lng)], 16, { animate: true });
          }
        }
      }
    };

    return () => {
      delete window.__openPhotoInGrand;
      delete window.__selectDossierById;
    };
  }, [dossiers]);

  const centrerSurDossier = (d) => {
    setDossierSelectionne(d);
    setFatSelectionne(null);
    setVoletMobileOuvert(false); // referme le volet mobile pour voir la carte
    if (!mapInstanceRef.current) return;

    const coords = [];
    if (d.latitude && d.longitude) coords.push([Number(d.latitude), Number(d.longitude)]);
    if (d.latitude_fat && d.longitude_fat) coords.push([Number(d.latitude_fat), Number(d.longitude_fat)]);
    const pts = d.points_gps || d.pointsGps || [];
    pts.forEach((p) => {
      if (p.lat && p.lng) coords.push([Number(p.lat), Number(p.lng)]);
    });

    if (coords.length > 0) {
      mapInstanceRef.current.fitBounds(coords, { padding: [80, 80], maxZoom: 17 });
    }
  };

  const centrerSurFat = (fat) => {
    setFatSelectionne(fat);
    setDossierSelectionne(null);
    setVoletMobileOuvert(false);
    if (!mapInstanceRef.current) return;
    mapInstanceRef.current.setView([fat.latitude, fat.longitude], 17, { animate: true });
  };

  const copierCoordonneesGps = (lat, lng) => {
    const txt = `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`;
    navigator.clipboard.writeText(txt).then(() => {
      afficherToast(`Coordonnées GPS copiées : ${txt}`);
    });
  };

  return (
    <div className="flex flex-col h-[calc(100vh-60px)] sm:h-[calc(100vh-70px)] lg:h-screen w-full overflow-hidden bg-slate-100">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[99999] bg-[#08182B] text-white px-4 py-2.5 rounded-xl shadow-2xl text-xs font-bold flex items-center gap-2 border border-[#00B4FF]/40 animate-fade-in">
          <span className="text-[#00B4FF]">✓</span>
          <span>{toastMessage}</span>
        </div>
      )}

      {/* 1. Header Responsive de Contrôles & Filtres */}
      <div className="bg-white border-b border-slate-200 px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 sm:gap-3 shadow-xs shrink-0 z-20">
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Bouton Toggle Volet Mobile (Visible < lg) */}
          <button
            type="button"
            onClick={() => setVoletMobileOuvert(!voletMobileOuvert)}
            className="lg:hidden p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition"
            title="Afficher/Masquer la liste"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>

          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-sky-50 border border-sky-100 flex items-center justify-center text-[#0072CE] shadow-xs shrink-0">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" />
              <line x1="8" y1="2" x2="8" y2="18" />
              <line x1="16" y1="6" x2="16" y2="22" />
            </svg>
          </div>
          <div>
            <h1 className="text-sm sm:text-base font-extrabold text-slate-900 tracking-tight flex items-center gap-1.5 sm:gap-2">
              <span>Cartographie SIG & FAT</span>
              <span className="text-[10px] font-bold px-1.5 sm:px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                Temps Réel
              </span>
            </h1>
            <p className="hidden sm:block text-xs text-slate-500">
              Référentiel des boîtiers FAT, positions GPS et tracés des raccordements
            </p>
          </div>
        </div>

        {/* Barre d'Actions & Filtres */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap text-xs">
          {/* Bouton Outil "Trouver FAT proches" */}
          <button
            type="button"
            onClick={() => {
              const nouveauMode = !modeRechercheProche;
              setModeRechercheProche(nouveauMode);
              if (!nouveauMode && searchGroupRef.current) {
                searchGroupRef.current.clearLayers();
                setPointRecherche(null);
                setFatsProches([]);
              } else if (nouveauMode) {
                afficherToast('Mode recherche activé : Cliquez sur la carte pour chercher les FAT proches');
              }
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer ${
              modeRechercheProche
                ? 'bg-rose-600 text-white shadow-rose-200 ring-2 ring-rose-400 animate-pulse'
                : 'bg-[#0072CE] hover:bg-[#005ea6] text-white shadow-sky-200'
            }`}
          >
            <span>🎯</span>
            <span className="hidden sm:inline">{modeRechercheProche ? 'Quitter Recherche' : 'Trouver FAT proches'}</span>
            <span className="sm:hidden">{modeRechercheProche ? 'Quitter' : 'FAT proches'}</span>
          </button>

          {/* Sélecteur Vue Complète vs Filtrer par Date */}
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => setModeVueDate('complete')}
              className={`rounded-md px-2.5 py-1 text-xs font-bold transition-all cursor-pointer ${
                modeVueDate === 'complete'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Afficher tous les raccordements et chantiers de la base"
            >
              🌐 Vue Complète (Tous)
            </button>
            <button
              type="button"
              onClick={() => setModeVueDate('date')}
              className={`rounded-md px-2.5 py-1 text-xs font-bold transition-all cursor-pointer ${
                modeVueDate === 'date'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Filtrer les raccordements par date"
            >
              📅 Par Date
            </button>
          </div>

          {modeVueDate === 'date' && (
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 font-semibold shadow-xs"
            />
          )}

          <a
            href="/fats"
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 hover:bg-purple-100 text-purple-800 px-2.5 py-1.5 text-xs font-bold shadow-xs transition-colors"
            title="Consulter le référentiel dédié et la cartographie exclusive des boîtiers FAT"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/></svg>
            Référentiel des FAT ↗
          </a>

          {villes.length > 0 && (
            <select
              value={villeId}
              onChange={(e) => setVilleId(e.target.value)}
              className="hidden md:block rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 font-semibold shadow-xs"
            >
              <option value="">Toutes les villes</option>
              {villes.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.nom}
                </option>
              ))}
            </select>
          )}

          {equipes.length > 0 && (
            <select
              value={equipeId}
              onChange={(e) => setEquipeId(e.target.value)}
              className="hidden lg:block rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 font-semibold shadow-xs"
            >
              <option value="">Toutes les équipes</option>
              {equipes.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.nom}
                </option>
              ))}
            </select>
          )}

          <select
            value={filtreStatut}
            onChange={(e) => setFiltreStatut(e.target.value)}
            className="hidden sm:block rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 font-semibold shadow-xs"
          >
            <option value="tous">Tous statuts</option>
            <option value="en_cours">En cours</option>
            <option value="termine">Terminés</option>
            <option value="a_dispatcher">À dispatcher</option>
          </select>

          <Bouton
            variante="neutre"
            onClick={() => {
              chargerDossiers();
              chargerFats();
            }}
            style={{ padding: '6px 12px', fontSize: '11px', fontWeight: 600 }}
          >
            Rafraîchir
          </Bouton>
        </div>
      </div>

      {/* Bannière active du mode Recherche FAT proches */}
      {modeRechercheProche && (
        <div className="bg-sky-50 border-b border-sky-200 px-4 py-2 flex items-center justify-between text-xs text-sky-900 z-15 shrink-0 flex-wrap gap-2">
          <div className="flex items-center gap-2 font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping inline-block" />
            <span>
              <strong>Mode Recherche FAT actif :</strong> Cliquez n'importe où sur la carte pour tracer le rayon de recherche.
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-[11px] text-slate-600">Rayon :</span>
            {[100, 200, 300, 500, 1000].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setRayonRecherche(r);
                  if (pointRecherche) {
                    lancerRechercheProximite(pointRecherche.lat, pointRecherche.lng, r);
                  }
                }}
                className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer transition ${
                  rayonRecherche === r ? 'bg-[#0072CE] text-white shadow-xs' : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                {r >= 1000 ? `${r / 1000}km` : `${r}m`}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 2. Corps Principal : Split Screen Adaptatif (Desktop & Mobile) */}
      <div className="flex flex-1 relative overflow-hidden w-full">
        {/* Volet Latéral Gauche (Off-canvas sur mobile, fixe sur desktop) */}
        <aside
          className={`
            fixed lg:static inset-y-0 left-0 z-30 lg:z-10
            w-80 sm:w-96 bg-white border-r border-slate-200 flex flex-col shrink-0 shadow-lg lg:shadow-none h-full
            transform transition-transform duration-200 ease-in-out
            ${voletMobileOuvert ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
          `}
        >
          {/* Entête du volet sur Mobile */}
          <div className="lg:hidden p-3 border-b border-slate-100 bg-[#08182B] text-white flex items-center justify-between">
            <span className="font-extrabold text-xs">Liste des chantiers & FAT</span>
            <button
              type="button"
              onClick={() => setVoletMobileOuvert(false)}
              className="p-1 rounded text-slate-400 hover:text-white"
            >
              ✕
            </button>
          </div>

          {/* Recherche & Badges KPIs */}
          <div className="p-3 border-b border-slate-100 bg-slate-50/60 space-y-2 shrink-0">
            <div className="relative">
              <input
                type="text"
                value={recherche}
                onChange={(e) => setRecherche(e.target.value)}
                placeholder="Rechercher client, FAT, contact…"
                className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#0072CE]"
              />
              <span className="absolute left-2.5 top-2 text-slate-400">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded-lg bg-white border border-slate-200 p-1.5 shadow-2xs">
                <div className="text-[10px] text-slate-500 font-bold uppercase">Clients</div>
                <div className="text-sm font-extrabold text-[#0072CE]">{statsCarto.clientsGeo}</div>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-1.5 shadow-2xs">
                <div className="text-[10px] text-slate-500 font-bold uppercase">Poteaux</div>
                <div className="text-sm font-extrabold text-amber-600">{statsCarto.poteauxGeo}</div>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-1.5 shadow-2xs">
                <div className="text-[10px] text-slate-500 font-bold uppercase">Boîtiers FAT</div>
                <div className="text-sm font-extrabold text-purple-700">{statsCarto.fatsTotal}</div>
              </div>
            </div>
          </div>

          {/* Liste Scrollable des Dossiers & FAT */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-2 space-y-1">
            {chargement ? (
              <div className="text-center py-10 text-xs text-slate-400">
                Chargement des tracés cartographiques…
              </div>
            ) : dossiersFiltres.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-400">
                Aucun chantier pour cette date. Choisissez une autre date ou cliquez sur Rafraîchir.
              </div>
            ) : (
              dossiersFiltres.map((d) => {
                const isSelected = dossierSelectionne?.id === d.id;
                const nomClient = getNomClient(d);
                const pts = d.points_gps || d.pointsGps || [];
                const poleCount = pts.filter((p) => p.type === 'Poteau').length;
                const hasGps = Boolean((d.latitude && d.longitude) || (d.latitude_fat && d.longitude_fat) || pts.length > 0);

                return (
                  <div
                    key={d.id}
                    onClick={() => centrerSurDossier(d)}
                    className={`rounded-xl p-3 transition-all cursor-pointer border ${
                      isSelected
                        ? 'bg-sky-50/70 border-[#0072CE] shadow-xs'
                        : 'bg-white border-transparent hover:border-slate-200 hover:bg-slate-50/80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-bold text-xs text-slate-900 leading-tight">
                        {nomClient}
                      </div>
                      <span
                        className={`text-[9.5px] font-extrabold px-1.5 py-0.5 rounded-full shrink-0 ${
                          d.statut === 'termine' || d.statut_distribution === 'termine'
                            ? 'bg-emerald-100 text-emerald-800'
                            : d.statut === 'en_cours' || d.statut_distribution === 'en_cours'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {d.statut === 'termine' ? 'Terminé' : d.statut === 'en_cours' ? 'En cours' : 'À dispatcher'}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-500 truncate mt-0.5">
                      {d.adresse || 'Adresse non renseignée'}
                    </p>

                    <div className="flex items-center gap-1.5 mt-2 text-[10.5px] font-semibold text-slate-600 flex-wrap">
                      {d.fat_ref && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const matchingFat = fatsUnifies.find(
                              (f) => f.reference.toUpperCase() === d.fat_ref.toUpperCase()
                            );
                            if (matchingFat) centrerSurFat(matchingFat);
                          }}
                          className="inline-flex items-center gap-1 text-purple-700 bg-purple-50 hover:bg-purple-100 px-1.5 py-0.5 rounded border border-purple-200 transition cursor-pointer"
                          title="Localiser ce boîtier FAT"
                        >
                          🟣 FAT: {d.fat_ref}
                        </button>
                      )}
                      <span className="inline-flex items-center gap-1 text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-100">
                        📍 {poleCount} poteau{poleCount > 1 ? 'x' : ''}
                      </span>
                      {hasGps && (
                        <span className="text-emerald-700 text-[10px] font-bold">
                          ✓ Tracé GPS
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between">
                      <span className="text-[10px] text-slate-400">
                        {d.equipe?.nom || 'Sans équipe'}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFicheDossierId(d.id);
                        }}
                        className="text-[11px] font-bold text-[#0072CE] hover:text-[#08182B] hover:underline"
                      >
                        Fiche complète &rarr;
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Voile sombre pour mobile quand le volet est ouvert */}
        {voletMobileOuvert && (
          <div
            onClick={() => setVoletMobileOuvert(false)}
            className="fixed inset-0 bg-black/40 z-20 lg:hidden backdrop-blur-2xs"
          />
        )}

        {/* Zone Centrale : Carte Leaflet */}
        <div className="flex-1 h-full relative z-0 isolate bg-slate-100 overflow-hidden carto-map-wrapper">
          <style>{`
            .carto-map-wrapper .leaflet-pane { z-index: 10 !important; }
            .carto-map-wrapper .leaflet-top,
            .carto-map-wrapper .leaflet-bottom { z-index: 20 !important; }
            .carto-map-wrapper .leaflet-control { z-index: 20 !important; }
          `}</style>

          <div ref={mapContainerRef} className="w-full h-full" style={{ minHeight: '100%', height: '100%' }} />

          {/* Légende Cartographique Flottante */}
          <div className="hidden sm:block absolute bottom-5 left-5 z-25 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-xl p-3 shadow-lg text-xs space-y-1.5 max-w-xs">
            <div className="font-extrabold text-slate-800 text-[11px] uppercase tracking-wider">
              Légende SIG Fibre
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-[#08182B] border border-white inline-block shrink-0 shadow-xs" />
              <span className="text-slate-700 font-medium">Abonné / Client raccordé</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-md bg-[#6d28d9] border border-white inline-block shrink-0 shadow-xs" />
              <span className="text-slate-700 font-medium">Boîtier FAT / PBO Réseau</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-[#ea580c] border border-white inline-block shrink-0 shadow-xs" />
              <span className="text-slate-700 font-medium">Poteaux du parcours</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-5 h-0.5 bg-[#0072CE] inline-block shrink-0" />
              <span className="text-slate-700 font-medium">Tracé de câble fibre</span>
            </div>
          </div>

          {/* Volet Détail d'un Boîtier FAT Sélectionné */}
          {fatSelectionne && (
            <div
              className={`
                fixed sm:absolute z-[400] bg-white border border-slate-200 shadow-2xl overflow-y-auto space-y-3
                bottom-0 inset-x-0 max-h-[85vh] rounded-t-2xl p-4
                sm:top-5 sm:right-5 sm:bottom-auto sm:inset-x-auto sm:w-96 sm:rounded-2xl sm:max-h-[calc(100%-40px)]
              `}
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-sm">
                    🟣
                  </span>
                  <div>
                    <h3 className="font-extrabold text-sm text-slate-900 leading-tight">
                      Boîtier FAT : {fatSelectionne.reference}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {fatSelectionne.quartier || 'Secteur raccordement'} {fatSelectionne.ville ? `(${fatSelectionne.ville})` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setFatSelectionne(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 text-lg leading-none cursor-pointer"
                >
                  &times;
                </button>
              </div>

              {/* Jauge des Ports du Boîtier */}
              <div className="p-3 rounded-xl bg-purple-50/60 border border-purple-100 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-purple-900">Occupation des Ports</span>
                  <span className="font-mono font-extrabold text-purple-700">
                    {fatSelectionne.ports_occupes || 0} / {fatSelectionne.capacite_ports || 8} occupés
                  </span>
                </div>
                {/* Barre de progression des ports */}
                <div className="w-full bg-slate-200 h-2.5 rounded-full overflow-hidden flex">
                  <div
                    className={`h-full transition-all ${
                      (fatSelectionne.ports_occupes || 0) >= (fatSelectionne.capacite_ports || 8)
                        ? 'bg-rose-500'
                        : (fatSelectionne.ports_occupes || 0) >= (fatSelectionne.capacite_ports || 8) * 0.75
                        ? 'bg-amber-500'
                        : 'bg-[#0072CE]'
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(((fatSelectionne.ports_occupes || 0) / (fatSelectionne.capacite_ports || 8)) * 100)
                      )}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                  <span>
                    Disponibles :{' '}
                    <strong className="text-emerald-700">
                      {Math.max(0, (fatSelectionne.capacite_ports || 8) - (fatSelectionne.ports_occupes || 0))} port(s)
                    </strong>
                  </span>
                  <span>Capacité max : {fatSelectionne.capacite_ports || 8}</span>
                </div>
              </div>

              {/* Photo HD du Boîtier FAT */}
              <div>
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-1">
                  Photo HD du Boîtier / Étiquette
                </span>
                {fatSelectionne.photo_url ? (
                  <div
                    onClick={() =>
                      setPhotoEnGrand({
                        url: resolvePhotoUrl(fatSelectionne.photo_url, fatSelectionne.derniere_intervention_id),
                        titre: `Boîtier FAT ${fatSelectionne.reference}`,
                      })
                    }
                    className="relative w-full h-40 rounded-xl overflow-hidden border border-slate-200 group cursor-pointer shadow-xs"
                  >
                    <img
                      src={resolvePhotoUrl(fatSelectionne.photo_url, fatSelectionne.derniere_intervention_id)}
                      alt={fatSelectionne.reference}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                    />
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white text-xs font-bold gap-1.5">
                      <span>🔍 Agrandir en HD</span>
                    </div>
                  </div>
                ) : (
                  <div className="w-full h-24 rounded-xl bg-slate-50 border border-dashed border-slate-300 flex flex-col items-center justify-center text-slate-400 text-xs">
                    <span>📷 Photo non transmise par le technicien</span>
                    <span className="text-[10px] text-slate-400 mt-0.5">Sera mise à jour au prochain raccordement</span>
                  </div>
                )}
              </div>

              {/* Coordonnées GPS & Actions */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-700">Position GPS exacte :</span>
                  <span className="font-mono font-bold text-slate-800 text-[11px]">
                    {fatSelectionne.latitude.toFixed(6)}, {fatSelectionne.longitude.toFixed(6)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => copierCoordonneesGps(fatSelectionne.latitude, fatSelectionne.longitude)}
                    className="py-1.5 px-2 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold rounded-lg border border-slate-200 shadow-2xs flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <span>📋</span> Copier GPS
                  </button>
                  <a
                    href={`https://www.google.com/maps?q=${fatSelectionne.latitude},${fatSelectionne.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="py-1.5 px-2 bg-sky-50 hover:bg-sky-100 text-[#0072CE] text-xs font-bold rounded-lg border border-sky-200 flex items-center justify-center gap-1"
                  >
                    <span>🗺️</span> Google Maps
                  </a>
                </div>
              </div>

              {/* Bouton : Trouver les FAT proches de ce boîtier */}
              <button
                type="button"
                onClick={() => {
                  setModeRechercheProche(true);
                  lancerRechercheProximite(fatSelectionne.latitude, fatSelectionne.longitude, rayonRecherche);
                }}
                className="w-full py-2 bg-purple-50 hover:bg-purple-100 text-purple-700 rounded-xl text-xs font-bold border border-purple-200 flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <span>🎯</span> Trouver les FAT autour de ce boîtier ({rayonRecherche}m)
              </button>

              {/* Clients connectés à ce boîtier */}
              {fatSelectionne.clients_connectes && fatSelectionne.clients_connectes.length > 0 && (
                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1.5 flex items-center justify-between">
                    <span>Abonnés Raccordés ({fatSelectionne.clients_connectes.length})</span>
                  </h4>
                  <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                    {fatSelectionne.clients_connectes.map((c) => (
                      <div
                        key={c.id}
                        onClick={() => {
                          window.__selectDossierById(c.id);
                        }}
                        className="p-2 rounded-lg bg-slate-50 hover:bg-sky-50 border border-slate-200 hover:border-sky-300 text-xs flex items-center justify-between cursor-pointer transition"
                      >
                        <div>
                          <div className="font-bold text-slate-800">{c.nom}</div>
                          <div className="text-[10px] text-slate-500 truncate">{c.adresse || 'Adresse inconnue'}</div>
                        </div>
                        <span className="text-[10px] font-bold text-[#0072CE]">Voir &rarr;</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Volet Détail du Dossier Sélectionné */}
          {dossierSelectionne && (
            <div
              className={`
                fixed sm:absolute z-[400] bg-white border border-slate-200 shadow-2xl overflow-y-auto space-y-3
                bottom-0 inset-x-0 max-h-[85vh] rounded-t-2xl p-4
                sm:top-5 sm:right-5 sm:bottom-auto sm:inset-x-auto sm:w-96 sm:rounded-2xl sm:max-h-[calc(100%-40px)]
              `}
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900 leading-tight">
                    {getNomClient(dossierSelectionne)}
                  </h3>
                  <p className="text-xs text-slate-500">{dossierSelectionne.adresse || 'Adresse inconnue'}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setDossierSelectionne(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 text-lg leading-none cursor-pointer"
                >
                  &times;
                </button>
              </div>

              {/* Infos Clés */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-bold uppercase">Équipe Terrain</span>
                  <div className="font-bold text-slate-800 truncate">
                    {dossierSelectionne.equipe?.nom || 'Non assigné'}
                  </div>
                </div>
                <div
                  onClick={() => {
                    if (dossierSelectionne.fat_ref) {
                      const f = fatsUnifies.find(
                        (x) => x.reference.toUpperCase() === dossierSelectionne.fat_ref.toUpperCase()
                      );
                      if (f) centrerSurFat(f);
                    }
                  }}
                  className="p-2 rounded-lg bg-purple-50/70 border border-purple-100 cursor-pointer hover:bg-purple-100/70 transition"
                  title="Voir la fiche de ce FAT"
                >
                  <span className="text-[10px] text-purple-600 font-bold uppercase">Boîtier FAT</span>
                  <div className="font-bold text-purple-800 truncate">
                    {dossierSelectionne.fat_ref || 'N/A'} &rarr;
                  </div>
                </div>
              </div>

              {/* Liste des Poteaux du Tracé */}
              <div>
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1.5 flex items-center justify-between">
                  <span>Poteaux Géolocalisés</span>
                  <span className="text-[10px] text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded font-bold">
                    {(dossierSelectionne.points_gps || []).filter((p) => p.type === 'Poteau').length} support(s)
                  </span>
                </h4>

                <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                  {(dossierSelectionne.points_gps || [])
                    .filter((p) => p.type === 'Poteau')
                    .map((pt) => {
                      const matchedPh = dossierSelectionne.photos?.find((ph) => {
                        const f = String(ph.fichier || ph.nom || '');
                        return (
                          f.includes(`poteau_${pt.numero}`) ||
                          f.includes(`poteau${pt.numero}`) ||
                          f.includes(`autre_poteau_${pt.numero}`)
                        );
                      });
                      const photoUrl = resolvePhotoUrl(pt.photo || matchedPh?.fichier, dossierSelectionne.id);

                      return (
                        <div
                          key={pt.id || pt.numero}
                          className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                        >
                          <div>
                            <div className="font-bold text-slate-800">
                              Poteau #{pt.numero} ({pt.sous_type || 'Traversé'})
                            </div>
                            <div className="text-[10.5px] font-mono text-slate-500">
                              {pt.lat ? `${Number(pt.lat).toFixed(5)}, ${Number(pt.lng).toFixed(5)}` : 'Non géolocalisé'}
                            </div>
                          </div>

                          {photoUrl ? (
                            <button
                              type="button"
                              onClick={() => setPhotoEnGrand({ url: photoUrl, titre: `Poteau #${pt.numero}` })}
                              className="w-10 h-10 rounded-md overflow-hidden border border-slate-300 hover:border-sky-500 shrink-0 cursor-pointer"
                            >
                              <img src={photoUrl} alt={`Poteau #${pt.numero}`} className="w-full h-full object-cover" />
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400 italic">Pas de photo</span>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex gap-2">
                <Bouton
                  variante="accent"
                  style={{ width: '100%', fontSize: '12px' }}
                  onClick={() => setFicheDossierId(dossierSelectionne.id)}
                >
                  Consulter la fiche complète du dossier &rarr;
                </Bouton>
              </div>
            </div>
          )}

          {/* Tiroir Inférieur des Résultats de Recherche "FAT proches" */}
          {modeRechercheProche && pointRecherche && (
            <div className="absolute bottom-4 inset-x-4 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 z-[400] bg-white border border-slate-200 rounded-2xl shadow-2xl p-4 max-w-xl w-full max-h-64 overflow-hidden flex flex-col">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-2">
                <div className="flex items-center gap-2">
                  <span className="text-base">🎯</span>
                  <span className="font-bold text-xs text-slate-800">
                    {fatsProches.length} FAT trouvé{fatsProches.length > 1 ? 's' : ''} dans un rayon de {rayonRecherche}m
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPointRecherche(null);
                    setFatsProches([]);
                    if (searchGroupRef.current) searchGroupRef.current.clearLayers();
                  }}
                  className="text-xs text-slate-400 hover:text-slate-700"
                >
                  ✕ Fermer
                </button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
                {fatsProches.length === 0 ? (
                  <div className="text-center py-6 text-xs text-slate-500">
                    Aucun boîtier FAT trouvé dans ce rayon de {rayonRecherche}m.
                    <br />
                    <button
                      type="button"
                      onClick={() => lancerRechercheProximite(pointRecherche.lat, pointRecherche.lng, 500)}
                      className="mt-2 text-xs font-bold text-[#0072CE] underline cursor-pointer"
                    >
                      Élargir la recherche à 500m
                    </button>
                  </div>
                ) : (
                  fatsProches.map((fat) => {
                    const dispo = Math.max(0, (fat.capacite_ports || 8) - (fat.ports_occupes || 0));
                    return (
                      <div
                        key={fat.reference}
                        onClick={() => centrerSurFat(fat)}
                        className="p-2.5 rounded-xl bg-slate-50 hover:bg-purple-50/70 border border-slate-200 hover:border-purple-300 flex items-center justify-between cursor-pointer transition"
                      >
                        <div>
                          <div className="font-extrabold text-xs text-purple-900 flex items-center gap-1.5">
                            <span>🟣 {fat.reference}</span>
                            <span className="text-[10.5px] font-bold text-[#0072CE] bg-sky-50 px-1.5 py-0.2 rounded border border-sky-100">
                              à {fat.distance_m}m
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {fat.quartier || 'Quartier non renseigné'}
                          </div>
                        </div>

                        <div className="text-right">
                          <span
                            className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded ${
                              dispo > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {dispo} port{dispo > 1 ? 's' : ''} libre{dispo > 1 ? 's' : ''}
                          </span>
                          <div className="text-[10.5px] font-bold text-[#0072CE] mt-0.5">
                            Localiser &rarr;
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal Fiche Dossier Complète */}
      {ficheDossierId && (
        <FicheDossierModal
          dossierId={ficheDossierId}
          onClose={() => setFicheDossierId(null)}
          onDossierUpdated={chargerDossiers}
        />
      )}

      {/* Lightbox Zoom Photo HD */}
      {photoEnGrand && (
        <div
          className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/85 backdrop-blur-xs p-4 animate-fade-in"
          onClick={() => setPhotoEnGrand(null)}
        >
          <div
            className="relative max-w-3xl w-full bg-[#08182B] rounded-2xl overflow-hidden shadow-2xl border border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 bg-[#08182B] border-b border-slate-800 text-white">
              <span className="font-bold text-sm text-[#00B4FF]">{photoEnGrand.titre || 'Photo Haute Définition'}</span>
              <button
                type="button"
                onClick={() => setPhotoEnGrand(null)}
                className="text-slate-400 hover:text-white text-xl font-bold px-2 cursor-pointer"
              >
                &times;
              </button>
            </div>
            <div className="p-3 flex items-center justify-center bg-black/70 min-h-[300px] max-h-[75vh]">
              <img
                src={photoEnGrand.url}
                alt={photoEnGrand.titre}
                className="max-h-[70vh] max-w-full object-contain rounded-lg shadow-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
