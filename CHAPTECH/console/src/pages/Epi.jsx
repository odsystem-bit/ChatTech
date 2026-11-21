import { useEffect, useState } from 'react';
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
  return (
    <div>
      <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style}`}>{texte}</span>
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

  // Modale d'aperçu photo
  const [photoApercuUrl, setPhotoApercuUrl] = useState(null);

  async function voirPhoto(epiId) {
    try {
      setErreur(null);
      const res = await fetch(`/api/v1/epi/${epiId}/photo`, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem('chaptech.token') || ''}`,
        },
      });
      if (!res.ok) throw new Error('Photo introuvable');
      const blob = await res.blob();
      setPhotoApercuUrl(URL.createObjectURL(blob));
    } catch {
      setErreur('Photo introuvable ou inaccessible.');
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
            Contrôle de conformité des équipements de protection individuelle et déblocage matinal (§6 bis)
          </p>
        </div>

        {enAttenteCount > 0 && (
          <Bouton onClick={validerToutesEnAttente}>
            Valider les {enAttenteCount} en attente (1 clic)
          </Bouton>
        )}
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
              cle: 'photo', label: 'Photo',
              rendu: (l) => (l.statut.epi ? (
                <div className="flex items-center gap-2">
                  <Bouton
                    variante="neutre"
                    onClick={() => voirPhoto(l.statut.epi.id)}
                  >
                    Voir photo
                  </Bouton>
                </div>
              ) : '—'),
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
              <h3 className="text-base font-bold text-slate-900">Photo EPI de l'équipe</h3>
              <Bouton variante="neutre" onClick={() => setPhotoApercuUrl(null)}>
                Fermer ✕
              </Bouton>
            </div>
            <div className="max-h-[70vh] overflow-hidden rounded-xl bg-slate-100 flex items-center justify-center w-full">
              <img
                src={photoApercuUrl}
                alt="Aperçu photo EPI"
                className="max-h-[70vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
