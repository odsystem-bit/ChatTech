import { useState, useMemo } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, Bouton, Champ, Select, Tableau, useCharge } from '../components/ui.jsx';

const ROLES_OPTIONS = [
  { value: 'chef', label: "Chef d'équipe", mod: 'raccordement' },
  { value: 'technicien', label: 'Technicien Terrain', mod: 'all' },
  { value: 'superviseur', label: 'Superviseur', mod: 'raccordement' },
  { value: 'coordonnateur', label: 'Coordonnateur', mod: 'raccordement' },
  { value: 'conformite', label: 'Responsable Conformité', mod: 'raccordement' },
  { value: 'gestionnaire', label: 'Gestionnaire de Stock', mod: 'raccordement' },
  { value: 'rh', label: 'Ressources Humaines (RH)', mod: 'rh' },
  { value: 'comptable', label: 'Comptable / Finance', mod: 'comptabilite' },
  { value: 'gfo', label: 'Direction / Ingénieur Réseau FTTH', mod: 'reseau_ftth' },
  { value: 'prestataire', label: 'Prestataire Maintenance FTTH', mod: 'reseau_ftth' },
  { value: 'logistique', label: 'Logistique Réseau FTTH', mod: 'reseau_ftth' },
  { value: 'moona', label: 'Opérateur SAV Abonné', mod: 'raccordement' },
  { value: 'admin', label: 'Administrateur', mod: 'all' },
];

function genererCodeAcces() {
  const digits = Math.floor(100000 + Math.random() * 900000);
  return String(digits);
}

