import { useState } from 'react';
import { api } from '../api.js';
import { Badge, Bouton, Champ, Select, Tableau, useCharge } from '../components/ui.jsx';

const ROLES_CHEF = ['admin', 'gestionnaire', 'chef'];

export default function Equipes() {
  const equipes = useCharge(() => api.get('/equipes'));
  const comptes = useCharge(() => api.get('/comptes'));
  const villes = useCharge(() => api.get('/villes'));

  const [form, setForm] = useState({ nom: '', ville_id: '', chef_compte_id: '' });
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [reposModal, setReposModal] = useState(null);
  const [reposEnvoi, setReposEnvoi] = useState(false);

  async function enregistrerRepos(e) {
    e.preventDefault();
    if (!reposModal) return;
    setReposEnvoi(true);
    try {
      await api.post(`/equipes/${reposModal.id}/repos`, {
        en_repos: reposModal.en_repos,
        repos_motif: reposModal.repos_motif || 'Repos',
        repos_debut: reposModal.repos_debut || null,
        repos_fin: reposModal.repos_fin || null,
      });
      setReposModal(null);
      equipes.recharger();
    } catch (err) {
      setErreur(err?.message || 'Erreur lors de la mise en repos.');
    } finally {
      setReposEnvoi(false);
    }
  }

  const membres = comptes.data?.data ?? [];
  const eligibles = membres.filter((c) => ROLES_CHEF.includes(c.role));
  const listeVilles = villes.data ?? [];

  async function creer(e) {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      await api.post('/equipes', {
        nom: form.nom,
        ville_id: form.ville_id ? Number(form.ville_id) : null,
        chef_compte_id: form.chef_compte_id ? Number(form.chef_compte_id) : null,
      });
      setForm({ nom: '', ville_id: '', chef_compte_id: '' });
      equipes.recharger();
    } catch (err) {
      setErreur(err.corps?.error ?? err.corps?.message ?? 'Échec de la création.');
    } finally {
      setEnvoi(false);
    }
  }

  async function supprimer(id) {
    if (!confirm('Supprimer cette équipe ?')) return;
    await api.delete(`/equipes/${id}`);
    equipes.recharger();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Équipes terrain</h1>
        <p className="text-xs text-slate-500">
          Gestion des équipes raccordement, chefs d'équipes et rattachements géographiques
        </p>
      </div>

      <form onSubmit={creer}
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-4">
        <Champ label="Nom de l'équipe *" required value={form.nom}
          onChange={(e) => setForm({ ...form, nom: e.target.value })} />
        <Select label="Ville d'intervention" value={form.ville_id}
          onChange={(e) => setForm({ ...form, ville_id: e.target.value })}>
          <option value="">- Non rattachée -</option>
          {listeVilles.map((v) => (
            <option key={v.id} value={v.id}>{v.nom}</option>
          ))}
        </Select>
        <Select label="Chef d'équipe (optionnel)" value={form.chef_compte_id}
          onChange={(e) => setForm({ ...form, chef_compte_id: e.target.value })}>
          <option value="">Aucun</option>
          {eligibles.map((c) => (
            <option key={c.id} value={c.id}>{c.nom} ({c.role})</option>
          ))}
        </Select>
        <div className="flex items-end">
          <Bouton type="submit" disabled={envoi}>Créer l'équipe</Bouton>
        </div>
        {erreur && <p className="col-span-full text-sm font-medium text-rose-600">{erreur}</p>}
      </form>

      {equipes.chargement && <p className="text-slate-500">Chargement…</p>}
      {equipes.data && (
        <Tableau
          lignes={equipes.data}
          vide="Aucune équipe · créez la première ci-dessus."
          colonnes={[
            { cle: 'nom', label: 'Nom', rendu: (e) => (
              <span className="font-semibold text-slate-900">{e.nom}</span>
            )},
            { cle: 'ville', label: 'Ville', rendu: (e) => e.ville ? (
              <span className="font-medium text-sky-700">{e.ville.nom}</span>
            ) : <span className="text-slate-400">-</span> },
            { cle: 'chef', label: 'Chef', rendu: (e) => e.chef?.nom ?? <span className="text-slate-400">-</span> },
            { cle: 'comptes_count', label: 'Membres', rendu: (e) => (
              <span className="font-mono text-slate-700">{e.comptes_count ?? 0}</span>
            )},
            { cle: 'actif', label: 'Statut', rendu: (e) => (
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge valeur={e.actif ? 'actif' : 'suspendu'} />
                {e.en_repos && (
                  <span className="rounded-full bg-amber-100 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                    {e.repos_motif || 'Repos'}{e.repos_fin ? ` · jusqu'au ${String(e.repos_fin).slice(0, 10)}` : ''}
                  </span>
                )}
              </div>
            )},
            {
              cle: 'actions', label: '',
              rendu: (e) => (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const auj = new Date().toISOString().slice(0, 10);
                      setReposModal({
                        id: e.id,
                        nom: e.nom,
                        en_repos: !e.en_repos,
                        repos_motif: e.repos_motif || 'Repos',
                        repos_debut: e.repos_debut ? String(e.repos_debut).slice(0, 10) : auj,
                        repos_fin: e.repos_fin ? String(e.repos_fin).slice(0, 10) : auj,
                      });
                    }}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors ${
                      e.en_repos
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                    }`}
                  >
                    {e.en_repos ? 'Remettre actif' : 'Repos / Congé'}
                  </button>
                  <Bouton variante="danger" onClick={() => supprimer(e.id)}>Supprimer</Bouton>
                </div>
              ),
            },
          ]}
        />
      )}

      {reposModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          onClick={() => setReposModal(null)}
        >
          <form
            onSubmit={enregistrerRepos}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-base font-extrabold text-[#142D4E]">
              {reposModal.en_repos ? `Mettre l'équipe en repos : ${reposModal.nom}` : `Fin de repos : ${reposModal.nom}`}
            </h3>
            {reposModal.en_repos ? (
              <div className="space-y-3">
                <Select
                  label="Motif"
                  value={reposModal.repos_motif}
                  onChange={(e) => setReposModal({ ...reposModal, repos_motif: e.target.value })}
                >
                  <option value="Repos">Temps de repos</option>
                  <option value="Congé">Congé</option>
                  <option value="Indisponible">Indisponible</option>
                </Select>
                <div className="grid grid-cols-2 gap-3">
                  <Champ
                    label="Du"
                    type="date"
                    required
                    value={reposModal.repos_debut}
                    onChange={(e) => setReposModal({ ...reposModal, repos_debut: e.target.value })}
                  />
                  <Champ
                    label="Au"
                    type="date"
                    required
                    value={reposModal.repos_fin}
                    onChange={(e) => setReposModal({ ...reposModal, repos_fin: e.target.value })}
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                Remettre l&apos;équipe <strong>{reposModal.nom}</strong> et ses membres disponibles pour le dispatching ?
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Bouton type="button" variante="neutre" onClick={() => setReposModal(null)}>
                Annuler
              </Bouton>
              <Bouton type="submit" disabled={reposEnvoi}>
                {reposEnvoi ? 'Enregistrement...' : 'Confirmer'}
              </Bouton>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
