import { useState, useEffect } from 'react';
import { api } from '../api.js';
import { Badge, Bouton } from './ui.jsx';

export default function FicheDossierModal({ dossierId, initialDossier, onClose, onDossierUpdated }) {
  const [dossier, setDossier] = useState(initialDossier || null);
  const [chargement, setChargement] = useState(!initialDossier?.photos);
  const [erreur, setErreur] = useState(null);

  // Formulaire "Demander une correction"
  const [modeCorrection, setModeCorrection] = useState(false);
  const [motifCorrection, setMotifCorrection] = useState('');
  const [envoiCorrection, setEnvoiCorrection] = useState(false);
  const [succesCorrection, setSuccesCorrection] = useState(null);
  const [photoEnGrand, setPhotoEnGrand] = useState(null);

  function getPhotoSrc(p) {
    if (!p) return '';
    const raw = p.fichier || p.url || '';
    if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
    if (raw.startsWith('/storage/')) return `https://chaptech.fibretrack.mantota.com${raw}`;
    if (raw.startsWith('uploads/')) return `https://fibretrack.mantota.com/api/${raw}`;
    return `https://fibretrack.mantota.com/api/uploads/photos/${dossierId}/${raw}`;
  }

  useEffect(() => {
    if (!dossierId) return;
    let actif = true;
    async function chargerDetails() {
      try {
        setChargement(true);
        const data = await api.get(`/interventions/${dossierId}`);
        if (actif) {
          setDossier(data);
        }
      } catch (err) {
        if (actif) {
          // Si l'endpoint détaillé échoue, garder le dossier initial s'il existe
          if (!initialDossier) {
            setErreur(err?.message || "Impossible de charger les détails du dossier.");
          }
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

  // Extraction propre du nom client
  const nomClient = typeof d.client_nom === 'object' && d.client_nom !== null
    ? (d.client_nom.nom || d.client_nom.client_nom || 'Client')
    : (d.client_nom || d.nom_client || d.nom_dossier || `Dossier #${dossierId.slice(0, 8)}`);

  const tel = d.client_tel || d.telephone_ligne || d.mobile || '';

  // Matériel posé (array ou objet)
  let materielList = [];
  if (d.materiel_pose) {
    if (Array.isArray(d.materiel_pose)) {
      materielList = d.materiel_pose;
    } else if (typeof d.materiel_pose === 'object') {
      materielList = Object.entries(d.materiel_pose)
        .filter(([_, qte]) => Number(qte) > 0)
        .map(([cle, qte]) => ({ article: cle.toUpperCase().replace('_', ' '), quantite: qte }));
    }
  }

  // Soumission de la demande de correction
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
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-3xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden my-8 max-h-[90vh] flex flex-col">
        {/* En-tête */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50/80">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-bold text-slate-400">#{dossierId.slice(0, 8)}</span>
              <Badge valeur={d.statut || d.statut_distribution} />
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-slate-200 text-slate-700">
                Lecture seule
              </span>
            </div>
            <h2 className="text-lg font-bold text-slate-900 mt-1">
              {nomClient}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition cursor-pointer"
            title="Fermer"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        {/* Corps défilable */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1 text-sm text-slate-700">
          {/* Notification succès */}
          {succesCorrection && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-800 flex items-center gap-2">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
              <span>{succesCorrection}</span>
            </div>
          )}

          {/* Bannière alerte si statut === 'a_corriger' */}
          {(d.statut === 'a_corriger' || d.motif_correction) && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 space-y-1">
              <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider text-amber-800">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
                <span>Dossier renvoyé pour correction</span>
              </div>
              <p className="text-xs font-medium">
                <strong>Motif spécifié :</strong> {d.motif_correction || d.motif_non_traite || d.notes || "Vérifications requises par la supervision"}
              </p>
            </div>
          )}

          {/* Formulaire repliable : Demander une correction */}
          {modeCorrection && (
            <form onSubmit={soumettreDemandeCorrection} className="rounded-xl border-2 border-amber-400 bg-amber-50/50 p-4 space-y-3">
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
                Précisez les anomalies détectées (ex: photo du PTO floue, puissance optique hors normes, matériel non listé). Le dossier réapparaîtra chez le technicien avec ce motif.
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

          {/* 1. Informations Client & Ligne */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
            <h3 className="font-bold text-xs uppercase tracking-wider text-slate-500">
              1. Informations Client & Ligne
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <span className="text-slate-400 block text-[11px]">Nom client :</span>
                <span className="font-semibold text-slate-900">{nomClient}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Téléphone :</span>
                {tel ? (
                  <a href={`tel:${tel}`} className="font-mono font-semibold text-sky-700 hover:underline">{tel}</a>
                ) : (
                  <span className="italic text-slate-400">Non renseigné</span>
                )}
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Adresse / Zone :</span>
                <span className="font-medium text-slate-800">{d.adresse || d.adresse_zone || 'Bénin'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Référence FAT :</span>
                <span className="font-mono font-bold text-amber-800">{d.fat_ref || 'Non renseigné'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Port FAT :</span>
                <span className="font-mono font-medium text-slate-800">{d.port ?? d.port_disponible ?? 'Auto'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">MSAN / OLT :</span>
                <span className="font-mono font-medium text-slate-800">{d.msan || 'Standard'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Offre souscrite :</span>
                <span className="font-semibold text-slate-800">{d.offre_souscrite || 'Fibre Pro'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Type de câble :</span>
                <span className="font-medium text-slate-800">{d.type_cable || 'Fibre 1FO'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Ville :</span>
                <span className="font-medium text-slate-800">{d.ville?.nom || 'Cotonou'}</span>
              </div>
            </div>
          </div>

          {/* 2. Équipe & Dispatching */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
            <h3 className="font-bold text-xs uppercase tracking-wider text-slate-500">
              2. Équipe & Affectation
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <span className="text-slate-400 block text-[11px]">Équipe assignée :</span>
                <span className="font-bold text-sky-800">{d.equipe?.nom || 'Non assignée'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Chef / Technicien :</span>
                <span className="font-semibold text-slate-800">{d.chef_nom || d.nom_technicien || 'Rodolpho'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Date de tournée :</span>
                <span className="font-medium text-slate-800">{d.date_dossier || (d.date ? String(d.date).slice(0, 10) : 'Aujourd\'hui')}</span>
              </div>
            </div>
          </div>

          {/* 3. Mesures Techniques & Optiques */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
            <h3 className="font-bold text-xs uppercase tracking-wider text-slate-500">
              3. Mesures Optiques & Câblage
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg bg-white p-2.5 border border-slate-200">
                <span className="text-slate-400 block text-[10px] uppercase font-bold">Puissance FAT</span>
                <span className="font-mono font-bold text-emerald-700 text-sm">
                  {d.puissance_fat_dbm != null ? `${d.puissance_fat_dbm} dBm` : '—'}
                </span>
              </div>
              <div className="rounded-lg bg-white p-2.5 border border-slate-200">
                <span className="text-slate-400 block text-[10px] uppercase font-bold">Puissance PTO</span>
                <span className="font-mono font-bold text-emerald-700 text-sm">
                  {d.puissance_pto_dbm != null ? `${d.puissance_pto_dbm} dBm` : '—'}
                </span>
              </div>
              <div className="rounded-lg bg-white p-2.5 border border-slate-200">
                <span className="text-slate-400 block text-[10px] uppercase font-bold">Linéaire câble</span>
                <span className="font-mono font-bold text-slate-800 text-sm">
                  {d.lineaire_m != null ? `${d.lineaire_m} m` : '—'}
                </span>
              </div>
              <div className="rounded-lg bg-white p-2.5 border border-slate-200">
                <span className="text-slate-400 block text-[10px] uppercase font-bold">Poteaux</span>
                <span className="font-medium text-slate-800 text-xs">
                  {d.nb_poteaux_traverses ?? 0} trav. / {d.nb_poteaux_implantes ?? 0} impl.
                </span>
              </div>
            </div>

            {/* Débits & Numéros de série */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs pt-2">
              <div>
                <span className="text-slate-400 block text-[11px]">S/N ONT :</span>
                <span className="font-mono font-semibold text-slate-800">{d.ont_sn || d.sn || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Adresse MAC :</span>
                <span className="font-mono font-semibold text-slate-800">{d.mac || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Débits mesurés :</span>
                <span className="font-medium text-slate-800">
                  {d.debit_descendant ? `↓ ${d.debit_descendant} Mb/s` : '—'} {d.debit_montant ? `↑ ${d.debit_montant} Mb/s` : ''}
                </span>
              </div>
            </div>
          </div>

          {/* 4. Matériel Posé */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
            <h3 className="font-bold text-xs uppercase tracking-wider text-slate-500">
              4. Matériel Posé sur le Chantier
            </h3>
            {materielList.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {materielList.map((m, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white border border-slate-200 font-medium text-xs text-slate-800 shadow-2xs"
                  >
                    <span>{m.article || m.designation || 'Article'} :</span>
                    <strong className="text-sky-700 font-mono">{m.quantite}</strong>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs italic text-slate-400">Aucun matériel déclaré pour l&apos;instant.</p>
            )}
          </div>

          {/* 5. Photos & Preuves de Chantier */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
            <h3 className="font-bold text-xs uppercase tracking-wider text-slate-500">
              5. Photos & Points Géolocalisés
            </h3>
            {d.photos && d.photos.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {d.photos.map((p, idx) => {
                  const src = getPhotoSrc(p);
                  return (
                    <div
                      key={idx}
                      onClick={() => setPhotoEnGrand({ ...p, fullSrc: src })}
                      className="group relative rounded-lg border border-slate-200 bg-white overflow-hidden shadow-2xs cursor-pointer hover:border-sky-500 hover:ring-2 hover:ring-sky-200 transition-all"
                    >
                      <img
                        src={src}
                        alt={p.type || `Photo ${idx + 1}`}
                        className="w-full h-24 object-cover group-hover:scale-105 transition-transform"
                        onError={(e) => {
                          if (!e.target.dataset.triedFallback) {
                            e.target.dataset.triedFallback = '1';
                            e.target.src = p.fichier || p.url;
                          }
                        }}
                      />
                      <div className="p-1.5 text-[10px] font-semibold text-slate-700 truncate bg-white flex items-center justify-between">
                        <span className="truncate">{p.type || p.nom || `Photo ${idx + 1}`}</span>
                        <span className="text-[9px] text-sky-600 font-bold ml-1">Zoom</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs italic text-slate-400">Aucune photo enregistrée sur ce chantier.</p>
            )}

            {/* Points GPS */}
            {d.pointsGps && d.pointsGps.length > 0 && (
              <div className="pt-2">
                <span className="text-[11px] font-bold text-slate-500 block mb-1">
                  Tracé GPS ({d.pointsGps.length} points géolocalisés) :
                </span>
                <div className="flex flex-wrap gap-2">
                  {d.pointsGps.map((pt, idx) => (
                    <a
                      key={idx}
                      href={`https://www.google.com/maps?q=${pt.lat},${pt.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-200 text-[11px] text-slate-700 hover:text-sky-700 font-mono transition"
                    >
                      <span>📍</span>
                      <span>{pt.type || `P${idx + 1}`} : {Number(pt.lat).toFixed(5)}, {Number(pt.lng).toFixed(5)}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Bouton vers la cartographie SIG */}
            <div className="pt-3 mt-1 flex items-center justify-between border-t border-slate-200/80">
              <span className="text-xs text-slate-500">
                {(d.pointsGps?.length || 0)} point(s) GPS &bull; {(d.photos?.length || 0)} photo(s)
              </span>
              <a
                href={`/cartographie?dossierId=${dossierId}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 border border-sky-200 text-xs font-bold transition shadow-2xs"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>
                <span>Visualiser le tracé sur la carte SIG &rarr;</span>
              </a>
            </div>
          </div>

          {/* 6. Notes libres */}
          {d.notes && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-1 text-xs">
              <span className="font-bold text-slate-500 uppercase tracking-wider text-[11px] block">
                Remarques / Notes du dossier
              </span>
              <p className="whitespace-pre-line text-slate-700">{d.notes}</p>
            </div>
          )}
        </div>

        {/* Pied de modal avec bouton Demander une correction */}
        <div className="border-t border-slate-200 px-6 py-3.5 bg-slate-50 flex items-center justify-between gap-3">
          <Bouton variante="neutre" type="button" onClick={onClose}>
            Fermer
          </Bouton>

          <div className="flex items-center gap-2">
            {!modeCorrection && (
              <button
                type="button"
                onClick={() => setModeCorrection(true)}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs transition shadow-xs cursor-pointer inline-flex items-center gap-1.5"
                title="Renvoyer ce dossier chez le technicien avec un motif"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                <span>Demander une correction</span>
              </button>
            )}
          </div>
        </div>
        {/* Lightbox Zoom Photo */}
        {photoEnGrand && (
          <div 
            className="fixed inset-0 z-[99999] bg-slate-950/85 backdrop-blur-sm flex flex-col items-center justify-center p-4"
            onClick={() => setPhotoEnGrand(null)}
          >
            <div 
              className="relative max-w-4xl max-h-[85vh] bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-4 py-2.5 bg-slate-950/90 border-b border-slate-800 text-white">
                <span className="text-xs font-bold tracking-wide truncate">
                  {photoEnGrand.nom || photoEnGrand.type || 'Photo Chantier'}
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href={photoEnGrand.fullSrc}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-[11px] font-semibold text-white transition inline-flex items-center gap-1"
                  >
                    <span>Ouvrir HD</span>
                    <span>&rarr;</span>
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

              <div className="p-2 flex items-center justify-center bg-black/40 overflow-auto">
                <img
                  src={photoEnGrand.fullSrc}
                  alt="Agrandissement"
                  className="max-h-[75vh] w-auto max-w-full object-contain rounded-lg shadow-lg"
                />
              </div>

              {photoEnGrand.lat != null && photoEnGrand.lng != null && (
                <div className="px-4 py-2 bg-slate-950/90 border-t border-slate-800 text-[11px] text-slate-300 flex items-center gap-2">
                  <span className="text-sky-400 font-bold">📍 Coordonnées GPS :</span>
                  <span>{photoEnGrand.lat.toFixed(6)}, {photoEnGrand.lng.toFixed(6)}</span>
                  {photoEnGrand.precision_m && <span>(±{Math.round(photoEnGrand.precision_m)}m)</span>}
                  {photoEnGrand.horodatage && <span className="text-slate-500 ml-auto">{photoEnGrand.horodatage}</span>}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
