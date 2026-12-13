import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Bouton, Select, Tableau, useCharge } from '../components/ui.jsx';

const LIBELLES = {
  non_requis: ['EPI non exigé', 'bg-slate-100 text-slate-700 border-slate-200'],
  photo_manquante: ['Photo manquante', 'bg-rose-50 text-rose-700 border-rose-200'],
  en_attente: ['En attente de décision', 'bg-amber-50 text-amber-700 border-amber-200'],
  auto: ['Débloquée (30 min écoulées)', 'bg-sky-50 text-sky-700 border-sky-200'],
  valide: ['Validée', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  rejete: ['Rejetée', 'bg-rose-50 text-rose-700 border-rose-200'],
  hors_horaires: ['Hors horaires (6h–23h)', 'bg-slate-100 text-slate-600 border-slate-200'],
};

function Etat({ statut }) {
  const [texte, style] = LIBELLES[statut.raison] ?? [statut.raison, 'bg-slate-100 text-slate-700 border-slate-200'];
  const hasGps = statut.epi?.lat != null && statut.epi?.lng != null;
  return (
    <div className="space-y-1">
      <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style}`}>{texte}</span>
      {statut.epi?.envoye_le && (
        <p className="text-[11px] text-slate-500">
          Reçue : {new Date(statut.epi.envoye_le).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
          {hasGps && (
            <>
              {' · '}
              <a
                href={`https://www.google.com/maps?q=${statut.epi.lat},${statut.epi.lng}`}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-sky-700 hover:underline"
              >
                📍 GPS ({Number(statut.epi.lat).toFixed(5)}, {Number(statut.epi.lng).toFixed(5)})
              </a>
            </>
          )}
        </p>
      )}
      {statut.epi?.motif && <p className="mt-1 text-xs font-medium text-rose-600">Motif : {statut.epi.motif}</p>}
    </div>
  );
}

function Delegation({ ligne, onFait, onErreur }) {
  const [technicien, setTechnicien] = useState('');

  async function deleguer() {
    try {
      await api.post('/epi/delegations', { equipe_id: ligne.equipe_id, compte_id: Number(technicien) });
      setTechnicien('');
      onFait();
    } catch (e) {
      onErreur(e.corps?.error ?? e.corps?.message ?? 'Délégation refusée.');
    }
  }

  return (
    <div className="space-y-1">
      {ligne.delegations.map((d) => (
        <p key={d.id} className="text-xs font-medium text-slate-700">Envoi autorisé : {d.nom}</p>
      ))}
      {ligne.techniciens.length > 0 && (
        <div className="flex items-center gap-2">
          <Select label="" value={technicien} onChange={(e) => setTechnicien(e.target.value)}>
            <option value="">Autoriser un technicien…</option>
            {ligne.techniciens.map((t) => <option key={t.id} value={t.id}>{t.nom}</option>)}
          </Select>
          <Bouton variante="neutre" disabled={!technicien} onClick={deleguer}>OK</Bouton>
        </div>
      )}
    </div>
  );
}

