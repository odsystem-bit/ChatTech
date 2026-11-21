import { useState } from 'react';
import { api } from '../api.js';
import { Badge, Bouton, Champ, Tableau, useCharge } from '../components/ui.jsx';

export default function Villes() {
  const villes = useCharge(() => api.get('/villes'));
  const [form, setForm] = useState({ nom: '', code: '' });
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);

  async function creer(e) {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      await api.post('/villes', form);
      setForm({ nom: '', code: '' });
      villes.recharger();
    } catch (err) {
      setErreur(err.corps?.error ?? err.corps?.message ?? 'Échec de la création.');
    } finally {
      setEnvoi(false);
    }
  }

  async function supprimer(id, nom) {
    if (!confirm(`Supprimer la ville ${nom} ?`)) return;
    try {
      await api.delete(`/villes/${id}`);
      villes.recharger();
    } catch (err) {
      alert(err.corps?.error ?? 'Erreur lors de la suppression.');
    }
  }

  const liste = villes.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Villes d'intervention</h1>
        <p className="text-xs text-slate-500">
          Configuration des secteurs géographiques et rattachement des équipes et acteurs locaux (§2, §3 PLAN.md)
        </p>
      </div>

      <form onSubmit={creer} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-3">
        <Champ
          label="Nom de la Ville *"
          required
          placeholder="ex: Cotonou, Parakou, Porto-Novo..."
          value={form.nom}
          onChange={(e) => setForm({ ...form, nom: e.target.value })}
        />
        <Champ
          label="Code (optionnel)"
          placeholder="ex: COT, PAR, PN"
          value={form.code}
          onChange={(e) => setForm({ ...form, code: e.target.value })}
        />
        <div className="flex items-end">
          <Bouton type="submit" disabled={envoi}>+ Ajouter la ville</Bouton>
        </div>
        {erreur && <p className="col-span-3 text-sm font-medium text-rose-600">{erreur}</p>}
      </form>

      {villes.chargement && <p className="text-slate-500">Chargement…</p>}
      {villes.data && (
        <Tableau
          lignes={liste}
          vide="Aucune ville configurée. Ajoutez Cotonou, Parakou, etc. ci-dessus."
          colonnes={[
            { cle: 'nom', label: 'Nom', rendu: (v) => <span className="font-semibold text-slate-900">{v.nom}</span> },
            { cle: 'code', label: 'Code', rendu: (v) => <span className="font-mono text-xs text-slate-500">{v.code || '—'}</span> },
            { cle: 'equipes_count', label: 'Équipes rattachées', rendu: (v) => (
              <span className="text-sky-700 font-semibold">{v.equipes_count ?? 0}</span>
            )},
            { cle: 'interventions_count', label: 'Dossiers totaux', rendu: (v) => (
              <span className="text-slate-700 font-mono">{v.interventions_count ?? 0}</span>
            )},
            { cle: 'actif', label: 'Statut', rendu: (v) => <Badge valeur={v.actif ? 'actif' : 'suspendu'} /> },
            { cle: 'actions', label: '', rendu: (v) => (
              <Bouton variante="danger" onClick={() => supprimer(v.id, v.nom)}>
                Supprimer
              </Bouton>
            )},
          ]}
        />
      )}
    </div>
  );
}
