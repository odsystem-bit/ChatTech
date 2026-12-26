import { useState } from 'react';
import { api } from '../api.js';
import { Badge, Bouton, Champ, Select, Tableau, useCharge } from '../components/ui.jsx';

const ETATS = ['essai', 'actif', 'lecture_seule', 'suspendu'];

export default function Entreprises() {
  const entreprises = useCharge(() => api.get('/entreprises'));
  const [modulesOverrides, setModulesOverrides] = useState({});
  const [form, setForm] = useState({
    nom: '', admin_identifiant: '', admin_nom: '', admin_password: '',
    etat_abonnement: 'actif', limite_equipes: 10,
    modules_actifs: { raccordement: true, reseau_ftth: false, rh: false, comptabilite: false },
  });
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);

  async function creer(e) {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      await api.post('/entreprises', {
        ...form,
        limite_equipes: Number(form.limite_equipes),
        modules_actifs: form.modules_actifs,
      });
      setForm({
        nom: '', admin_identifiant: '', admin_nom: '', admin_password: '',
        etat_abonnement: 'actif', limite_equipes: 10,
        modules_actifs: { raccordement: true, reseau_ftth: false, rh: false, comptabilite: false },
      });
      entreprises.recharger();
    } catch (err) {
      setErreur(err.corps?.errors
        ? Object.values(err.corps.errors).flat().join(' ')
        : err.corps?.message ?? 'Échec de la création.');
    } finally {
      setEnvoi(false);
    }
  }

  function getModulesEnt(ent) {
    const base = ent?.modules_actifs || {};
    const ov = modulesOverrides[ent?.id] || {};
    const merged = { ...base, ...ov };
    return {
      raccordement: merged.raccordement !== false,
      reseau_ftth: Boolean(merged.reseau_ftth),
      rh: Boolean(merged.rh),
      comptabilite: Boolean(merged.comptabilite),
    };
  }

  async function toggleModule(ent, modKey) {
    const cur = getModulesEnt(ent);
    const nextMods = { ...cur, [modKey]: !cur[modKey] };
    setModulesOverrides((prev) => ({ ...prev, [ent.id]: nextMods }));
    try {
      const res = await api.patch(`/entreprises/${ent.id}/modules`, {
        modules_actifs: nextMods,
      });
      if (res?.entreprise?.modules_actifs) {
        setModulesOverrides((prev) => ({ ...prev, [ent.id]: res.entreprise.modules_actifs }));
      }
      entreprises.recharger();
    } catch {
      setModulesOverrides((prev) => ({ ...prev, [ent.id]: cur }));
    }
  }

  async function supprimer(ent) {
    if (!confirm(`Supprimer l'entreprise « ${ent.nom} » (soft delete) ?`)) return;
    await api.delete(`/entreprises/${ent.id}`);
    entreprises.recharger();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Entreprises clientes</h1>
        <p className="text-xs text-slate-500">
          Gestion des locataires (tenants), quotas d'équipes et comptes administrateurs
        </p>
      </div>

      <form onSubmit={creer}
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-3">
        <Champ label="Nom de l'entreprise *" required value={form.nom}
          onChange={(e) => setForm({ ...form, nom: e.target.value })} />
        <Select label="État d'abonnement *" value={form.etat_abonnement}
          onChange={(e) => setForm({ ...form, etat_abonnement: e.target.value })}>
          {ETATS.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
        <Champ label="Limite équipes *" type="number" min={1} required
          value={form.limite_equipes}
          onChange={(e) => setForm({ ...form, limite_equipes: e.target.value })} />
        <Champ label="Admin · identifiant *" required value={form.admin_identifiant}
          onChange={(e) => setForm({ ...form, admin_identifiant: e.target.value })} />
        <Champ label="Admin · nom complet *" required value={form.admin_nom}
          onChange={(e) => setForm({ ...form, admin_nom: e.target.value })} />
        <Champ label="Admin · mot de passe *" type="password" required minLength={4}
          value={form.admin_password}
          onChange={(e) => setForm({ ...form, admin_password: e.target.value })} />
        <div className="col-span-3 space-y-1.5 pt-1">
          <span className="block text-xs font-semibold uppercase tracking-wider text-slate-600">Modules activés *</span>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            {[
              { k: 'raccordement', label: 'Raccordement FTTH' },
              { k: 'reseau_ftth', label: 'GFO Maintenance Réseau' },
              { k: 'rh', label: 'Ressources Humaines' },
              { k: 'comptabilite', label: 'Comptabilité & Finance' },
            ].map((m) => {
              const checked = Boolean(form.modules_actifs?.[m.k]);
              return (
                <label
                  key={m.k}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold cursor-pointer ${
                    checked ? 'border-[#0284C7] bg-sky-50 text-[#142D4E]' : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="accent-[#0284C7]"
                    checked={checked}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        modules_actifs: { ...(form.modules_actifs || {}), [m.k]: e.target.checked },
                      })
                    }
                  />
                  <span>{m.label}</span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="col-span-3 flex items-end pt-2">
          <Bouton type="submit" disabled={envoi}>Créer l'entreprise + administrateur</Bouton>
        </div>
        {erreur && <p className="col-span-3 text-sm font-medium text-rose-600">{erreur}</p>}
      </form>

      {entreprises.chargement && <p className="text-slate-500">Chargement…</p>}
      {entreprises.data && (
        <Tableau
          lignes={entreprises.data.data ?? []}
          vide="Aucune entreprise enregistrée."
          colonnes={[
            { cle: 'nom', label: 'Entreprise', rendu: (e) => (
              <span className="font-semibold text-slate-900">{e.nom}</span>
            )},
            { cle: 'etat_abonnement', label: 'Statut', rendu: (e) => <Badge valeur={e.etat_abonnement} /> },
            { cle: 'fin_abonnement', label: 'Échéance', rendu: (e) => (
              <span className="font-mono text-xs text-slate-600">{e.fin_abonnement?.slice(0, 10) ?? '-'}</span>
            )},
            { cle: 'limite_equipes', label: 'Quota', rendu: (e) => (
              <span className="font-mono text-slate-700">{e.limite_equipes} max</span>
            )},
            { cle: 'equipes_count', label: 'Équipes actives', rendu: (e) => (
              <span className="font-semibold text-sky-700">{e.equipes_count ?? 0}</span>
            )},
            { cle: 'comptes_count', label: 'Comptes', rendu: (e) => (
              <span className="font-mono text-slate-700">{e.comptes_count ?? 0}</span>
            )},
            {
              cle: 'modules_actifs',
              label: 'Modules SaaS',
              rendu: (e) => {
                const mods = getModulesEnt(e);
                const items = [
                  { k: 'raccordement', label: 'Raccordement' },
                  { k: 'reseau_ftth', label: 'GFO Réseau' },
                  { k: 'rh', label: 'RH' },
                  { k: 'comptabilite', label: 'Compta' },
                ];
                return (
                  <div className="flex flex-wrap gap-1">
                    {items.map((m) => {
                      const actif = Boolean(mods[m.k]);
                      return (
                        <button
                          key={m.k}
                          type="button"
                          onClick={() => toggleModule(e, m.k)}
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold border transition-colors ${
                            actif
                              ? 'bg-[#142D4E] text-white border-[#142D4E]'
                              : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
                          }`}
                          title={`Cliquer pour ${actif ? 'désactiver' : 'activer'} ${m.label}`}
                        >
                          {m.label} {actif ? 'ON' : 'OFF'}
                        </button>
                      );
                    })}
                  </div>
                );
              },
            },
            {
              cle: 'actions', label: '',
              rendu: (e) => (
                <Bouton variante="danger" onClick={() => supprimer(e)}>Supprimer</Bouton>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
