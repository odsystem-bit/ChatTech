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
          <option value="">— Non rattachée —</option>
          {listeVilles.map((v) => (
            <option key={v.id} value={v.id}>{v.nom}</option>
          ))}
        </Select>
        <Select label="Chef d'équipe (optionnel)" value={form.chef_compte_id}
          onChange={(e) => setForm({ ...form, chef_compte_id: e.target.value })}>
          <option value="">— Aucun —</option>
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
          vide="Aucune équipe — créez la première ci-dessus."
          colonnes={[
            { cle: 'nom', label: 'Nom', rendu: (e) => (
              <span className="font-semibold text-slate-900">{e.nom}</span>
            )},
            { cle: 'ville', label: 'Ville', rendu: (e) => e.ville ? (
              <span className="font-medium text-sky-700">{e.ville.nom}</span>
            ) : <span className="text-slate-400">—</span> },
            { cle: 'chef', label: 'Chef', rendu: (e) => e.chef?.nom ?? <span className="text-slate-400">—</span> },
            { cle: 'comptes_count', label: 'Membres', rendu: (e) => (
              <span className="font-mono text-slate-700">{e.comptes_count ?? 0}</span>
            )},
            { cle: 'actif', label: 'Statut', rendu: (e) => <Badge valeur={e.actif ? 'actif' : 'suspendu'} /> },
            {
              cle: 'actions', label: '',
              rendu: (e) => (
                <Bouton variante="danger" onClick={() => supprimer(e.id)}>Supprimer</Bouton>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
