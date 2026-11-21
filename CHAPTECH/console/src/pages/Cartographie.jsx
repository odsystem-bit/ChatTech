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

export default function Cartographie() {
  // Par défaut, date de la dernière tournée active (2026-11-20 ou aujourd'hui)
  const [date, setDate] = useState('2026-11-20');
  const [villeId, setVilleId] = useState('');
  const [equipeId, setEquipeId] = useState('');
  const [filtreStatut, setFiltreStatut] = useState('tous');
  const [recherche, setRecherche] = useState('');

  const [dossiers, setDossiers] = useState([]);
  const [villes, setVilles] = useState([]);
  const [equipes, setEquipes] = useState([]);
  const [chargement, setChargement] = useState(true);

  const [dossierSelectionne, setDossierSelectionne] = useState(null);
  const [ficheDossierId, setFicheDossierId] = useState(null);
  const [photoEnGrand, setPhotoEnGrand] = useState(null);

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layersGroupRef = useRef(null);
  const activeRouteLayerRef = useRef(null);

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

  // Charger les dossiers pour la date
  const chargerDossiers = () => {
    setChargement(true);
    const params = new URLSearchParams({ date });
    if (villeId) params.append('ville_id', villeId);

    api.get(`/dossiers/du-jour?${params.toString()}`)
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

  useEffect(() => {
    chargerDossiers();
  }, [date, villeId]);

  // Sélection automatique si dossierId passé dans l'URL (?dossierId=...)
  useEffect(() => {
    if (!dossiers.length) return;
    const urlParams = new URLSearchParams(window.location.search);
    const targetId = urlParams.get('dossierId');
    if (targetId) {
      const match = dossiers.find((d) => String(d.id) === String(targetId));
      if (match) {
        setDossierSelectionne(match);
      }
    }
  }, [dossiers]);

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

  // Statistiques carto
  const statsCarto = useMemo(() => {
    let clientsGeo = 0;
    let poteauxGeo = 0;
    let fatsGeo = 0;

    dossiersFiltres.forEach((d) => {
      const cLat = d.latitude || d.points_gps?.find((p) => ['ABONNÉ', 'ABONNE', 'ONT', 'CLIENT'].includes(String(p.type).toUpperCase()))?.lat;
      const cLng = d.longitude || d.points_gps?.find((p) => ['ABONNÉ', 'ABONNE', 'ONT', 'CLIENT'].includes(String(p.type).toUpperCase()))?.lng;
      if (cLat && cLng) clientsGeo++;

      const fLat = d.latitude_fat || d.points_gps?.find((p) => String(p.type).toUpperCase() === 'FAT')?.lat;
      const fLng = d.longitude_fat || d.points_gps?.find((p) => String(p.type).toUpperCase() === 'FAT')?.lng;
      if (fLat && fLng) fatsGeo++;

      const pts = d.points_gps || d.pointsGps || [];
      pts.forEach((p) => {
        if (p.type === 'Poteau' && p.lat && p.lng) poteauxGeo++;
      });
    });

    return { clientsGeo, poteauxGeo, fatsGeo, total: dossiersFiltres.length };
  }, [dossiersFiltres]);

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

    // Tuiles OpenStreetMap
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    }).addTo(map);

    const layersGroup = L.featureGroup().addTo(map);
    layersGroupRef.current = layersGroup;
    mapInstanceRef.current = map;

    // Redimensionnement automatique pour occuper tout l'écran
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

  // Forcer invalidateSize quand la sélection ou les données changent
  useEffect(() => {
    if (mapInstanceRef.current) {
      setTimeout(() => {
        mapInstanceRef.current.invalidateSize();
      }, 150);
    }
  }, [dossiersFiltres.length, dossierSelectionne]);

  // Helpers icônes Leaflet custom
  const createIcon = (type, label = '', isSelected = false) => {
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
            background: ${isSelected ? '#0284c7' : '#0369a1'};
            border: 3px solid #ffffff;
            box-shadow: 0 4px 12px rgba(2, 132, 199, ${isSelected ? '0.6' : '0.35'});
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
      return L.divIcon({
        className: 'custom-map-icon',
        html: `
          <div style="
            width: 28px;
            height: 28px;
            border-radius: 8px;
            background: #7c3aed;
            border: 2.5px solid #ffffff;
            box-shadow: 0 4px 10px rgba(124, 58, 237, 0.4);
            display: flex;
            align-items: center;
            justify-content: center;
            color: #ffffff;
          ">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <rect x="2" y="2" width="20" height="8" rx="2" ry="2"/>
              <rect x="2" y="14" width="20" height="8" rx="2" ry="2"/>
              <line x1="6" y1="6" x2="6.01" y2="6"/>
              <line x1="6" y1="18" x2="6.01" y2="18"/>
            </svg>
          </div>
        `,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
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

  // Mise à jour des marqueurs et tracés sur la carte
  useEffect(() => {
    if (!mapInstanceRef.current || !layersGroupRef.current) return;
    if (typeof window.L === 'undefined') return;

    const L = window.L;
    const group = layersGroupRef.current;
    group.clearLayers();

    if (activeRouteLayerRef.current) {
      activeRouteLayerRef.current.remove();
      activeRouteLayerRef.current = null;
    }

    const bounds = [];

    dossiersFiltres.forEach((d) => {
      const isSelected = dossierSelectionne?.id === d.id;
      const points = [];
      const nomClient = getNomClient(d);

      // 1. FAT
      const fatLat = d.latitude_fat || d.points_gps?.find((p) => String(p.type).toUpperCase() === 'FAT')?.lat;
      const fatLng = d.longitude_fat || d.points_gps?.find((p) => String(p.type).toUpperCase() === 'FAT')?.lng;
      if (fatLat && fatLng) {
        const fatCoord = [Number(fatLat), Number(fatLng)];
        points.push(fatCoord);
        bounds.push(fatCoord);

        const mFat = L.marker(fatCoord, { icon: createIcon('fat') });
        mFat.bindPopup(`
          <div style="font-family: inherit; font-size: 12px; min-width: 170px;">
            <div style="font-weight: 800; color: #7c3aed; margin-bottom: 3px;">🟣 Boîtier FAT / PBO</div>
            <div><strong>Réf :</strong> ${d.fat_ref || 'Non renseigné'}</div>
            ${d.msan ? `<div><strong>MSAN :</strong> ${d.msan}</div>` : ''}
            <div style="font-size: 11px; color: #64748b; margin-top: 4px;">Dossier : ${nomClient}</div>
          </div>
        `);
        mFat.addTo(group);
      }

      // 2. Poteaux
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
            ${photoUrl ? `
              <div style="margin-top: 8px;">
                <img src="${photoUrl}" style="width: 100%; height: 95px; object-fit: cover; border-radius: 6px; cursor: pointer;" onclick="window.__openPhotoInGrand('${photoUrl}', 'Poteau #${pole.numero}')" />
              </div>
            ` : '<div style="margin-top: 6px; font-size: 11px; color: #94a3b8; font-style: italic;">Sans photo enregistrée</div>'}
          </div>
        `);
        mPole.addTo(group);
      });

      // 3. Client
      const cLat = d.latitude || d.points_gps?.find((p) => ['ABONNÉ', 'ABONNE', 'ONT', 'CLIENT'].includes(String(p.type).toUpperCase()))?.lat;
      const cLng = d.longitude || d.points_gps?.find((p) => ['ABONNÉ', 'ABONNE', 'ONT', 'CLIENT'].includes(String(p.type).toUpperCase()))?.lng;
      if (cLat && cLng) {
        const clientCoord = [Number(cLat), Number(cLng)];
        points.push(clientCoord);
        bounds.push(clientCoord);

        const mClient = L.marker(clientCoord, { icon: createIcon('client', '', isSelected) });
        mClient.bindPopup(`
          <div style="font-family: inherit; font-size: 12.5px; min-width: 210px;">
            <div style="font-weight: 800; color: #0284c7; font-size: 13.5px; margin-bottom: 2px;">
              🏠 ${nomClient}
            </div>
            <div style="color: #475569; font-size: 11.5px; margin-bottom: 4px;">
              ${d.adresse || 'Adresse non renseignée'}
            </div>
            <div style="display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 6px;">
              <span style="font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: #e0f2fe; color: #0369a1;">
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
                background: #0284c7;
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
        });

        mClient.addTo(group);
      }

      // Tracé Fibre (Polyline)
      if (points.length >= 2) {
        const polyline = L.polyline(points, {
          color: isSelected ? '#0284c7' : '#94a3b8',
          weight: isSelected ? 4.5 : 2.5,
          dashArray: isSelected ? null : '6, 8',
          opacity: isSelected ? 0.95 : 0.65,
        });

        polyline.on('click', () => {
          setDossierSelectionne(d);
        });

        polyline.addTo(group);
      }
    });

    // Ajuster la vue pour cadrer l'ensemble des points
    if (bounds.length > 0 && !dossierSelectionne) {
      mapInstanceRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
    }
  }, [dossiersFiltres, dossierSelectionne]);

  // Handlers globaux pour les popups
  useEffect(() => {
    window.__openPhotoInGrand = (url, titre) => {
      setPhotoEnGrand({ url, titre });
    };
    window.__selectDossierById = (id) => {
      const found = dossiers.find((x) => x.id === id);
      if (found) {
        setDossierSelectionne(found);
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

  // Centrer et zoomer quand un dossier est sélectionné
  const centrerSurDossier = (d) => {
    setDossierSelectionne(d);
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

  return (
    <div className="flex flex-col h-screen w-full overflow-hidden bg-slate-100">
      {/* 1. Header Barre de Contrôles & Filtres */}
      <div className="bg-white border-b border-slate-200 px-6 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs shrink-0 z-20">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 shadow-xs">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/>
              <line x1="8" y1="2" x2="8" y2="18"/>
              <line x1="16" y1="6" x2="16" y2="22"/>
            </svg>
          </div>
          <div>
            <h1 className="text-base font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
              <span>Cartographie SIG Fibre</span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                Temps Réel
              </span>
            </h1>
            <p className="text-xs text-slate-500">
              Tracé GPS en continu des clients, raccordements FAT et poteaux géolocalisés
            </p>
          </div>
        </div>

        {/* Filtres & Actions */}
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 font-semibold shadow-xs"
          />

          {villes.length > 0 && (
            <select
              value={villeId}
              onChange={(e) => setVilleId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 font-semibold shadow-xs"
            >
              <option value="">Toutes les villes</option>
              {villes.map((v) => (
                <option key={v.id} value={v.id}>{v.nom}</option>
              ))}
            </select>
          )}

          {equipes.length > 0 && (
            <select
              value={equipeId}
              onChange={(e) => setEquipeId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 font-semibold shadow-xs"
            >
              <option value="">Toutes les équipes</option>
              {equipes.map((eq) => (
                <option key={eq.id} value={eq.id}>{eq.nom}</option>
              ))}
            </select>
          )}

          <select
            value={filtreStatut}
            onChange={(e) => setFiltreStatut(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 font-semibold shadow-xs"
          >
            <option value="tous">Tous statuts</option>
            <option value="en_cours">En cours</option>
            <option value="termine">Terminés</option>
            <option value="a_dispatcher">À dispatcher</option>
          </select>

          <Bouton variante="neutre" onClick={chargerDossiers} style={{ padding: '6px 14px', fontSize: '11px', fontWeight: 600 }}>
            Rafraîchir
          </Bouton>
        </div>
      </div>

      {/* 2. Corps Principal : Split Screen Pleine Page */}
      <div className="flex flex-1 relative overflow-hidden w-full">
        {/* Volet Latéral Gauche */}
        <aside className="w-80 sm:w-96 bg-white border-r border-slate-200 flex flex-col shrink-0 z-10 shadow-sm h-full">
          {/* Recherche & Badges KPIs */}
          <div className="p-3 border-b border-slate-100 bg-slate-50/50 space-y-2 shrink-0">
            <div className="relative">
              <input
                type="text"
                value={recherche}
                onChange={(e) => setRecherche(e.target.value)}
                placeholder="Rechercher client, FAT, contact…"
                className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
              />
              <span className="absolute left-2.5 top-2 text-slate-400">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8"/>
                  <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded-lg bg-white border border-slate-200 p-1.5 shadow-2xs">
                <div className="text-[10px] text-slate-500 font-bold uppercase">Clients</div>
                <div className="text-sm font-extrabold text-sky-700">{statsCarto.clientsGeo}</div>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-1.5 shadow-2xs">
                <div className="text-[10px] text-slate-500 font-bold uppercase">Poteaux</div>
                <div className="text-sm font-extrabold text-amber-600">{statsCarto.poteauxGeo}</div>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-1.5 shadow-2xs">
                <div className="text-[10px] text-slate-500 font-bold uppercase">FAT</div>
                <div className="text-sm font-extrabold text-purple-700">{statsCarto.fatsGeo}</div>
              </div>
            </div>
          </div>

          {/* Liste Scrollable des Dossiers */}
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
                        ? 'bg-sky-50/70 border-sky-300 shadow-xs'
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

                    <div className="flex items-center gap-2 mt-2 text-[10.5px] font-semibold text-slate-600 flex-wrap">
                      <span className="inline-flex items-center gap-1 text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-100">
                        FAT: {d.fat_ref || 'N/A'}
                      </span>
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
                        className="text-[11px] font-bold text-sky-700 hover:text-sky-900 hover:underline"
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

        {/* Zone Centrale : Carte Leaflet occupant 100% de la largeur restante avec isolation stricte de z-index */}
        <div className="flex-1 h-full relative z-0 isolate bg-slate-100 overflow-hidden carto-map-wrapper">
          <style>{`
            .carto-map-wrapper .leaflet-pane { z-index: 10 !important; }
            .carto-map-wrapper .leaflet-top,
            .carto-map-wrapper .leaflet-bottom { z-index: 20 !important; }
            .carto-map-wrapper .leaflet-control { z-index: 20 !important; }
          `}</style>
          <div ref={mapContainerRef} className="w-full h-full" style={{ minHeight: '100%', height: '100%' }} />

          {/* Légende Cartographique Flottante */}
          <div className="absolute bottom-5 left-5 z-25 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-xl p-3.5 shadow-lg text-xs space-y-2 max-w-xs">
            <div className="font-extrabold text-slate-800 text-[11px] uppercase tracking-wider">
              Légende SIG Fibre
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 rounded-full bg-[#0369a1] border border-white inline-block shrink-0 shadow-xs" />
              <span className="text-slate-700 font-medium">Abonné / Client raccordé</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 rounded-md bg-[#7c3aed] border border-white inline-block shrink-0 shadow-xs" />
              <span className="text-slate-700 font-medium">Boîtier FAT / PBO Réseau</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 rounded-full bg-[#ea580c] border border-white inline-block shrink-0 shadow-xs" />
              <span className="text-slate-700 font-medium">Poteaux du parcours (Traversé/Armé/Implanté)</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-5 h-0.5 bg-[#0284c7] inline-block shrink-0" />
              <span className="text-slate-700 font-medium">Tracé de câble fibre optique</span>
            </div>
          </div>

          {/* Volet Détail du Dossier Sélectionné (Flottant à Droite) */}
          {dossierSelectionne && (
            <div className="absolute top-5 right-5 z-[400] w-80 sm:w-96 bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl p-4 shadow-2xl max-h-[calc(100%-40px)] overflow-y-auto space-y-3">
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
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-bold uppercase">Boîtier FAT</span>
                  <div className="font-bold text-purple-700 truncate">
                    {dossierSelectionne.fat_ref || 'N/A'}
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

                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {(dossierSelectionne.points_gps || [])
                    .filter((p) => p.type === 'Poteau')
                    .map((pt) => {
                      const matchedPh = dossierSelectionne.photos?.find((ph) => {
                        const f = String(ph.fichier || ph.nom || '');
                        return f.includes(`poteau_${pt.numero}`) || f.includes(`poteau${pt.numero}`) || f.includes(`autre_poteau_${pt.numero}`);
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

      {/* Lightbox Zoom Photo */}
      {photoEnGrand && (
        <div
          className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          onClick={() => setPhotoEnGrand(null)}
        >
          <div
            className="relative max-w-3xl w-full bg-slate-900 rounded-2xl overflow-hidden shadow-2xl border border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 bg-slate-900/90 border-b border-slate-800 text-white">
              <span className="font-bold text-sm">{photoEnGrand.titre || 'Aperçu HD'}</span>
              <button
                type="button"
                onClick={() => setPhotoEnGrand(null)}
                className="text-slate-400 hover:text-white text-xl font-bold px-2 cursor-pointer"
              >
                &times;
              </button>
            </div>
            <div className="p-2 flex items-center justify-center bg-black/60 min-h-[300px] max-h-[75vh]">
              <img
                src={photoEnGrand.url}
                alt={photoEnGrand.titre}
                className="max-h-[70vh] max-w-full object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