export default function Comptes() {
  const { compte: moi } = useAuth();
  const comptes = useCharge(() => api.get('/comptes'));
  const equipes = useCharge(() => api.get('/equipes'));
  const villes = useCharge(() => api.get('/villes'));

  const [form, setForm] = useState({
    identifiant: '',
    nom: '',
    password: '',
    role: 'technicien',
    ville_id: '',
    equipe_id: '',
  });
  const [afficherCodeCreation, setAfficherCodeCreation] = useState(false);
  const [erreur, setErreur] = useState(null);
  const [succes, setSucces] = useState(null);
  const [envoi, setEnvoi] = useState(false);

  // Filtres rapides pour repérer immédiatement les Chefs d'équipe, Techniciens, etc.
  const [filtreRole, setFiltreRole] = useState('tous');
  const [recherche, setRecherche] = useState('');

  // Modale d'édition complète (Nom, Identifiant, Rôle, Ville, Équipe, Nouveau Code / Mot de passe)
  const [compteEnEdition, setCompteEnEdition] = useState(null);
  const [afficherCodeEdit, setAfficherCodeEdit] = useState(true);
  const [editEnvoi, setEditEnvoi] = useState(false);
  const [editErreur, setEditErreur] = useState(null);

  // Modale Congé / Repos technicien
  const [reposModal, setReposModal] = useState(null);
  const [reposEnvoi, setReposEnvoi] = useState(false);

  async function enregistrerRepos(e) {
    e.preventDefault();
    if (!reposModal) return;
    setReposEnvoi(true);
    try {
      await api.post(`/comptes/${reposModal.id}/repos`, {
        en_repos: reposModal.en_repos,
        repos_motif: reposModal.repos_motif || 'Repos',
        repos_debut: reposModal.repos_debut || null,
        repos_fin: reposModal.repos_fin || null,
      });
      setReposModal(null);
      setSucces(reposModal.en_repos ? `${reposModal.nom} mis en ${reposModal.repos_motif || 'repos'}.` : `${reposModal.nom} remis disponible.`);
      comptes.recharger();
    } catch (err) {
      setErreur(err?.message || 'Impossible de mettre à jour le statut de repos.');
    } finally {
      setReposEnvoi(false);
    }
  }

  const lignesBrutes = Array.isArray(comptes.data?.data)
    ? comptes.data.data
    : (Array.isArray(comptes.data) ? comptes.data : []);
  const listeVilles = Array.isArray(villes.data) ? villes.data : (villes.data?.data ?? []);
  const listeEquipes = Array.isArray(equipes.data) ? equipes.data : (equipes.data?.data ?? []);

  const modsActifs = moi?.modules_actifs || moi?.entreprise?.modules_actifs || {};
  const estModeGfoSeul = Boolean(modsActifs.reseau_ftth) && modsActifs.raccordement === false;
  const rolesAutorisesForm = useMemo(() => {
    return ROLES_OPTIONS.filter((r) => {
      if (r.mod === 'all') return true;
      if (moi?.role === 'super_admin') return true;
      if (r.mod === 'raccordement') return modsActifs.raccordement !== false;
      return Boolean(modsActifs[r.mod]);
    });
  }, [moi?.role, modsActifs.raccordement, modsActifs.reseau_ftth, modsActifs.rh, modsActifs.comptabilite]);

  const statsRoles = useMemo(() => {
    const chefs = lignesBrutes.filter((c) => c.role === 'chef' || c.role === 'chef_equipe').length;
    const techs = lignesBrutes.filter((c) => c.role === 'technicien').length;
    const prestataires = lignesBrutes.filter((c) => c.role === 'prestataire').length;
    const gestion = lignesBrutes.filter((c) => ['rh', 'comptable'].includes(c.role)).length;
    const encadrement = lignesBrutes.filter((c) =>
      ['admin', 'super_admin', 'gfo', 'logistique', 'coordonnateur', 'superviseur', 'conformite', 'gestionnaire'].includes(c.role)
    ).length;
    return { total: lignesBrutes.length, chefs, techs, prestataires, gestion, encadrement };
  }, [lignesBrutes]);

  const lignesFiltrees = useMemo(() => {
    return lignesBrutes.filter((c) => {
      if (filtreRole === 'chef' && c.role !== 'chef' && c.role !== 'chef_equipe') return false;
      if (filtreRole === 'technicien' && c.role !== 'technicien') return false;
      if (filtreRole === 'prestataire' && c.role !== 'prestataire') return false;
      if (filtreRole === 'gestion' && !['rh', 'comptable'].includes(c.role)) return false;
      if (
        filtreRole === 'encadrement' &&
        !['admin', 'super_admin', 'gfo', 'logistique', 'coordonnateur', 'superviseur', 'conformite', 'gestionnaire'].includes(c.role)
      ) {
        return false;
      }
      if (recherche.trim()) {
        const q = recherche.toLowerCase().trim();
        const hay = `${c.nom || ''} ${c.identifiant || ''} ${c.role || ''} ${c.equipe?.nom || ''} ${c.ville?.nom || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [lignesBrutes, filtreRole, recherche]);

  async function creer(e) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      await api.post('/comptes', {
        ...form,
        ville_id: form.ville_id ? Number(form.ville_id) : null,
        equipe_id: form.equipe_id ? Number(form.equipe_id) : null,
      });
      setSucces(`Compte "${form.nom}" (${form.identifiant}) créé avec succès.`);
      setForm({ identifiant: '', nom: '', password: '', role: 'technicien', ville_id: '', equipe_id: '' });
      comptes.recharger();
      equipes.recharger();
    } catch (err) {
      setErreur(
        err.corps?.errors
          ? Object.values(err.corps.errors).flat().join(' ')
          : (err.corps?.message ?? 'Échec de la création.')
      );
    } finally {
      setEnvoi(false);
    }
  }

  function ouvrirModalEdition(c) {
    setEditErreur(null);
    setAfficherCodeEdit(true);
    setCompteEnEdition({
      id: c.id,
      identifiant: c.identifiant || '',
      nom: c.nom || '',
      role: c.role === 'chef_equipe' ? 'chef' : (c.role || 'technicien'),
      ville_id: c.ville_id || c.ville?.id ? String(c.ville_id || c.ville?.id) : '',
      equipe_id: c.equipe_id || c.equipe?.id ? String(c.equipe_id || c.equipe?.id) : '',
      password: '',
    });
  }

  async function sauvegarderEdition(e) {
    e.preventDefault();
    if (!compteEnEdition) return;
    setEditErreur(null);
    setSucces(null);
    setEditEnvoi(true);
    try {
      const payload = {
        identifiant: compteEnEdition.identifiant.trim(),
        nom: compteEnEdition.nom.trim(),
        role: compteEnEdition.role,
        ville_id: compteEnEdition.ville_id ? Number(compteEnEdition.ville_id) : null,
        equipe_id: compteEnEdition.equipe_id ? Number(compteEnEdition.equipe_id) : null,
      };
      if (compteEnEdition.password.trim() !== '') {
        payload.password = compteEnEdition.password.trim();
      }
      await api.put(`/comptes/${compteEnEdition.id}`, payload);
      setSucces(
        compteEnEdition.password.trim() !== ''
          ? `Compte "${payload.nom}" mis à jour et nouveau code d'accès activé.`
          : `Informations et rôle de "${payload.nom}" mis à jour.`
      );
      setCompteEnEdition(null);
      comptes.recharger();
      equipes.recharger();
    } catch (err) {
      setEditErreur(
        err.corps?.errors
          ? Object.values(err.corps.errors).flat().join(' ')
          : (err.corps?.message ?? err.message ?? 'Échec de la modification.')
      );
    } finally {
      setEditEnvoi(false);
    }
  }

  async function supprimer(c) {
    if (c.id === moi?.id) return;
    if (!confirm(`Supprimer définitivement le compte ${c.nom} (${c.identifiant}) ?`)) return;
    try {
      await api.delete(`/comptes/${c.id}`);
      setSucces(`Compte ${c.identifiant} supprimé.`);
      comptes.recharger();
    } catch (err) {
      setErreur(err?.message || 'Impossible de supprimer ce compte.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Comptes d'accès</h1>
          <p className="text-xs text-slate-500">
            Gestion des utilisateurs et des accès de votre organisation.
          </p>
        </div>

        {/* Filtres rapides par rôle */}
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
          {[
            { id: 'tous', label: `Tous (${statsRoles.total})` },
            ...(!estModeGfoSeul ? [{ id: 'chef', label: `Chefs (${statsRoles.chefs})` }] : []),
            ...(modsActifs.reseau_ftth ? [{ id: 'prestataire', label: `Prestataires (${statsRoles.prestataires})` }] : []),
            { id: 'technicien', label: `Techniciens (${statsRoles.techs})` },
            ...((modsActifs.rh || modsActifs.comptabilite) ? [{ id: 'gestion', label: `RH / Compta (${statsRoles.gestion})` }] : []),
            { id: 'encadrement', label: `Encadrement (${statsRoles.encadrement})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFiltreRole(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                filtreRole === tab.id
                  ? 'bg-[#142D4E] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {succes && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-900">
          {succes}
        </div>
      )}
      {erreur && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800">
          {erreur}
        </div>
      )}

      {/* Formulaire de création d'un nouveau compte */}
      <form
        onSubmit={creer}
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7"
      >
        <Champ
          label="Identifiant *"
          required
          placeholder="Identifiant"
          value={form.identifiant}
          onChange={(e) => setForm({ ...form, identifiant: e.target.value })}
        />
        <Champ
          label="Nom complet *"
          required
          placeholder="Nom et prénom"
          value={form.nom}
          onChange={(e) => setForm({ ...form, nom: e.target.value })}
        />
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">Mot de passe *</span>
            <button
              type="button"
              onClick={() => {
                setForm({ ...form, password: genererCodeAcces() });
                setAfficherCodeCreation(true);
              }}
              className="text-[10px] font-bold text-sky-700 hover:underline"
            >
              Générer
            </button>
          </div>
          <div className="relative">
            <input
              type={afficherCodeCreation ? 'text' : 'password'}
              required
              minLength={4}
              placeholder="Mot de passe"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 pr-14 text-sm text-slate-900 shadow-sm outline-none focus:border-sky-500"
            />
            <button
              type="button"
              onClick={() => setAfficherCodeCreation((v) => !v)}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-500 hover:text-slate-800"
            >
              {afficherCodeCreation ? 'Cacher' : 'Voir'}
            </button>
          </div>
        </div>
        <Select
          label="Rôle *"
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value })}
        >
          {rolesAutorisesForm.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </Select>
        <Select
          label="Ville"
          value={form.ville_id}
          onChange={(e) => setForm({ ...form, ville_id: e.target.value })}
        >
          <option value="">Toutes les villes (National)</option>
          {listeVilles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.nom}
            </option>
          ))}
        </Select>
        <Select
          label={form.role === 'chef' ? "Équipe dirigée *" : 'Équipe'}
          value={form.equipe_id}
          onChange={(e) => setForm({ ...form, equipe_id: e.target.value })}
        >
          <option value="">Aucune équipe</option>
          {listeEquipes.map((eq) => (
            <option key={eq.id} value={eq.id}>
              {eq.nom}
            </option>
          ))}
        </Select>
        <div className="flex items-end">
          <Bouton type="submit" disabled={envoi} className="w-full">
            {envoi ? 'Création...' : 'Créer compte'}
          </Bouton>
        </div>
      </form>

      {/* Barre de recherche rapide */}
      <div className="flex items-center justify-between gap-3">
        <input
          type="text"
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
          placeholder="Rechercher un nom, identifiant, équipe ou ville..."
          className="w-full max-w-md rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-900 shadow-2xs outline-none focus:border-sky-500"
        />
        <span className="text-xs font-semibold text-slate-500">
          {lignesFiltrees.length} compte(s) affiché(s)
        </span>
      </div>

      {comptes.chargement && !comptes.data && <p className="text-slate-500 text-sm">Chargement des comptes…</p>}
      {comptes.data && (
        <Tableau
          lignes={lignesFiltrees}
          vide="Aucun compte ne correspond à ce filtre."
          colonnes={[
            {
              cle: 'identifiant',
              label: 'Identifiant',
              rendu: (c) => (
                <span className="font-mono text-xs font-bold text-slate-900">{c.identifiant}</span>
              ),
            },
            {
              cle: 'nom',
              label: 'Nom complet',
              rendu: (c) => (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-slate-800">{c.nom}</span>
                  {c.en_repos && (
                    <span className="rounded-full bg-amber-100 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                      {c.repos_motif || 'Repos'}{c.repos_fin ? ` · jusqu'au ${c.repos_fin}` : ''}
                    </span>
                  )}
                </div>
              ),
            },
            {
              cle: 'role',
              label: 'Rôle',
              rendu: (c) => <Badge valeur={c.role} />,
            },
            {
              cle: 'ville',
              label: 'Périmètre Ville',
              rendu: (c) =>
                c.ville ? (
                  <span className="font-semibold text-sky-700 text-xs">{c.ville.nom}</span>
                ) : (
                  <span className="text-xs text-slate-400 italic">Toutes villes</span>
                ),
            },
            {
              cle: 'equipe',
              label: 'Équipe rattachée',
              rendu: (c) =>
                c.equipe ? (
                  <span className="text-xs font-semibold text-slate-700">
                    {c.equipe.nom}
                    {(c.role === 'chef' || c.role === 'chef_equipe') && (
                      <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-800">
                        Chef
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-slate-400 text-xs">Non rattaché</span>
                ),
            },
            {
              cle: 'actions',
              label: 'Actions',
              rendu: (c) => (
                <div className="flex flex-wrap items-center gap-2">
                  <Bouton variante="secondaire" onClick={() => ouvrirModalEdition(c)}>
                    Modifier / Code
                  </Bouton>
                  <button
                    type="button"
                    onClick={() => {
                      const auj = new Date().toISOString().slice(0, 10);
                      setReposModal({
                        id: c.id,
                        nom: c.nom,
                        en_repos: !c.en_repos,
                        repos_motif: c.repos_motif || 'Repos',
                        repos_debut: c.repos_debut ? String(c.repos_debut).slice(0, 10) : auj,
                        repos_fin: c.repos_fin ? String(c.repos_fin).slice(0, 10) : auj,
                      });
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors ${
                      c.en_repos
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                    }`}
                  >
                    {c.en_repos ? 'Remettre actif' : 'Repos / Congé'}
                  </button>
                  {c.id !== moi?.id && c.role !== 'super_admin' && (
                    <Bouton variante="danger" onClick={() => supprimer(c)}>
                      Supprimer
                    </Bouton>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {/* Modale Congé / Repos */}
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
              {reposModal.en_repos ? `Mettre en repos : ${reposModal.nom}` : `Fin de repos : ${reposModal.nom}`}
            </h3>
            {reposModal.en_repos ? (
              <div className="space-y-3">
                <Select
                  label="Motif"
                  value={reposModal.repos_motif}
                  onChange={(e) => setReposModal({ ...reposModal, repos_motif: e.target.value })}
                >
                  <option value="Repos">Temps de repos</option>
                  <option value="Congé">Congé annuel</option>
                  <option value="Maladie">Arrêt maladie</option>
                  <option value="Permission">Permission</option>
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
                Confirmez la reprise d&apos;activité de <strong>{reposModal.nom}</strong> pour le dispatching et le terrain.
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

      {/* Modale Modification Compte (Nom, Identifiant, Rôle, Équipe, Ville, Nouveau Code) */}
      {compteEnEdition && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          onClick={() => setCompteEnEdition(null)}
        >
          <form
            onSubmit={sauvegarderEdition}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Modifier le compte : {compteEnEdition.nom}
                </h3>
                <p className="text-xs text-slate-500">
                  Modifiez le nom, le rôle, l'équipe ou définissez un nouveau code d'accès
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCompteEnEdition(null)}
                className="rounded-lg px-2.5 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
              >
                Fermer
              </button>
            </div>

            {editErreur && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">
                {editErreur}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Champ
                label="Nom complet *"
                required
                value={compteEnEdition.nom}
                onChange={(e) => setCompteEnEdition({ ...compteEnEdition, nom: e.target.value })}
              />
              <Champ
                label="Identifiant de connexion *"
                required
                value={compteEnEdition.identifiant}
                onChange={(e) => setCompteEnEdition({ ...compteEnEdition, identifiant: e.target.value })}
              />
              <Select
                label="Rôle *"
                value={compteEnEdition.role}
                onChange={(e) => setCompteEnEdition({ ...compteEnEdition, role: e.target.value })}
              >
                {ROLES_OPTIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>
              <Select
                label="Périmètre Ville"
                value={compteEnEdition.ville_id}
                onChange={(e) => setCompteEnEdition({ ...compteEnEdition, ville_id: e.target.value })}
              >
                <option value="">Toutes les villes (National)</option>
                {listeVilles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.nom}
                  </option>
                ))}
              </Select>
              <div className="sm:col-span-2">
                <Select
                  label={compteEnEdition.role === 'chef' ? "Équipe dirigée par ce Chef d'équipe" : 'Équipe rattachée'}
                  value={compteEnEdition.equipe_id}
                  onChange={(e) => setCompteEnEdition({ ...compteEnEdition, equipe_id: e.target.value })}
                >
                  <option value="">Aucune équipe</option>
                  {listeEquipes.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.nom}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-sky-950">
                  Changer le code d'accès / mot de passe (optionnel)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCompteEnEdition({ ...compteEnEdition, password: genererCodeAcces() });
                    setAfficherCodeEdit(true);
                  }}
                  className="rounded-md bg-white border border-sky-300 px-2 py-0.5 text-[11px] font-bold text-sky-800 hover:bg-sky-100"
                >
                  Générer un code à 6 chiffres
                </button>
              </div>
              <div className="relative">
                <input
                  type={afficherCodeEdit ? 'text' : 'password'}
                  minLength={4}
                  value={compteEnEdition.password}
                  onChange={(e) => setCompteEnEdition({ ...compteEnEdition, password: e.target.value })}
                  placeholder="Laisser vide pour conserver le code actuel"
                  className="w-full rounded-lg border border-sky-200 bg-white px-3 py-2 pr-16 text-sm font-mono text-slate-900 outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setAfficherCodeEdit((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 hover:text-slate-800"
                >
                  {afficherCodeEdit ? 'Cacher' : 'Voir'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Ce nouveau code sera actif immédiatement sur la Console Web et sur l'APK mobile.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <Bouton type="button" variante="neutre" onClick={() => setCompteEnEdition(null)}>
                Annuler
              </Bouton>
              <Bouton type="submit" disabled={editEnvoi}>
                {editEnvoi ? 'Enregistrement...' : 'Enregistrer les modifications'}
              </Bouton>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
