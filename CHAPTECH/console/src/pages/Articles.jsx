import { useState } from 'react';
import { api } from '../api.js';
import { Bouton, Champ, Tableau, useCharge } from '../components/ui.jsx';

export default function Articles() {
  const [q, setQ] = useState('');
  const articles = useCharge(() => api.get(`/articles${q ? `?q=${encodeURIComponent(q)}` : ''}`), [q]);
  const [form, setForm] = useState({ code: '', libelle: '', unite: '', quantite_initiale: '' });
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);

  async function creer(e) {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      await api.post('/articles', {
        ...form,
        unite: form.unite || null,
        quantite_initiale: form.quantite_initiale ? Number(form.quantite_initiale) : 0,
      });
      setForm({ code: '', libelle: '', unite: '', quantite_initiale: '' });
      articles.recharger();
    } catch (err) {
      setErreur(err.corps?.errors
        ? Object.values(err.corps.errors).flat().join(' ')
        : err.corps?.message ?? 'Échec de la création.');
    } finally {
      setEnvoi(false);
    }
  }

  async function supprimer(a) {
    if (!confirm(`Supprimer l'article ${a.code} ?`)) return;
    await api.delete(`/articles/${a.id}`);
    articles.recharger();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Articles & Matériels</h1>
        <p className="text-xs text-slate-500">
          Nomenclature du matériel réseau (câbles, connecteurs, jarretières, jarretières optiques...)
        </p>
      </div>

      <form onSubmit={creer}
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-5">
        <Champ label="Code *" required placeholder="ex: CAB-FO-01" value={form.code}
          onChange={(e) => setForm({ ...form, code: e.target.value })} />
        <Champ label="Libellé *" required placeholder="ex: Câble Drop 1FO" value={form.libelle}
          onChange={(e) => setForm({ ...form, libelle: e.target.value })} />
        <Champ label="Unité (m, u, rouleau…)" placeholder="ex: m" value={form.unite}
          onChange={(e) => setForm({ ...form, unite: e.target.value })} />
        <Champ label="Stock Central Initial" type="number" min="0" placeholder="ex: 100 (optionnel)" value={form.quantite_initiale}
          onChange={(e) => setForm({ ...form, quantite_initiale: e.target.value })} />
        <div className="flex items-end">
          <Bouton type="submit" disabled={envoi}>Créer l'article</Bouton>
        </div>
        {erreur && <p className="col-span-5 text-sm font-medium text-rose-600">{erreur}</p>}
      </form>

      <div className="max-w-md">
        <Champ label="Rechercher par code ou désignation" value={q}
          placeholder="Taper pour filtrer…"
          onChange={(e) => setQ(e.target.value)} />
      </div>

      {articles.chargement && <p className="text-slate-500">Chargement…</p>}
      {articles.data && (
        <Tableau
          lignes={articles.data.data ?? []}
          vide="Aucun article au catalogue."
          colonnes={[
            { cle: 'code', label: 'Code', rendu: (a) => (
              <span className="font-mono text-xs font-semibold text-slate-900">{a.code}</span>
            )},
            { cle: 'libelle', label: 'Libellé', rendu: (a) => (
              <span className="font-medium text-slate-800">{a.libelle}</span>
            )},
            { cle: 'unite', label: 'Unité', rendu: (a) => (
              <span className="text-xs text-slate-500">{a.unite ?? '—'}</span>
            )},
            {
              cle: 'actions', label: '',
              rendu: (a) => (
                <Bouton variante="danger" onClick={() => supprimer(a)}>Supprimer</Bouton>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
