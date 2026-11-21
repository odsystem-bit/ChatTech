import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, Bouton, Champ, Select, Tableau, useCharge } from '../components/ui.jsx';

const ROLES = [
  'admin', 'coordonnateur', 'superviseur', 'gestionnaire',
  'conformite', 'chef', 'technicien',
];

export default function Comptes() {
  const { compte: moi } = useAuth();
  const comptes = useCharge(() => api.get('/comptes'));
  const equipes = useCharge(() => api.get('/equipes'));
  const villes = useCharge(() => api.get('/villes'));

  const [form, setForm] = useState({
    identifiant: '', nom: '', password: '', role: 'technicien', ville_id: '', equipe_id: '',
  });
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);

  async function creer(e) {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      await api.post('/comptes', {
        ...form,
        ville_id: form.ville_id ? Number(form.ville_id) : null,
        equipe_id: form.equipe_id ? Number(form.equipe_id) : null,
      });
      setForm({ identifiant: '', nom: '', password: '', role: 'technicien', ville_id: '', equipe_id: '' });
      comptes.recharger();
    } catch (err) {
      setErreur(err.corps?.errors
        ? Object.values(err.corps.errors).flat().join(' ')
        : err.corps?.message ?? 'Échec de la création.');
    } finally {
      setEnvoi(false);
    }
  }

  async function supprimer(c) {
    if (c.id === moi.id) return; // le backend le refuse aussi
    if (!confirm(`Supprimer le compte ${c.identifiant} ?`)) return;
    await api.delete(`/comptes/${c.id}`);
    comptes.recharger();
  }

  const lignes = comptes.data?.data ?? [];
  const listeVilles = villes.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Comptes utilisateurs</h1>
        <p className="text-xs text-slate-500">
          Gestion des acteurs : Superviseurs, Coordonnateurs, Chefs, Techniciens, Gestionnaires et Conformités (§2, §3)
        </p>
      </div>

      <form onSubmit={creer}
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <Champ label="Identifiant *" required value={form.identifiant}
          onChange={(e) => setForm({ ...form, identifiant: e.target.value })} />
        <Champ label="Nom *" required value={form.nom}
          onChange={(e) => setForm({ ...form, nom: e.target.value })} />
        <Champ label="Mot de passe *" type="password" required minLength={8}
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <Select label="Rôle *" value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value })}>
          {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
        </Select>
        <Select label="Ville (vide = De base)" value={form.ville_id}
          onChange={(e) => setForm({ ...form, ville_id: e.target.value })}>
          <option value="">— De base (Toutes) —</option>
          {listeVilles.map((v) => (
            <option key={v.id} value={v.id}>{v.nom}</option>
          ))}
        </Select>
        <Select label="Équipe" value={form.equipe_id}
          onChange={(e) => setForm({ ...form, equipe_id: e.target.value })}>
          <option value="">— Aucune —</option>
          {(equipes.data ?? []).map((eq) => (
            <option key={eq.id} value={eq.id}>{eq.nom}</option>
          ))}
        </Select>
        <div className="flex items-end">
          <Bouton type="submit" disabled={envoi}>Créer compte</Bouton>
        </div>
        {erreur && <p className="col-span-full text-sm font-medium text-rose-600">{erreur}</p>}
      </form>

      {comptes.chargement && <p className="text-slate-500">Chargement…</p>}
      {comptes.data && (
        <Tableau
          lignes={lignes}
          vide="Aucun compte enregistré."
          colonnes={[
            { cle: 'identifiant', label: 'Identifiant', rendu: (c) => (
              <span className="font-mono text-xs font-semibold text-slate-900">{c.identifiant}</span>
            )},
            { cle: 'nom', label: 'Nom', rendu: (c) => (
              <span className="font-medium text-slate-800">{c.nom}</span>
            )},
            { cle: 'role', label: 'Rôle', rendu: (c) => <Badge valeur={c.role} /> },
            { cle: 'ville', label: 'Périmètre Ville', rendu: (c) => (
              c.ville ? (
                <span className="font-semibold text-sky-700">{c.ville.nom}</span>
              ) : (
                <span className="text-xs text-slate-500 italic">De base (Toutes villes)</span>
              )
            )},
            { cle: 'equipe', label: 'Équipe', rendu: (c) => (
              c.equipe ? (
                <span className="text-xs font-medium text-slate-700">{c.equipe.nom}</span>
              ) : <span className="text-slate-400">—</span>
            )},
            {
              cle: 'actions', label: '',
              rendu: (c) => c.id !== moi.id && (
                <Bouton variante="danger" onClick={() => supprimer(c)}>Supprimer</Bouton>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
