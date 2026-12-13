import { useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { api } from '../api.js';
import { Bouton, Champ, Select, Tableau, useCharge } from '../components/ui.jsx';
import { imprimerBilanPoteaux } from '../lib/rapportPdf.js';

function Carte({ label, valeur, sousTitre }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">{valeur}</p>
      {sousTitre && <p className="mt-0.5 text-xs text-slate-400">{sousTitre}</p>}
    </div>
  );
}

export default function Poteaux() {
  const [searchParams] = useSearchParams();
  const [debut, setDebut] = useState('');
  const [fin, setFin] = useState('');
  const [equipe, setEquipe] = useState(searchParams.get('equipe') || '');
  const [erreurExport, setErreurExport] = useState(null);
  const [export_, setExport] = useState(false);
  const [modalGps, setModalGps] = useState(null);
  const [modalPhotos, setModalPhotos] = useState(null);
  const [photoAgrandie, setPhotoAgrandie] = useState(null);

  const periode = new URLSearchParams();
  if (debut) periode.set('debut', debut);
  if (fin) periode.set('fin', fin);

  const poteaux = useCharge(
    () => api.get(`/poteaux?${periode}`),
    [debut, fin],
  );

  const lignes = poteaux.data?.lignes ?? [];

  // La conformité ne peut pas lister les équipes (route admin) :
  // on les déduit des fiches reçues.
  const equipes = useMemo(() => {
    const vues = new Map();
    lignes.forEach((l) => l.equipe_id && vues.set(l.equipe_id, l.equipe ?? `Équipe ${l.equipe_id}`));
    return [...vues].sort((a, b) => a[1].localeCompare(b[1]));
  }, [lignes]);

  const visibles = equipe ? lignes.filter((l) => String(l.equipe_id) === equipe) : lignes;
  const total = (cle) => visibles.reduce((somme, l) => somme + l[cle], 0);

  const dateInvalide = debut && fin && fin < debut;

  function filtreAujourdhui() {
    const today = new Date().toISOString().slice(0, 10);
    setDebut(today);
    setFin(today);
  }

  function filtreCeMois() {
    const now = new Date();
    const premier = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
    const aujourdhui = now.toISOString().slice(0, 10);
    setDebut(premier);
    setFin(aujourdhui);
  }

  function filtreTout() {
    setDebut('');
    setFin('');
  }

  async function exporter() {
    setErreurExport(null);
    setExport(true);
    try {
      const params = new URLSearchParams(periode);
      if (equipe) params.set('equipe', equipe);
      await api.telecharger(`/poteaux/export?${params}`, 'poteaux.csv');
    } catch (e) {
      setErreurExport(e.message);
    }
    setExport(false);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-1">
            <Link to="/supervision" className="hover:text-sky-700 transition-colors">
              &larr; Tableau de bord Supervision
            </Link>
            <span>&bull;</span>
            <Link to="/epi" className="hover:text-sky-700 transition-colors">
              Contrôle EPI du jour
            </Link>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Conformité — Suivi des Poteaux</h1>
          <p className="text-xs text-slate-500">
            Audit et conformité des poteaux implantés, armés et traversés sur le réseau télécom
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Bouton
            variant="secondaire"
            onClick={() => {
              const eqNom = equipe ? (equipes.find(([id]) => String(id) === equipe)?.[1] || `Équipe #${equipe}`) : 'Toutes les équipes (Cumul)';
              imprimerBilanPoteaux(visibles, { equipeNom: eqNom, debut, fin });
            }}
            disabled={visibles.length === 0}
            className="flex items-center gap-1.5"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
              <line x1="16" y1="13" x2="8" y2="13"/>
              <line x1="16" y1="17" x2="8" y2="17"/>
              <polyline points="10 9 9 9 8 9"/>
            </svg>
            Télécharger Bilan Conformité (PDF)
          </Bouton>

          <Bouton onClick={exporter} disabled={export_ || dateInvalide}>
            {export_ ? 'Export en cours…' : 'Télécharger l’audit (Excel / CSV)'}
          </Bouton>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <Champ label="Date début" type="date" value={debut} onChange={(e) => setDebut(e.target.value)} />
        <Champ label="Date fin" type="date" value={fin} onChange={(e) => setFin(e.target.value)} />
        <Select label="Équipe terrain" value={equipe} onChange={(e) => setEquipe(e.target.value)}>
          <option value="">Toutes les équipes</option>
          {equipes.map(([id, nom]) => <option key={id} value={id}>{nom}</option>)}
        </Select>

        <div className="flex items-center gap-1.5 pb-1">
          <button
            type="button"
            onClick={filtreAujourdhui}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Aujourd'hui
          </button>
          <button
            type="button"
            onClick={filtreCeMois}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Ce mois
          </button>
          <button
            type="button"
            onClick={filtreTout}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Toutes dates
          </button>
        </div>
      </div>

      {dateInvalide && <p className="text-sm font-medium text-rose-600">La date de fin précède la date de début.</p>}
      {erreurExport && <p className="text-sm font-medium text-rose-600">{erreurExport}</p>}
      {poteaux.erreur && <p className="text-sm font-medium text-rose-600">{poteaux.erreur.message}</p>}
      {poteaux.chargement && <p className="text-slate-500">Chargement des données de conformité…</p>}

      {poteaux.data && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Carte label="Total Poteaux Implantés" valeur={total('implantes')} sousTitre="Créations de nouveaux supports" />
            <Carte label="Total Poteaux Armés" valeur={total('armes')} sousTitre="Armements SBEE posés" />
            <Carte label="Total Poteaux Traversés" valeur={total('traverses')} sousTitre="Passages aériens" />
          </div>

          <Tableau
            lignes={visibles}
            vide="Aucun poteau enregistré sur cette sélection."
            colonnes={[
              { cle: 'date', label: 'Date', rendu: (l) => (
                <span className="font-mono text-xs font-semibold text-slate-700">{l.date ?? '—'}</span>
              )},
              { cle: 'client_nom', label: 'Client', rendu: (l) => (
                <div>
                  <p className="font-semibold text-slate-900">
                    {typeof l.client_nom === 'object' ? (l.client_nom?.nom || l.client_nom?.client || '—') : (l.client_nom || '—')}
                  </p>
                  <p className="text-xs text-slate-500">
                    {typeof l.client_tel === 'object' ? (l.client_tel?.tel || '—') : (l.client_tel || '—')}
                  </p>
                </div>
              )},
              { cle: 'adresse', label: 'Adresse / Zone', rendu: (l) => (
                <span className="text-xs text-slate-600">{l.adresse || '—'}</span>
              )},
              { cle: 'equipe', label: 'Équipe', rendu: (l) => (
                <div>
                  <span className="font-semibold text-sky-700">{l.equipe ?? '—'}</span>
                  <p className="text-xs text-slate-400">Chef: {l.chef_nom ?? '—'}</p>
                </div>
              )},
              { cle: 'implantes', label: 'Implantés', rendu: (l) => (
                <button
                  type="button"
                  onClick={() => l.photos_poteaux?.length > 0 ? setModalPhotos(l) : null}
                  className={`font-mono font-bold ${l.photos_poteaux?.length > 0 ? 'text-sky-700 hover:underline cursor-pointer' : 'text-slate-900'}`}
                  title={l.photos_poteaux?.length > 0 ? 'Cliquer pour voir les photos' : ''}
                >
                  {l.implantes}
                </button>
              )},
              { cle: 'armes', label: 'Armés', rendu: (l) => (
                <button
                  type="button"
                  onClick={() => l.photos_poteaux?.length > 0 ? setModalPhotos(l) : null}
                  className={`font-mono font-bold ${l.photos_poteaux?.length > 0 ? 'text-sky-700 hover:underline cursor-pointer' : 'text-slate-900'}`}
                  title={l.photos_poteaux?.length > 0 ? 'Cliquer pour voir les photos' : ''}
                >
                  {l.armes}
                </button>
              )},
              { cle: 'traverses', label: 'Traversés', rendu: (l) => (
                <span className="font-mono font-bold text-slate-900">{l.traverses}</span>
              )},
              { cle: 'photos', label: 'Photos Conformité', rendu: (l) => {
                const totalPh = l.photos_poteaux?.length || 0;
                return totalPh > 0 ? (
                  <button
                    type="button"
                    onClick={() => setModalPhotos(l)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800 hover:bg-sky-100 transition-colors cursor-pointer"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                      <circle cx="8.5" cy="8.5" r="1.5"/>
                      <polyline points="21 15 16 10 5 21"/>
                    </svg>
                    Voir {totalPh} photo{totalPh > 1 ? 's' : ''}
                  </button>
                ) : (
                  <span className="text-xs text-slate-400">Aucune</span>
                );
              }},
              { cle: 'gps', label: 'Coordonnées GPS', rendu: (l) => {
                const totalGps = (l.gps_implantes?.length || 0) + (l.gps_armes?.length || 0);
                return totalGps > 0 ? (
                  <button
                    type="button"
                    onClick={() => setModalGps(l)}
                    className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer"
                  >
                    Voir {totalGps} point{totalGps > 1 ? 's' : ''} GPS
                  </button>
                ) : (
                  <span className="text-xs text-slate-400">Aucun point GPS</span>
                );
              }},
            ]}
          />
        </>
      )}

      {/* Modal Détails GPS */}
      {modalGps && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Points GPS Poteaux — {modalGps.client_nom}
                </h3>
                <p className="text-xs text-slate-500">
                  Date : {modalGps.date} | Équipe : {modalGps.equipe}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalGps(null)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold leading-none"
              >
                &times;
              </button>
            </div>

            <div className="space-y-3 max-h-80 overflow-y-auto">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Poteaux Implantés ({modalGps.gps_implantes?.length || 0})
                </h4>
                {modalGps.gps_implantes?.length > 0 ? (
                  <ul className="space-y-1 text-xs">
                    {modalGps.gps_implantes.map((pt, i) => (
                      <li key={i} className="flex items-center justify-between p-2 rounded bg-slate-50 border border-slate-200">
                        <span className="font-mono text-slate-700">{pt}</span>
                        <a
                          href={`https://maps.google.com/?q=${pt}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-700 font-semibold hover:underline"
                        >
                          Ouvrir dans Google Maps
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-400 italic">Aucune coordonnée GPS enregistrée.</p>
                )}
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Poteaux Armés ({modalGps.gps_armes?.length || 0})
                </h4>
                {modalGps.gps_armes?.length > 0 ? (
                  <ul className="space-y-1 text-xs">
                    {modalGps.gps_armes.map((pt, i) => (
                      <li key={i} className="flex items-center justify-between p-2 rounded bg-slate-50 border border-slate-200">
                        <span className="font-mono text-slate-700">{pt}</span>
                        <a
                          href={`https://maps.google.com/?q=${pt}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-700 font-semibold hover:underline"
                        >
                          Ouvrir dans Google Maps
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-400 italic">Aucune coordonnée GPS enregistrée.</p>
                )}
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Bouton onClick={() => setModalGps(null)}>Fermer</Bouton>
            </div>
          </div>
        </div>
      )}

      {/* Modal Galerie Photos Poteaux Conformité */}
      {modalPhotos && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Photos Conformité Poteaux — {modalPhotos.client_nom}
                </h3>
                <p className="text-xs text-slate-500">
                  Date : {modalPhotos.date} | Équipe : <span className="font-semibold text-sky-700">{modalPhotos.equipe}</span> | Chef : {modalPhotos.chef_nom || '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalPhotos(null)}
                className="text-slate-400 hover:text-slate-700 text-2xl font-bold leading-none cursor-pointer"
              >
                &times;
              </button>
            </div>

            <div className="flex-1 overflow-y-auto pr-1">
              {modalPhotos.photos_poteaux && modalPhotos.photos_poteaux.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {modalPhotos.photos_poteaux.map((ph, idx) => (
                    <div
                      key={ph.id || idx}
                      className="group relative rounded-xl border border-slate-200 bg-slate-50 overflow-hidden shadow-xs hover:shadow-md transition-shadow cursor-pointer"
                      onClick={() => setPhotoAgrandie(ph)}
                    >
                      <div className="aspect-4/3 w-full bg-slate-200 overflow-hidden flex items-center justify-center">
                        <img
                          src={ph.url}
                          alt={ph.nom}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          onError={(e) => {
                            e.target.onerror = null;
                            e.target.src = 'https://placehold.co/400x300?text=Photo+Poteau';
                          }}
                        />
                      </div>
                      <div className="p-2.5 bg-white border-t border-slate-100 space-y-1">
                        <p className="text-xs font-bold text-slate-800 truncate" title={ph.nom}>
                          {ph.nom}
                        </p>
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span>{ph.horodatage || '—'}</span>
                          {ph.lat && ph.lng && (
                            <span className="font-mono text-[10px] text-sky-700 font-semibold">
                              {ph.lat.toFixed(4)}, {ph.lng.toFixed(4)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-12 text-slate-400">
                  <p className="text-sm font-medium">Aucune photo de poteau enregistrée pour ce dossier.</p>
                </div>
              )}
            </div>

            <div className="flex justify-between items-center pt-3 border-t border-slate-100">
              <span className="text-xs text-slate-500">
                Total : {modalPhotos.photos_poteaux?.length || 0} photo(s) géolocalisée(s)
              </span>
              <Bouton onClick={() => setModalPhotos(null)}>Fermer</Bouton>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Zoom Photo HD */}
      {photoAgrandie && (
        <div
          className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/85 backdrop-blur-sm p-4"
          onClick={() => setPhotoAgrandie(null)}
        >
          <div
            className="relative max-w-4xl w-full bg-slate-900 rounded-2xl overflow-hidden shadow-2xl border border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 bg-slate-900/95 border-b border-slate-800 text-white">
              <div>
                <span className="font-bold text-sm block">{photoAgrandie.nom || 'Photo Poteau'}</span>
                {photoAgrandie.horodatage && (
                  <span className="text-xs text-slate-400">Prise le {photoAgrandie.horodatage}</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPhotoAgrandie(null)}
                className="text-slate-400 hover:text-white text-2xl font-bold px-2 cursor-pointer"
              >
                &times;
              </button>
            </div>
            <div className="p-2 flex items-center justify-center bg-black/70 min-h-[350px] max-h-[80vh]">
              <img
                src={photoAgrandie.url}
                alt={photoAgrandie.nom}
                className="max-h-[75vh] max-w-full object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