export default function Epi() {
  const jour = useCharge(() => api.get('/epi/jour'));
  const [erreur, setErreur] = useState(null);
  const [succes, setSucces] = useState(null);

  // Modale de rejet rapide avec motifs prédéfinis
  const [rejetModalLigne, setRejetModalLigne] = useState(null);
  const [motifSelectionne, setMotifSelectionne] = useState('');
  const [motifPersonnalise, setMotifPersonnalise] = useState('');

  // Modale d'aperçu photo instantanée avec préchargement mémoire
  const [photoApercuUrl, setPhotoApercuUrl] = useState(null);
  const [photoChargement, setPhotoChargement] = useState(false);
  const [photoLigneActive, setPhotoLigneActive] = useState(null);
  const photoCacheRef = useRef({});
  const [iaAudits, setIaAudits] = useState({});
  const [iaAuditEnCours, setIaAuditEnCours] = useState(false);

  async function lancerAuditIaUnitaire(epiId) {
    if (!epiId) return;
    setIaAudits((prev) => ({ ...prev, [epiId]: { chargement: true } }));
    try {
      const res = await api.post(`/ai-admin/audit-epi/${epiId}`);
      setIaAudits((prev) => ({ ...prev, [epiId]: res }));
    } catch (err) {
      setIaAudits((prev) => ({
        ...prev,
        [epiId]: { conforme: false, score: 0, resume: err?.message || 'Audit IA indisponible' },
      }));
    }
  }

  async function lancerPreAuditIaLot() {
    const cibles = (Array.isArray(jour.data?.equipes) ? jour.data.equipes : []).filter((e) => e.statut?.epi?.id);
    if (cibles.length === 0) return;
    setIaAuditEnCours(true);
    try {
      for (const eq of cibles) {
        await lancerAuditIaUnitaire(eq.statut.epi.id);
      }
      setSucces(`Pré-audit Vision IA terminé sur ${cibles.length} photo(s) EPI.`);
    } finally {
      setIaAuditEnCours(false);
    }
  }

  // Clé de cache = id + horodatage d'envoi : une photo reprise (même id, nouvel envoi) n'est jamais servie depuis l'ancien cache
  function cleCachePhoto(epi) {
    return `${epi.id}_${epi.envoye_le || ''}`;
  }

  async function chargerBlobPhoto(epi) {
    const cle = cleCachePhoto(epi);
    if (photoCacheRef.current[cle]) {
      return photoCacheRef.current[cle];
    }
    const res = await fetch(`/api/v1/epi/${epi.id}/photo?v=${encodeURIComponent(epi.envoye_le || Date.now())}`, {
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${localStorage.getItem('chaptech.token') || ''}`,
      },
    });
    if (!res.ok) throw new Error('Photo introuvable');
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    // Libérer les anciennes versions de la même photo EPI
    Object.keys(photoCacheRef.current).forEach((k) => {
      if (k.startsWith(`${epi.id}_`) && k !== cle) {
        URL.revokeObjectURL(photoCacheRef.current[k]);
        delete photoCacheRef.current[k];
      }
    });
    photoCacheRef.current[cle] = objectUrl;
    return objectUrl;
  }

  // Précharger silencieusement toutes les photos EPI du jour dès réception de la liste
  useEffect(() => {
    const eqs = Array.isArray(jour.data?.equipes) ? jour.data.equipes : [];
    eqs.forEach((eq) => {
      const epi = eq.statut?.epi;
      if (epi?.id && !photoCacheRef.current[cleCachePhoto(epi)]) {
        chargerBlobPhoto(epi).catch(() => {});
      }
    });
  }, [jour.data]);

  async function voirPhoto(epi, ligne = null) {
    setErreur(null);
    setPhotoLigneActive(ligne);
    const cle = cleCachePhoto(epi);
    if (photoCacheRef.current[cle]) {
      setPhotoApercuUrl(photoCacheRef.current[cle]);
      setPhotoChargement(false);
      return;
    }
    // Ouvrir la modale immédiatement avec un indicateur fluide pendant le téléchargement
    setPhotoApercuUrl('LOADING');
    setPhotoChargement(true);
    try {
      const url = await chargerBlobPhoto(epi);
      setPhotoApercuUrl(url);
    } catch {
      setPhotoApercuUrl(null);
      setErreur('Photo introuvable ou inaccessible.');
    } finally {
      setPhotoChargement(false);
    }
  }

  const MOTIFS_RAPIDES = [
    'Photo floue ou illisible',
    'Casque de sécurité manquant',
    'Gilet haute visibilité absent',
    'Harnais de sécurité non attaché',
    'Chaussures de sécurité non conformes',
    'Équipe incomplète sur la photo',
  ];

  // Rafraîchissement automatique : la conformité voit arriver les photos
  useEffect(() => {
    const t = setInterval(() => jour.recharger(), 30000);
    return () => clearInterval(t);
  }, [jour.recharger]);

  async function decider(ligne, decision, motifForce = null) {
    let motif = motifForce;
    if (decision === 'rejete' && !motif) {
      setRejetModalLigne(ligne);
      setMotifSelectionne(MOTIFS_RAPIDES[0]);
      setMotifPersonnalise('');
      return;
    }
    setErreur(null);
    setSucces(null);
    try {
      await api.post(`/epi/${ligne.statut.epi.id}/decision`, { decision, motif });
      setSucces(`Décision enregistrée : ${decision === 'valide' ? 'Validée' : 'Rejetée'}`);
      jour.recharger();
    } catch (e) {
      setErreur(e.corps?.message ?? 'Décision refusée.');
    }
  }

  async function validerRejetModal(e) {
    e?.preventDefault();
    if (!rejetModalLigne) return;
    const motifFinal = (motifPersonnalise.trim() || motifSelectionne).trim();
    if (!motifFinal) {
      setErreur('Veuillez préciser le motif du rejet.');
      return;
    }
    const ligne = rejetModalLigne;
    setRejetModalLigne(null);
    await decider(ligne, 'rejete', motifFinal);
  }

  // Validation groupée en 1 clic de toutes les équipes en attente
  async function validerToutesEnAttente() {
    const enAttente = (Array.isArray(donnees?.equipes) ? donnees.equipes : []).filter((e) => e.statut?.raison === 'en_attente');
    if (enAttente.length === 0) return;
    if (!confirm(`Valider la conformité EPI pour les ${enAttente.length} équipe(s) en attente ?`)) return;

    setErreur(null);
    setSucces(null);
    try {
      for (const eq of enAttente) {
        if (eq.statut?.epi?.id) {
          await api.post(`/epi/${eq.statut.epi.id}/decision`, { decision: 'valide' });
        }
      }
      setSucces(`${enAttente.length} équipe(s) validée(s) avec succès.`);
      jour.recharger();
    } catch (e) {
      setErreur(e.corps?.message ?? 'Erreur lors de la validation groupée.');
    }
  }

  const donnees = jour.data;
  const listeEquipes = Array.isArray(donnees?.equipes) ? donnees.equipes : [];
  const asignaler = listeEquipes.filter((e) => e.a_signaler);
  const enAttenteCount = listeEquipes.filter((e) => e.statut?.raison === 'en_attente').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Photos EPI du jour</h1>
          <p className="text-xs text-slate-500">
            Contrôle de conformité des équipements de protection individuelle et déblocage matinal
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {listeEquipes.some((e) => e.statut?.epi?.id) && (
            <Bouton variante="neutre" disabled={iaAuditEnCours} onClick={lancerPreAuditIaLot}>
              {iaAuditEnCours ? 'Analyse Vision IA...' : 'Pré-Audit Vision IA'}
            </Bouton>
          )}
          {enAttenteCount > 0 && (
            <Bouton onClick={validerToutesEnAttente}>
              Valider les {enAttenteCount} en attente (1 clic)
            </Bouton>
          )}
        </div>
      </div>

      {donnees && !donnees.epi_obligatoire && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs font-medium text-amber-800 shadow-sm">
          L'EPI n'est pas exigé pour cette entreprise : les équipes ne sont pas bloquées.
        </div>
      )}

      {asignaler.length > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 shadow-sm">
          <p className="font-semibold text-rose-800">
            {asignaler.length} équipe{asignaler.length > 1 ? 's' : ''} sans photo EPI après 8h30
          </p>
          <p className="mt-1 text-xs text-rose-700">
            {asignaler.map((e) => e.equipe).join(', ')} — autorisez un technicien à envoyer la photo.
          </p>
        </div>
      )}

      {erreur && <p className="text-sm font-medium text-rose-600">{erreur}</p>}
      {succes && <p className="text-sm font-medium text-emerald-600">{succes}</p>}
      {jour.erreur && <p className="text-sm font-medium text-rose-600">{jour.erreur.message}</p>}
      {jour.chargement && !donnees && <p className="text-slate-500">Chargement…</p>}

      {donnees && (
        <Tableau
          lignes={donnees.equipes}
          vide="Aucune équipe enregistrée."
          colonnes={[
            { cle: 'equipe', label: 'Équipe', rendu: (l) => (
              <span className="font-semibold text-slate-900">{l.equipe}</span>
            )},
            { cle: 'etat', label: 'État', rendu: (l) => <Etat statut={l.statut} /> },
            {
              cle: 'photo', label: 'Photo & Vision IA',
              rendu: (l) => (l.statut.epi ? (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Bouton
                      variante="neutre"
                      onClick={() => voirPhoto(l.statut.epi, l)}
                    >
                      Voir photo
                    </Bouton>
                    <button
                      type="button"
                      onClick={() => lancerAuditIaUnitaire(l.statut.epi.id)}
                      className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-800 hover:bg-sky-100"
                    >
                      {iaAudits[l.statut.epi.id]?.chargement ? 'IA...' : 'Audit IA'}
                    </button>
                  </div>
                  {iaAudits[l.statut.epi.id] && !iaAudits[l.statut.epi.id].chargement && (
                    <div
                      className={`rounded-lg border px-2 py-1 text-[11px] ${
                        iaAudits[l.statut.epi.id].conforme
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : 'border-amber-200 bg-amber-50 text-amber-900'
                      }`}
                    >
                      <span className="font-extrabold">
                        IA : {iaAudits[l.statut.epi.id].score}% {iaAudits[l.statut.epi.id].conforme ? 'Conforme' : 'À vérifier'}
                      </span>
                      <span className="block opacity-90">{iaAudits[l.statut.epi.id].resume}</span>
                    </div>
                  )}
                </div>
              ) : 'Non soumise'),
            },
            {
              cle: 'decision', label: 'Décision',
              rendu: (l) => (l.statut.epi ? (
                <div className="flex gap-2">
                  <Bouton disabled={l.statut.epi.statut === 'valide'} onClick={() => decider(l, 'valide')}>
                    Valider
                  </Bouton>
                  <Bouton variante="danger" disabled={l.statut.epi.statut === 'rejete'} onClick={() => decider(l, 'rejete')}>
                    Rejeter
                  </Bouton>
                </div>
              ) : '—'),
            },
            {
              cle: 'delegation', label: 'Envoi par un technicien',
              rendu: (l) => <Delegation ligne={l} onFait={jour.recharger} onErreur={setErreur} />,
            },
          ]}
        />
      )}

      {/* MODALE DE REJET RAPIDE AVEC MOTIFS PRÉDÉFINIS */}
      {rejetModalLigne && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <form
            onSubmit={validerRejetModal}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Rejet photo EPI — {rejetModalLigne.equipe}
              </h3>
              <p className="text-xs text-slate-500">
                Sélectionnez le motif pour notifier immédiatement l'équipe sur le terrain.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600">
                Motifs fréquents (1 clic) :
              </label>
              <div className="flex flex-wrap gap-2">
                {MOTIFS_RAPIDES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => { setMotifSelectionne(m); setMotifPersonnalise(''); }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium border transition-colors ${
                      motifSelectionne === m && !motifPersonnalise
                        ? 'border-rose-500 bg-rose-50 text-rose-800'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Ou précision personnalisée :
              </label>
              <input
                type="text"
                placeholder="Ex : Gilet non boutonné, bottes manquantes..."
                value={motifPersonnalise}
                onChange={(e) => setMotifPersonnalise(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-rose-500 focus:bg-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Bouton type="button" variante="neutre" onClick={() => setRejetModalLigne(null)}>
                Annuler
              </Bouton>
              <Bouton type="submit" variante="danger">
                Confirmer le rejet
              </Bouton>
            </div>
          </form>
        </div>
      )}

      {/* MODALE D'APERÇU DE LA PHOTO EPI */}
      {photoApercuUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div className="relative max-w-2xl w-full bg-white rounded-2xl p-5 shadow-2xl flex flex-col items-center animate-in fade-in duration-150">
            <div className="flex items-center justify-between w-full mb-3 pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Photo EPI — {photoLigneActive?.equipe || "Équipe terrain"}
                </h3>
                {photoLigneActive?.statut?.epi?.lat != null && (
                  <p className="text-xs text-slate-500">
                    📍 GPS : {Number(photoLigneActive.statut.epi.lat).toFixed(5)}, {Number(photoLigneActive.statut.epi.lng).toFixed(5)}
                  </p>
                )}
              </div>
              <Bouton variante="neutre" onClick={() => { setPhotoApercuUrl(null); setPhotoLigneActive(null); }}>
                Fermer ✕
              </Bouton>
            </div>
            <div className="min-h-[260px] max-h-[68vh] overflow-hidden rounded-xl bg-slate-100 flex items-center justify-center w-full">
              {photoChargement || photoApercuUrl === 'LOADING' ? (
                <div className="flex flex-col items-center gap-2 py-12 text-slate-500">
                  <div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-300 border-t-sky-600" />
                  <span className="text-xs font-medium">Ouverture de la photo EPI…</span>
                </div>
              ) : (
                <img
                  src={photoApercuUrl}
                  alt="Aperçu photo EPI"
                  className="max-h-[68vh] w-auto object-contain rounded-lg"
                />
              )}
            </div>
            {photoLigneActive?.statut?.epi && (
              <div className="flex justify-end gap-2 w-full mt-4 pt-3 border-t border-slate-100">
                <Bouton
                  disabled={photoLigneActive.statut.epi.statut === 'valide'}
                  onClick={() => {
                    const cible = photoLigneActive;
                    setPhotoApercuUrl(null);
                    setPhotoLigneActive(null);
                    decider(cible, 'valide');
                  }}
                >
                  Valider la conformité
                </Bouton>
                <Bouton
                  variante="danger"
                  disabled={photoLigneActive.statut.epi.statut === 'rejete'}
                  onClick={() => {
                    const cible = photoLigneActive;
                    setPhotoApercuUrl(null);
                    setPhotoLigneActive(null);
                    decider(cible, 'rejete');
                  }}
                >
                  Rejeter
                </Bouton>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
