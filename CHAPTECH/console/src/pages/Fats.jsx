import { useState, useEffect, useRef, useMemo } from 'react';
import { api } from '../api.js';
import { Bouton } from '../components/ui.jsx';

function resolvePhotoUrl(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') raw = raw.fichier || raw.url || raw.nom || '';
  if (!raw || typeof raw !== 'string') return null;
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  if (raw.startsWith('data:image')) return raw;
  if (raw.startsWith('/uploads/')) return `https://fibretrack.mantota.com/api${raw}`;
  if (raw.startsWith('uploads/')) return `https://fibretrack.mantota.com/api/${raw}`;
  if (raw.startsWith('/storage/')) return `https://chaptech.fibretrack.mantota.com${raw}`;
  return `https://fibretrack.mantota.com/api/uploads/photos/${raw}`;
}

export default function Fats() {
  const [fats, setFats] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [recherche, setRecherche] = useState('');
  const [filtreSaturation, setFiltreSaturation] = useState('tous'); // 'tous' | 'dispo' | 'sature'
  const [fatSelectionne, setFatSelectionne] = useState(null);
  const [photoEnGrand, setPhotoEnGrand] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);
  const [editionPortsOuverte, setEditionPortsOuverte] = useState(false);
  const [portsLibresEdition, setPortsLibresEdition] = useState([]);
  const [sauvegardePorts, setSauvegardePorts] = useState(false);

  // Proximité
  const [pointRecherche, setPointRecherche] = useState(null);
  const [rayonRecherche, setRayonRecherche] = useState(500);

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markersGroupRef = useRef(null);
  const searchGroupRef = useRef(null);

  const afficherToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  const chargerFats = async () => {
    setChargement(true);
    try {
      const res = await api.get('/fats');
      const list = res?.fats || [];
      setFats(list);
    } catch (err) {
      console.error('Erreur chargement FATs:', err);
    } finally {
      setChargement(false);
    }
  };

  useEffect(() => {
    chargerFats();
  }, []);

  // Filtrage
  const fatsFiltres = useMemo(() => {
    return fats.filter((f) => {
      if (recherche.trim()) {
        const q = recherche.toLowerCase();
        const ref = (f.reference || '').toLowerCase();
        const quart = (f.quartier || '').toLowerCase();
        const ville = (f.ville || '').toLowerCase();
        const tech = (f.dernier_technicien || '').toLowerCase();
        if (!ref.includes(q) && !quart.includes(q) && !ville.includes(q) && !tech.includes(q)) return false;
      }
      if (filtreSaturation === 'dispo') {
        const dispo = f.ports_restants != null ? Number(f.ports_restants) : Math.max(0, (f.capacite_ports || 8) - (f.ports_occupes || 0));
        if (dispo <= 0) return false;
      }
      if (filtreSaturation === 'sature') {
        const dispo = f.ports_restants != null ? Number(f.ports_restants) : Math.max(0, (f.capacite_ports || 8) - (f.ports_occupes || 0));
        if (dispo > 0) return false;
      }
      return true;
    });
  }, [fats, recherche, filtreSaturation]);

  // Statistiques exactes basées sur les fiches d'intervention
  const stats = useMemo(() => {
    const total = fats.length;
    let totalOccupes = 0;
    let totalRestants = 0;
    let totalCapacite = 0;
    let avecPhoto = 0;
    let saturés = 0;

    fats.forEach((f) => {
      const cap = Number(f.capacite_ports || 8);
      const occ = Math.min(cap, Math.max(0, Number(f.ports_occupes ?? 0)));
      const rest = f.ports_restants != null ? Math.max(0, Number(f.ports_restants)) : Math.max(0, cap - occ);
      totalCapacite += cap;
      totalOccupes += occ;
      totalRestants += rest;
      if (f.photo_url) avecPhoto++;
      if (rest <= 0 || occ >= cap) saturés++;
    });

    const tauxSaturation = totalCapacite > 0 ? Math.round((totalOccupes / totalCapacite) * 100) : 0;

    return { total, totalOccupes, totalRestants, totalCapacite, avecPhoto, saturés, tauxSaturation };
  }, [fats]);

  // Initialisation Carte Leaflet
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    if (typeof window.L === 'undefined') {
      console.warn('Leaflet non disponible');
      return;
    }

    const L = window.L;
    // Centre Cotonou par défaut
    const map = L.map(mapContainerRef.current, {
      center: [6.3703, 2.3912],
      zoom: 13,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    }).addTo(map);

    markersGroupRef.current = L.layerGroup().addTo(map);
    searchGroupRef.current = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;

    // Clic sur la carte pour recherche de proximité
    map.on('click', (e) => {
      const { lat, lng } = e.latlng;
      setPointRecherche({ lat, lng });
    });

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Affichage des marqueurs FAT sur la carte
  useEffect(() => {
    const map = mapInstanceRef.current;
    const markersGroup = markersGroupRef.current;
    if (!map || !markersGroup || typeof window.L === 'undefined') return;

    const L = window.L;
    markersGroup.clearLayers();

    const bounds = L.latLngBounds([]);

    fatsFiltres.forEach((fat) => {
      const lat = Number(fat.latitude);
      const lng = Number(fat.longitude);
      if (!lat || !lng || isNaN(lat) || isNaN(lng)) return;

      bounds.extend([lat, lng]);

      const occ = fat.ports_occupes || 0;
      const cap = fat.capacite_ports || 8;
      const estSature = occ >= cap;

      const badgeColor = estSature ? '#ef4444' : '#10b981';
      const isSelected = fatSelectionne?.id === fat.id;

      const htmlIcon = `
        <div style="
          position: relative;
          width: ${isSelected ? '38px' : '32px'};
          height: ${isSelected ? '38px' : '32px'};
          border-radius: 50%;
          background: ${isSelected ? 'linear-gradient(135deg, #0B63F6, #00B4FF)' : 'linear-gradient(135deg, #7c3aed, #9333ea)'};
          border: 2.5px solid #ffffff;
          box-shadow: 0 4px 12px rgba(124, 58, 237, 0.45);
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: transform 0.15s ease;
        ">
          <svg width="${isSelected ? '20' : '16'}" height="${isSelected ? '20' : '16'}" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <rect x="2" y="2" width="20" height="8" rx="2" ry="2"/>
            <rect x="2" y="14" width="20" height="8" rx="2" ry="2"/>
            <line x1="6" y1="6" x2="6.01" y2="6"/>
            <line x1="6" y1="18" x2="6.01" y2="18"/>
          </svg>
          <span style="
            position: absolute;
            top: -5px;
            right: -5px;
            background: ${badgeColor};
            color: #ffffff;
            font-size: 10px;
            font-weight: 800;
            padding: 1px 4.5px;
            border-radius: 10px;
            border: 1.5px solid #ffffff;
            line-height: 1.2;
          ">${occ}/${cap}</span>
        </div>
      `;

      const customIcon = L.divIcon({
        className: 'custom-fat-marker',
        html: htmlIcon,
        iconSize: [isSelected ? 38 : 32, isSelected ? 38 : 32],
        iconAnchor: [isSelected ? 19 : 16, isSelected ? 19 : 16],
      });

      const marker = L.marker([lat, lng], { icon: customIcon });

      // Tooltip rapide au survol avec ports utilisés et restants exacts
      const restMap = fat.ports_restants != null ? Number(fat.ports_restants) : Math.max(0, cap - occ);
      const portsConnusTxt = Array.isArray(fat.ports_utilises_liste) && fat.ports_utilises_liste.length > 0
        ? `<br/><span style="color:#0369a1;font-size:10.5px;">Ports fiches : P${fat.ports_utilises_liste.join(', P')}</span>`
        : '';
      marker.bindTooltip(`
        <div style="font-family: system-ui; font-size: 11.5px; padding: 2px 4px;">
          <strong style="color: #7c3aed;">${fat.reference}</strong><br/>
          <span style="color: #475569;">${fat.quartier || 'Cotonou'}</span><br/>
          <span style="color: ${badgeColor}; font-weight: bold;">${occ} utilisé(s) • ${restMap} restant(s) (sur ${cap})</span>${portsConnusTxt}
        </div>
      `, { direction: 'top', offset: [0, -12] });

      marker.on('click', () => {
        setFatSelectionne(fat);
      });

      markersGroup.addLayer(marker);
    });

    if (bounds.isValid() && !pointRecherche) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
    }
  }, [fatsFiltres, fatSelectionne]);

  // Gestion du point de recherche de proximité
  useEffect(() => {
    const map = mapInstanceRef.current;
    const searchGroup = searchGroupRef.current;
    if (!map || !searchGroup || typeof window.L === 'undefined') return;

    const L = window.L;
    searchGroup.clearLayers();

    if (!pointRecherche) return;

    const { lat, lng } = pointRecherche;

    // Marqueur point cliqué
    const centerMarker = L.circleMarker([lat, lng], {
      radius: 8,
      fillColor: '#ef4444',
      color: '#ffffff',
      weight: 2.5,
      fillOpacity: 1,
    }).bindTooltip('Point de raccordement ciblé', { permanent: true, direction: 'top', offset: [0, -8] });

    // Cercle du rayon
    const circle = L.circle([lat, lng], {
      radius: rayonRecherche,
      color: '#0284c7',
      fillColor: '#38bdf8',
      fillOpacity: 0.15,
      weight: 2,
      dashArray: '4, 6',
    });

    searchGroup.addLayer(centerMarker);
    searchGroup.addLayer(circle);

    map.flyTo([lat, lng], 15, { duration: 0.6 });
  }, [pointRecherche, rayonRecherche]);

  const centrerSurFat = (fat) => {
    setFatSelectionne(fat);
    setEditionPortsOuverte(false);
    const map = mapInstanceRef.current;
    if (map && fat.latitude && fat.longitude) {
      map.flyTo([Number(fat.latitude), Number(fat.longitude)], 17, { duration: 0.8 });
    }
  };

  const ouvrirEditionPorts = (fat) => {
    const cap = Number(fat.capacite_ports || 8);
    const fichesSet = new Set(Array.isArray(fat.ports_utilises_liste) ? fat.ports_utilises_liste.map(Number) : []);
    let initLibres = [];
    if (Array.isArray(fat.ports_libres_liste) && fat.ports_libres_liste.length > 0) {
      initLibres = fat.ports_libres_liste.map(Number).filter((p) => !fichesSet.has(p));
    } else if (fat.ports_libres_explicite) {
      initLibres = [];
    } else {
      const rest = fat.ports_restants != null ? Number(fat.ports_restants) : Math.max(0, cap - Number(fat.ports_occupes || 0));
      const candidats = Array.from({ length: cap }, (_, i) => i + 1).filter((p) => !fichesSet.has(p));
      initLibres = candidats.slice(0, rest);
    }
    setPortsLibresEdition(initLibres);
    setEditionPortsOuverte(true);
  };

  const basculerPortLibreEdition = (num, estFiche) => {
    if (estFiche) return;
    setPortsLibresEdition((prev) =>
      prev.includes(num) ? prev.filter((p) => p !== num) : [...prev, num].sort((a, b) => a - b)
    );
  };

  const enregistrerPortsConsole = async () => {
    if (!fatSelectionne) return;
    setSauvegardePorts(true);
    try {
      const res = await api.post('/fats/maj-ports', {
        reference: fatSelectionne.reference,
        capacite_ports: Number(fatSelectionne.capacite_ports || 8),
        ports_libres_liste: portsLibresEdition,
      });
      if (res?.fat) {
        setFatSelectionne(res.fat);
        setFats((prev) => prev.map((x) => (x.reference === res.fat.reference ? res.fat : x)));
      } else {
        await chargerFats();
      }
      setEditionPortsOuverte(false);
      afficherToast('✓ Ports du boîtier FAT enregistrés (les ports non cochés sont marqués utilisés)');
    } catch (err) {
      alert(err?.message || 'Erreur lors de la mise à jour des ports FAT.');
    } finally {
      setSauvegardePorts(false);
    }
  };

  const copierCoordonnees = (lat, lng) => {
    navigator.clipboard.writeText(`${lat}, ${lng}`);
    afficherToast('✓ Coordonnées GPS copiées dans le presse-papier');
  };

  return (
    <div className="space-y-4">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-6 right-6 z-[99999] bg-slate-900 text-white text-xs font-semibold px-4 py-2.5 rounded-xl shadow-2xl border border-slate-700 animate-fade-in flex items-center gap-2">
          <span>{toastMessage}</span>
        </div>
      )}

      {/* En-tête de la page */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-800 border border-purple-200">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/></svg>
              SIG Télécom
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Référentiel & Carte des Boîtiers FAT
            </h1>
          </div>
          <p className="text-xs text-slate-500">
            Inventaire géoréférencé et cartographie exclusive de tous les points de raccordement optique (FAT / PBO), état de saturation des ports et photos HD.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Bouton variante="secondaire" onClick={chargerFats} disabled={chargement}>
            {chargement ? 'Actualisation…' : 'Rafraîchir'}
          </Bouton>
        </div>
      </div>

      {/* Barre de métriques rapides */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Total Boîtiers FAT</div>
          <div className="mt-1 text-2xl font-black text-purple-700">{stats.total}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Synchronisés aux fiches</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Ports Utilisés</div>
          <div className="mt-1 text-2xl font-black text-sky-700">{stats.totalOccupes} <span className="text-xs font-normal text-slate-400">/ {stats.totalCapacite}</span></div>
          <div className="text-[11px] text-slate-400 mt-0.5">Occupation : {stats.tauxSaturation}%</div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-emerald-800 uppercase tracking-wider">Ports Restants Libres</div>
          <div className="mt-1 text-2xl font-black text-emerald-700">{stats.totalRestants}</div>
          <div className="text-[11px] text-emerald-600 mt-0.5">Disponibles pour raccordement</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">FATs Saturés (0 restant)</div>
          <div className="mt-1 text-2xl font-black text-rose-600">{stats.saturés}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Nécessitent extension</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Photos HD Disponibles</div>
          <div className="mt-1 text-2xl font-black text-emerald-600">{stats.avecPhoto}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Garantie visuelle terrain</div>
        </div>
      </div>

      {/* Barre de filtres & recherche */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[280px]">
          <div className="relative flex-1 min-w-[200px]">
            <input
              type="text"
              placeholder="Rechercher par référence (ex: FAT-03), quartier, adresse…"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50/50 px-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 outline-none focus:border-purple-500 focus:bg-white"
            />
            {recherche && (
              <button
                type="button"
                onClick={() => setRecherche('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
              >
                &times;
              </button>
            )}
          </div>

          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => setFiltreSaturation('tous')}
              className={`rounded-md px-2.5 py-1 text-xs font-bold transition-all ${
                filtreSaturation === 'tous' ? 'bg-white text-purple-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tous ({fats.length})
            </button>
            <button
              type="button"
              onClick={() => setFiltreSaturation('dispo')}
              className={`rounded-md px-2.5 py-1 text-xs font-bold transition-all ${
                filtreSaturation === 'dispo' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Disponibles
            </button>
            <button
              type="button"
              onClick={() => setFiltreSaturation('sature')}
              className={`rounded-md px-2.5 py-1 text-xs font-bold transition-all ${
                filtreSaturation === 'sature' ? 'bg-white text-rose-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Saturés ({stats.saturés})
            </button>
          </div>
        </div>

        {pointRecherche && (
          <div className="flex items-center gap-2 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1 text-xs text-sky-900">
            <span>Rayon :</span>
            <select
              value={rayonRecherche}
              onChange={(e) => setRayonRecherche(Number(e.target.value))}
              className="bg-white border border-sky-300 rounded px-1.5 py-0.5 text-xs font-semibold"
            >
              <option value="100">100 m</option>
              <option value="200">200 m</option>
              <option value="300">300 m</option>
              <option value="500">500 m</option>
              <option value="1000">1 km</option>
            </select>
            <button
              type="button"
              onClick={() => setPointRecherche(null)}
              className="text-sky-600 hover:text-sky-800 font-bold ml-1"
            >
              Effacer rayon
            </button>
          </div>
        )}
      </div>

      {/* Contenu principal : Double vue Liste / Carte */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-[680px]">
        {/* Volet Gauche : Liste des FATs */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white shadow-xs flex flex-col h-full overflow-hidden">
          <div className="p-3 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800">
              Liste des Boîtiers FAT ({fatsFiltres.length})
            </span>
            <span className="text-[11px] text-slate-400">
              Cliquez pour centrer sur la carte
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {chargement ? (
              <div className="p-8 text-center text-xs text-slate-400">Chargement du référentiel des boîtiers FAT…</div>
            ) : fatsFiltres.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">Aucun boîtier FAT ne correspond à votre recherche.</div>
            ) : (
              fatsFiltres.map((fat) => {
                const isSelected = fatSelectionne?.id === fat.id;
                const cap = Number(fat.capacite_ports || 8);
                const occ = Math.min(cap, Math.max(0, Number(fat.ports_occupes ?? 0)));
                const dispo = fat.ports_restants != null ? Math.max(0, Number(fat.ports_restants)) : Math.max(0, cap - occ);
                const estSature = dispo <= 0 || occ >= cap;
                const photoSrc = resolvePhotoUrl(fat.photo_url);
                const portsUtilises = Array.isArray(fat.ports_utilises_liste) ? fat.ports_utilises_liste : [];
                const portsLibres = Array.isArray(fat.ports_libres_liste) ? fat.ports_libres_liste : [];
                const nbAutres = Number(fat.nb_autres_occupes || 0);

                return (
                  <div
                    key={fat.id}
                    onClick={() => centrerSurFat(fat)}
                    className={`p-3.5 cursor-pointer transition-colors ${
                      isSelected ? 'bg-purple-50/80 border-l-4 border-purple-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-bold text-sm text-purple-900 truncate">
                            {fat.reference}
                          </span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-900">
                            {occ} utilisé{occ > 1 ? 's' : ''}
                          </span>
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            estSature ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                          }`}>
                            {dispo} restant{dispo > 1 ? 's' : ''} / {cap}
                          </span>
                        </div>

                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
                          {portsUtilises.length > 0 && (
                            <span className="font-semibold text-sky-800">
                              Utilisé (fiche) : {portsUtilises.map((p) => `P${p}`).join(', ')}
                            </span>
                          )}
                          {nbAutres > 0 && (
                            <span className="font-semibold text-amber-700">
                              +{nbAutres} autre{nbAutres > 1 ? 's' : ''} occupé{nbAutres > 1 ? 's' : ''}
                            </span>
                          )}
                          {portsLibres.length > 0 && (
                            <span className="font-semibold text-emerald-700">
                              Libres : {portsLibres.map((p) => `P${p}`).join(', ')}
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-slate-600 truncate mt-1">
                          📍 {fat.quartier || 'Cotonou'}
                        </p>

                        <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono mt-1">
                          <span>{Number(fat.latitude).toFixed(5)}, {Number(fat.longitude).toFixed(5)}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              copierCoordonnees(fat.latitude, fat.longitude);
                            }}
                            className="text-purple-600 hover:text-purple-800 underline font-sans text-[10px]"
                          >
                            Copier GPS
                          </button>
                        </div>
                      </div>

                      {/* Photo Thumbnail */}
                      {photoSrc ? (
                        <div
                          className="w-14 h-14 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden flex-shrink-0 cursor-pointer group relative"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPhotoEnGrand({ url: photoSrc, titre: `Boîtier ${fat.reference}` });
                          }}
                        >
                          <img
                            src={photoSrc}
                            alt={fat.reference}
                            className="w-full h-full object-cover group-hover:scale-110 transition-transform"
                          />
                          <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-[10px] font-bold">
                            HD
                          </div>
                        </div>
                      ) : (
                        <div className="w-14 h-14 rounded-lg bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center flex-shrink-0 text-[10px] text-slate-400 text-center leading-tight">
                          Sans photo
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Volet Droit : Carte Interactive SIG des FAT */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden relative flex flex-col h-full">
          {/* Carte */}
          <div ref={mapContainerRef} className="w-full h-full z-10" />

          {/* Fiche flottante du FAT sélectionné */}
          {fatSelectionne && (
            <div className="absolute bottom-4 left-4 right-4 z-20 max-w-md bg-white/95 backdrop-blur-md rounded-2xl border border-purple-200 shadow-2xl p-4 animate-fade-in">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-black text-lg text-purple-950">
                      {fatSelectionne.reference}
                    </span>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-900">
                      {fatSelectionne.ports_occupes || 0} utilisé(s)
                    </span>
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      (fatSelectionne.ports_restants ?? ((fatSelectionne.capacite_ports || 8) - (fatSelectionne.ports_occupes || 0))) <= 0
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}>
                      {fatSelectionne.ports_restants ?? Math.max(0, (fatSelectionne.capacite_ports || 8) - (fatSelectionne.ports_occupes || 0))} restant(s) / {fatSelectionne.capacite_ports || 8}
                    </span>
                  </div>

                  {/* Grille visuelle claire des ports P1..P8 : Utilisé (fiche) vs Occupé (non coché) vs Libre */}
                  {(() => {
                    const cap = Number(fatSelectionne.capacite_ports || 8);
                    const occ = Number(fatSelectionne.ports_occupes || 0);
                    const rest = fatSelectionne.ports_restants != null ? Number(fatSelectionne.ports_restants) : Math.max(0, cap - occ);
                    const fichesArr = Array.isArray(fatSelectionne.ports_utilises_liste) ? fatSelectionne.ports_utilises_liste : [];
                    const detailsMap = new Map((fatSelectionne.ports_utilises_details || []).map((d) => [Number(d.port), d]));
                    const autresOccupesArr = Array.isArray(fatSelectionne.ports_autres_occupes_liste) ? fatSelectionne.ports_autres_occupes_liste : [];
                    const libresArr = Array.isArray(fatSelectionne.ports_libres_liste) ? fatSelectionne.ports_libres_liste : [];
                    const nbAutres = Number(fatSelectionne.nb_autres_occupes || 0);
                    const modePrecis = Boolean(fatSelectionne.ports_libres_explicite) || nbAutres === 0;

                    if (editionPortsOuverte) {
                      return (
                        <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5 space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-slate-800">
                              Cochez les ports encore LIBRES (les non cochés = utilisés) :
                            </span>
                            <span className="font-bold text-emerald-700">
                              {portsLibresEdition.length} libre(s) / {cap - portsLibresEdition.length} utilisé(s)
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {Array.from({ length: cap }, (_, idx) => {
                              const num = idx + 1;
                              const estFiche = fichesArr.includes(num);
                              const estCocheLibre = !estFiche && portsLibresEdition.includes(num);
                              return (
                                <button
                                  key={num}
                                  type="button"
                                  disabled={estFiche}
                                  onClick={() => basculerPortLibreEdition(num, estFiche)}
                                  className={`inline-flex h-7 px-2 items-center justify-center rounded-lg text-[11px] font-extrabold border transition-all cursor-pointer ${
                                    estFiche
                                      ? 'bg-sky-700 text-white border-sky-800 cursor-not-allowed'
                                      : estCocheLibre
                                      ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                                      : 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
                                  }`}
                                  title={estFiche ? `Port P${num} déjà attribué sur une fiche ChapTech` : (estCocheLibre ? `Port P${num} coché libre` : `Port P${num} non coché (utilisé)`)}
                                >
                                  {estFiche ? `P${num} (Fiche)` : (estCocheLibre ? `✓ P${num}` : `P${num}`)}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={sauvegardePorts}
                              onClick={enregistrerPortsConsole}
                              className="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {sauvegardePorts ? 'Enregistrement...' : 'Enregistrer les ports'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditionPortsOuverte(false)}
                              className="rounded-lg bg-white border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Annuler
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div className="mt-2 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {Array.from({ length: cap }, (_, idx) => {
                            const num = idx + 1;
                            const estFiche = fichesArr.includes(num);
                            const det = detailsMap.get(num);
                            const estAutreOccupe = !estFiche && autresOccupesArr.includes(num);
                            const estLibreExact = !estFiche && !estAutreOccupe && (libresArr.includes(num) || (modePrecis && nbAutres === 0));

                            let cls = 'bg-slate-100 text-slate-600 border-slate-300';
                            let title = `Port P${num} : état non précisé individuellement (${occ} utilisé(s), ${rest} libre(s))`;
                            if (estFiche) {
                              cls = 'bg-sky-700 text-white border-sky-800';
                              title = `Port P${num} : utilisé par ChapTech${det?.client_nom ? ` (${det.client_nom})` : ''}`;
                            } else if (estAutreOccupe) {
                              cls = 'bg-amber-500 text-white border-amber-600';
                              title = `Port P${num} : déjà occupé sur le boîtier (non coché libre)`;
                            } else if (estLibreExact) {
                              cls = 'bg-emerald-100 text-emerald-900 border-emerald-300';
                              title = `Port P${num} : libre / disponible`;
                            }

                            return (
                              <span
                                key={num}
                                title={title}
                                className={`inline-flex h-6 w-8 items-center justify-center rounded text-[10px] font-extrabold border ${cls}`}
                              >
                                P{num}
                              </span>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                          <div className="flex flex-wrap items-center gap-2 text-slate-600">
                            <span className="inline-flex items-center gap-1">
                              <span className="h-2.5 w-2.5 rounded-xs bg-sky-700 inline-block" /> Utilisé fiche ({fichesArr.length})
                            </span>
                            {(autresOccupesArr.length > 0 || nbAutres > 0) && (
                              <span className="inline-flex items-center gap-1">
                                <span className="h-2.5 w-2.5 rounded-xs bg-amber-500 inline-block" /> Autre occupé ({autresOccupesArr.length || nbAutres})
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1">
                              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-400 inline-block" /> Libre ({rest})
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => ouvrirEditionPorts(fatSelectionne)}
                            className="text-[10.5px] font-bold text-purple-700 hover:text-purple-900 underline cursor-pointer"
                          >
                            Cocher les ports libres
                          </button>
                        </div>

                        {!modePrecis && nbAutres > 0 && (
                          <p className="text-[10.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-1">
                            Port ChapTech : {fichesArr.map((p) => `P${p}`).join(', ') || '-'} • +{nbAutres} autre(s) déjà occupé(s) • {rest} restant(s). Les ports gris sont à cocher pour connaître les {rest} numéros libres exacts.
                          </p>
                        )}
                      </div>
                    );
                  })()}

                  <p className="text-xs text-slate-700 mt-1 font-medium">
                    📍 {fatSelectionne.quartier || 'Zone de raccordement'} — {fatSelectionne.ville || 'Cotonou'}
                  </p>

                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Équipe : <strong>{fatSelectionne.derniere_equipe || 'TELECOM BTP Services'}</strong> • Tech : {fatSelectionne.dernier_technicien || 'Équipe terrain'}
                  </p>

                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copierCoordonnees(fatSelectionne.latitude, fatSelectionne.longitude)}
                      className="px-2.5 py-1 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors cursor-pointer"
                    >
                      Copier GPS
                    </button>
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${fatSelectionne.latitude},${fatSelectionne.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1"
                    >
                      Google Maps ↗
                    </a>
                  </div>
                </div>

                {/* Photo du FAT sélectionné */}
                {resolvePhotoUrl(fatSelectionne.photo_url) ? (
                  <div
                    className="w-20 h-20 rounded-xl bg-slate-100 border border-purple-200 overflow-hidden flex-shrink-0 cursor-pointer shadow-sm relative group"
                    onClick={() => setPhotoEnGrand({ url: resolvePhotoUrl(fatSelectionne.photo_url), titre: `Boîtier ${fatSelectionne.reference}` })}
                  >
                    <img
                      src={resolvePhotoUrl(fatSelectionne.photo_url)}
                      alt={fatSelectionne.reference}
                      className="w-full h-full object-cover group-hover:scale-110 transition-transform"
                    />
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-bold">
                      Zoom HD
                    </div>
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={() => setFatSelectionne(null)}
                  className="text-slate-400 hover:text-slate-600 font-bold text-lg leading-none"
                >
                  &times;
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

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
