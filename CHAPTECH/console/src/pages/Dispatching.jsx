import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, EtapeTerrainBadge, Bouton, Select, Tableau, useCharge } from '../components/ui.jsx';
import FicheDossierModal from '../components/FicheDossierModal.jsx';

export default function Dispatching() {
  const { compte } = useAuth();
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [villeId, setVilleId] = useState(compte.ville_id ? String(compte.ville_id) : '');
  const [onglet, setOnglet] = useState('jour'); // 'jour' | 'anterieurs'

  const villes = useCharge(() => api.get('/villes'));
  const dispatch = useCharge(
    () => api.get(`/dispatching?date=${date}${villeId ? `&ville_id=${villeId}` : ''}`),
    [date, villeId]
  );

  const [selectionEquipe, setSelectionEquipe] = useState({});
  const [reassignEquipe, setReassignEquipe] = useState({});
  const [motifNonTraite, setMotifNonTraite] = useState({});
  const [modalNonTraite, setModalNonTraite] = useState(null);
  const [dossierEnConsultation, setDossierEnConsultation] = useState(null);
  const [actionEnCours, setActionEnCours] = useState(false);

  // État de sélection groupée / distribution en masse
  const [selectionMultiple, setSelectionMultiple] = useState([]);
  const [equipeGroupee, setEquipeGroupee] = useState('');

  // Filtres avancés du dispatching
  const [filtreRecherche, setFiltreRecherche] = useState('');
  const [filtreEquipe, setFiltreEquipe] = useState('');
  const [filtreType, setFiltreType] = useState('');
  const [filtreEtapeTerrain, setFiltreEtapeTerrain] = useState('');

  // Modules Chap IA Dispatching (Extraction WhatsApp/CSV + Plan Prédictif Zone/EPI/Stock)
  const [iaImportOuvert, setIaImportOuvert] = useState(false);
  const [iaTexteBrut, setIaTexteBrut] = useState('');
  const [iaExtraits, setIaExtraits] = useState([]);
  const [iaPlan, setIaPlan] = useState(null);
  const [iaChargement, setIaChargement] = useState(false);

  async function extraireListeIa() {
    if (!iaTexteBrut.trim()) return;
    setIaChargement(true);
    try {
      const res = await api.post('/ai-admin/smart-dispatch', {
        mode: 'extract',
        raw_text: iaTexteBrut,
      });
      setIaExtraits(res.dossiers || []);
    } catch (err) {
      alert(err?.message || 'Erreur lors de l\'extraction Chap IA.');
    } finally {
      setIaChargement(false);
    }
  }

  async function creerDossiersExtraitsIa() {
    if (iaExtraits.length === 0) return;
    setIaChargement(true);
    try {
      const res = await api.post('/ai-admin/smart-dispatch', {
        mode: 'create_extracted',
        dossiers: iaExtraits,
      });
      alert(res.message || 'Dossiers importés avec succès.');
      setIaExtraits([]);
      setIaTexteBrut('');
      setIaImportOuvert(false);
      dispatch.recharger();
    } catch (err) {
      alert(err?.message || 'Erreur création des dossiers extraits.');
    } finally {
      setIaChargement(false);
    }
  }

  async function calculerPlanPredictifIa() {
    setIaChargement(true);
    try {
      const res = await api.post('/ai-admin/smart-dispatch', { mode: 'plan' });
      setIaPlan(res);
    } catch (err) {
      alert(err?.message || 'Erreur calcul du plan prédictif Chap IA.');
    } finally {
      setIaChargement(false);
    }
  }

  async function confirmerPlanPredictifIa() {
    if (!iaPlan?.propositions?.length) return;
    setIaChargement(true);
    try {
      const res = await api.post('/ai-admin/executer-action', {
        code: 'appliquer_plan_dispatch',
        payload: { assignations: iaPlan.propositions },
      });
      alert(res.message || 'Plan prédictif appliqué.');
      setIaPlan(null);
      dispatch.recharger();
    } catch (err) {
      alert(err?.message || 'Erreur application du plan IA.');
    } finally {
      setIaChargement(false);
    }
  }

  const data = dispatch.data;
  const aDispatcher = data?.a_dispatcher ?? [];
  const dispatches = data?.dispatches ?? [];
  const equipes = data?.equipes ?? [];
  const anterieurs = data?.anterieurs_non_termines ?? [];
  const enCoursTerrain = data?.en_cours_terrain ?? dispatches.filter(d => d.statut === 'en_cours' || ['en_route', 'sur_place', 'accepte'].includes(d.etape_terrain));
  const totaux = data?.totaux ?? { a_dispatcher: 0, dispatches: 0, en_cours: 0, anterieurs: 0 };

  const matcherDossier = (d, isAttente = false) => {
    if (!isAttente && filtreEquipe && String(d.equipe_id) !== String(filtreEquipe)) {
      return false;
    }
    if (filtreType) {
      const type = d.type_intervention || (d.is_sav ? 'sav' : 'raccordement');
      if (type !== filtreType) return false;
    }
    if (filtreEtapeTerrain) {
      const etape = d.etape_terrain || (d.statut === 'termine' || d.statut_distribution === 'termine' ? 'cloture' : 'accepte');
      if (etape !== filtreEtapeTerrain) return false;
    }
    if (filtreRecherche) {
      const q = filtreRecherche.toLowerCase().trim();
      const nom = String(d.client_nom || d.nom_client || '').toLowerCase();
      const tel = String(d.client_tel || d.mobile || '').toLowerCase();
      const adr = String(d.adresse || '').toLowerCase();
      const fat = String(d.fat_ref || '').toLowerCase();
      const id = String(d.id || '').toLowerCase();
      const eq = String(d.equipe?.nom || '').toLowerCase();
      if (!nom.includes(q) && !tel.includes(q) && !adr.includes(q) && !fat.includes(q) && !id.includes(q) && !eq.includes(q)) {
        return false;
      }
    }
    return true;
  };

  const aDispatcherFiltres = aDispatcher.filter(d => matcherDossier(d, true));
  const dispatchesFiltres = dispatches.filter(d => matcherDossier(d, false));
  const enCoursTerrainFiltres = enCoursTerrain.filter(d => matcherDossier(d, false));
  const anterieursFiltres = anterieurs.filter(d => matcherDossier(d, false));

  async function assigner(dossierId) {
    const eqId = selectionEquipe[dossierId];
    if (!eqId) {
      alert('Veuillez sélectionner une équipe pour ce dossier.');
      return;
    }
    setActionEnCours(true);
    try {
      await api.post(`/dispatching/${dossierId}/assigner`, {
        equipe_id: Number(eqId),
      });
      dispatch.recharger();
    } catch (err) {
      alert(err.corps?.error ?? 'Erreur lors du dispatching.');
    } finally {
      setActionEnCours(false);
    }
  }

  async function assignerGroupe() {
    if (!equipeGroupee || selectionMultiple.length === 0) return;
    setActionEnCours(true);
    try {
      for (const dId of selectionMultiple) {
        await api.post(`/dispatching/${dId}/assigner`, {
          equipe_id: Number(equipeGroupee),
        });
      }
      setSelectionMultiple([]);
      setEquipeGroupee('');
      dispatch.recharger();
    } catch (err) {
      alert(err.corps?.error ?? "Erreur lors de l'affectation groupée.");
    } finally {
      setActionEnCours(false);
    }
  }

  async function lancerDispatchingAutomatique() {
    if (equipes.length === 0 || aDispatcher.length === 0) return;
    if (!confirm(`Lancer le dispatching automatique de ${aDispatcher.length} dossier(s) sur les ${equipes.length} équipe(s) disponible(s) ?`)) return;
    setActionEnCours(true);
    try {
      const res = await api.post('/dispatching/auto', {
        date,
        ville_id: villeId ? Number(villeId) : null,
      });
      alert(res.message || 'Dispatching automatique effectué avec succès.');
      setSelectionMultiple([]);
      dispatch.recharger();
    } catch (err) {
      alert(err.corps?.error ?? err.message ?? 'Erreur lors du dispatching automatique.');
    } finally {
      setActionEnCours(false);
    }
  }

  async function retirer(dossierId) {
    if (!confirm('Retirer ce dossier de l’équipe actuelle ? Il disparaîtra immédiatement de son application FibreTrack.')) return;
    setActionEnCours(true);
    try {
      await api.post(`/dispatching/${dossierId}/retirer`);
      dispatch.recharger();
    } catch (e) {
      alert(e.message || 'Erreur lors du retrait du dossier.');
    } finally {
      setActionEnCours(false);
    }
  }

  async function reassigner(dossierId, reprogrammerAujourdhui = false) {
    const eqId = reassignEquipe[dossierId];
    if (!eqId) {
      alert('Veuillez sélectionner la nouvelle équipe.');
      return;
    }
    setActionEnCours(true);
    try {
      await api.post(`/dispatching/${dossierId}/reassigner`, {
        equipe_id: Number(eqId),
        reprogrammer_aujourdhui: reprogrammerAujourdhui,
      });
      dispatch.recharger();
    } catch (err) {
      alert(err.corps?.error ?? 'Erreur lors de la réattribution.');
    } finally {
      setActionEnCours(false);
    }
  }

  async function soumettreNonTraite(e) {
    e.preventDefault();
    if (!modalNonTraite) return;
    const motif = motifNonTraite[modalNonTraite.id];
    if (!motif || !motif.trim()) {
      alert('Le motif de non-traitement est obligatoire.');
      return;
    }
    setActionEnCours(true);
    try {
      await api.post(`/dispatching/${modalNonTraite.id}/declarer-non-traite`, {
        motif: motif.trim(),
      });
      setModalNonTraite(null);
      dispatch.recharger();
    } catch (err) {
      alert(err.corps?.error ?? 'Erreur.');
    } finally {
      setActionEnCours(false);
    }
  }

  const listeVilles = villes.data ?? [];

  return (
    <div className="space-y-6">
      {/* En-tête */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dispatching des dossiers</h1>
          <p className="text-xs text-slate-500">
            Affectation et répartition des interventions aux équipes terrain en temps réel
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Bouton
            variante="neutre"
            onClick={() => setIaImportOuvert((v) => !v)}
          >
            Importer Liste IA (WhatsApp / Texte)
          </Bouton>
          <Bouton
            variante="primaire"
            disabled={iaChargement}
            onClick={calculerPlanPredictifIa}
          >
            {iaChargement ? 'Calcul IA...' : 'Plan Prédictif Chap IA'}
          </Bouton>
          {aDispatcher.length > 0 && equipes.length > 0 && (
            <Bouton
              variante="primaire"
              disabled={actionEnCours}
              onClick={lancerDispatchingAutomatique}
              className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
              title="Répartit automatiquement tous les dossiers en attente entre les équipes selon leur charge du jour"
            >
              ⚡ Dispatching Automatique ({aDispatcher.length})
            </Bouton>
          )}
          <label className="text-xs font-semibold text-slate-600">
            Date :
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="ml-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 shadow-sm outline-none focus:border-sky-500"
            />
          </label>

          {!compte.ville_id && (
            <label className="text-xs font-semibold text-slate-600">
              Ville :
              <select
                value={villeId}
                onChange={(e) => setVilleId(e.target.value)}
                className="ml-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 shadow-sm outline-none focus:border-sky-500"
              >
                <option value="">Toutes les villes</option>
                {listeVilles.map((v) => (
                  <option key={v.id} value={v.id}>{v.nom}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      {/* Charges des équipes disponibles */}
      {iaImportOuvert && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Import Chap IA (WhatsApp, CSV)</h3>
              <p className="text-xs text-slate-500">Collez une liste pour extraire clients et FAT.</p>
            </div>
            <button type="button" onClick={() => setIaImportOuvert(false)} className="text-xs font-bold text-slate-500 hover:text-slate-800">
              Fermer
            </button>
          </div>
          <textarea
            rows={4}
            value={iaTexteBrut}
            onChange={(e) => setIaTexteBrut(e.target.value)}
            placeholder="Exemple : M. HOUNGBEDJI Paul 0197123456 Akpakpa PK6 pres pharmacie - Raccordement..."
            className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Bouton disabled={iaChargement || !iaTexteBrut.trim()} onClick={extraireListeIa}>
              {iaChargement ? 'Extraction IA...' : 'Extraire les dossiers'}
            </Bouton>
            {iaExtraits.length > 0 && (
              <Bouton onClick={creerDossiersExtraitsIa} disabled={iaChargement}>
                Créer ces {iaExtraits.length} dossier(s) en 1 clic
              </Bouton>
            )}
          </div>
          {iaExtraits.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-3 py-2 text-left">Client</th>
                    <th className="px-3 py-2 text-left">Téléphone</th>
                    <th className="px-3 py-2 text-left">Adresse / Quartier</th>
                    <th className="px-3 py-2 text-left">Ville</th>
                    <th className="px-3 py-2 text-left">FAT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {iaExtraits.map((ex, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-1.5 font-semibold">{ex.client_nom}</td>
                      <td className="px-3 py-1.5">{ex.client_tel || '-'}</td>
                      <td className="px-3 py-1.5">{ex.adresse}</td>
                      <td className="px-3 py-1.5">{ex.ville_nom || '-'}</td>
                      <td className="px-3 py-1.5 font-mono">{ex.fat_ref || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {iaPlan && (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Plan Prédictif Chap IA ({iaPlan.propositions?.length || 0} proposition(s))
              </h3>
              <p className="text-xs text-slate-600">
                Calculé selon la ville, la validation EPI du matin, la disponibilité du stock équipe et la charge active.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {iaPlan.propositions?.length > 0 && (
                <Bouton disabled={iaChargement} onClick={confirmerPlanPredictifIa}>
                  Confirmer et Assigner tout ({iaPlan.propositions.length})
                </Bouton>
              )}
              <button type="button" onClick={() => setIaPlan(null)} className="rounded-lg bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 border border-slate-200">
                Fermer
              </button>
            </div>
          </div>

          {(!iaPlan.propositions || iaPlan.propositions.length === 0) ? (
            <p className="text-xs text-slate-600">Aucun dossier non assigné en attente pour le moment.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-3 py-2 text-left">Client</th>
                    <th className="px-3 py-2 text-left">Adresse</th>
                    <th className="px-3 py-2 text-left">Équipe proposée</th>
                    <th className="px-3 py-2 text-left">Contrôles IA</th>
                    <th className="px-3 py-2 text-left">Justification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {iaPlan.propositions.map((p, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-semibold">{p.client_nom}</td>
                      <td className="px-3 py-2 text-slate-600">{p.adresse}</td>
                      <td className="px-3 py-2 font-bold text-indigo-900">{p.equipe_nom}</td>
                      <td className="px-3 py-2 space-x-1">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${p.epi_ok ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                          {p.epi_ok ? 'EPI OK' : 'EPI Attente'}
                        </span>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${p.stock_ok ? 'bg-sky-100 text-sky-800' : 'bg-slate-100 text-slate-600'}`}>
                          {p.stock_ok ? 'Stock OK' : 'Stock bas'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-500">{p.justification}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Équipes disponibles & Charge du jour ({date})
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {equipes.length === 0 && (
            <p className="col-span-full text-xs text-slate-400 italic">
              Aucune équipe active trouvée pour cette sélection.
            </p>
          )}
          {equipes.map((eq) => {
            const charge = eq.charge_jour ?? 0;
            const badgeColor =
              charge === 0
                ? 'text-emerald-800 border-emerald-200 bg-emerald-50/60'
                : charge <= 3
                ? 'text-sky-800 border-sky-200 bg-sky-50/60'
                : 'text-amber-800 border-amber-200 bg-amber-50/60';

            return (
              <div
                key={eq.id}
                className={`rounded-xl border p-3 flex flex-col justify-between shadow-sm ${badgeColor}`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <p className="font-semibold text-sm truncate">{eq.nom}</p>
                    {eq.en_repos && (
                      <span className="shrink-0 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        {eq.repos_motif || 'Repos'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs opacity-80 truncate">
                    Chef : {eq.chef?.nom ?? 'Non assigné'}
                  </p>
                </div>
                <div className="mt-2 flex items-center justify-between border-t border-slate-200/60 pt-2">
                  <span className="text-xs font-medium">Dossiers :</span>
                  <span className="font-bold text-sm">{charge}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Onglets Jour vs En Cours vs Antérieurs */}
      <div className="flex border-b border-slate-200 space-x-4 overflow-x-auto">
        <button
          onClick={() => setOnglet('jour')}
          className={`pb-2 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
            onglet === 'jour'
              ? 'border-[#142D4E] text-[#142D4E]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Dossiers du jour ({totaux.a_dispatcher} à dispatcher / {totaux.dispatches} attribués)
        </button>

        <button
          onClick={() => setOnglet('en_cours')}
          className={`pb-2 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap ${
            onglet === 'en_cours'
              ? 'border-sky-600 text-sky-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <span>⚡ En cours terrain</span>
          {enCoursTerrain.length > 0 && (
            <span className="rounded-full bg-sky-100 border border-sky-300 px-2 py-0.5 text-xs font-bold text-sky-800 animate-pulse">
              {enCoursTerrain.length}
            </span>
          )}
        </button>

        <button
          onClick={() => setOnglet('anterieurs')}
          className={`pb-2 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap ${
            onglet === 'anterieurs'
              ? 'border-amber-600 text-amber-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Reliquats antérieurs non clôturés
          {totaux.anterieurs > 0 && (
            <span className="rounded-full bg-amber-100 border border-amber-200 px-2 py-0.5 text-xs font-bold text-amber-800">
              {totaux.anterieurs}
            </span>
          )}
        </button>
      </div>

      {/* ========================================================================= */}
      {/* BARRE DE FILTRES MULTI-CRITÈRES DU DISPATCHING                            */}
      {/* ========================================================================= */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-2.5 w-2.5 rounded-full bg-sky-500" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Filtres d'affichage & Recherche rapide
            </h3>
          </div>
          {(filtreRecherche || filtreEquipe || filtreType || filtreEtapeTerrain) && (
            <button
              onClick={() => {
                setFiltreRecherche('');
                setFiltreEquipe('');
                setFiltreType('');
                setFiltreEtapeTerrain('');
              }}
              className="text-xs font-semibold text-rose-600 hover:text-rose-800 transition cursor-pointer"
            >
              ✕ Réinitialiser les filtres
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
              Recherche Client / Réf / Tél
            </label>
            <input
              type="text"
              placeholder="Ex: Nom, Réf FAT, tél..."
              value={filtreRecherche}
              onChange={(e) => setFiltreRecherche(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-sky-500 focus:bg-white transition"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
              Filtrer par Équipe
            </label>
            <select
              value={filtreEquipe}
              onChange={(e) => setFiltreEquipe(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-sky-500 focus:bg-white transition"
            >
              <option value="">Toutes les équipes</option>
              {equipes.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.nom} ({eq.charge_jour ?? 0} dossiers)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
              Type d'intervention
            </label>
            <select
              value={filtreType}
              onChange={(e) => setFiltreType(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-sky-500 focus:bg-white transition"
            >
              <option value="">Tous les types</option>
              <option value="raccordement">Raccordement standard</option>
              <option value="sav">SAV / Dépannage</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
              Étape Terrain
            </label>
            <select
              value={filtreEtapeTerrain}
              onChange={(e) => setFiltreEtapeTerrain(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-sky-500 focus:bg-white transition"
            >
              <option value="">Toutes les étapes terrain</option>
              <option value="accepte">1. Accepté / Pris en charge</option>
              <option value="en_route">2. 🚗 En route vers le client</option>
              <option value="sur_place">3. 📍 Sur place / En intervention</option>
              <option value="cloture">4. 📋 Clôturé avec succès</option>
            </select>
          </div>
        </div>
      </div>

      {dispatch.chargement && <p className="text-slate-500">Chargement…</p>}

      {onglet === 'jour' && data && (
        <div className="space-y-6">
          {/* 1. Dossiers en attente de dispatching */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <span>
                  Dossiers en attente de dispatching ({aDispatcherFiltres.length}
                  {aDispatcherFiltres.length !== aDispatcher.length ? ` sur ${aDispatcher.length}` : ''})
                </span>
              </h3>

              {/* Barre d'action groupée & répartition équitable */}
              {aDispatcher.length > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                  {selectionMultiple.length > 0 && (
                    <div className="flex items-center gap-2">
                      <select
                        value={equipeGroupee}
                        onChange={(e) => setEquipeGroupee(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 shadow-sm outline-none focus:border-sky-500"
                      >
                        <option value="">- Affecter sélection à l'équipe -</option>
                        {equipes.map((eq) => (
                          <option key={eq.id} value={eq.id}>
                            {eq.nom} ({eq.charge_jour} dossiers)
                          </option>
                        ))}
                      </select>
                      <Bouton
                        variante="primaire"
                        disabled={actionEnCours || !equipeGroupee}
                        onClick={assignerGroupe}
                      >
                        Assigner {selectionMultiple.length} dossier{selectionMultiple.length > 1 ? 's' : ''}
                      </Bouton>
                    </div>
                  )}

                  {aDispatcher.length > 0 && equipes.length > 0 && (
                    <Bouton
                      variante="neutre"
                      disabled={actionEnCours}
                      onClick={lancerDispatchingAutomatique}
                      title="Distribue automatiquement tous les dossiers en attente entre les équipes disponibles"
                    >
                      ⚡ Répartir automatiquement ({aDispatcher.length} dossiers sur {equipes.length} équipe{equipes.length > 1 ? 's' : ''})
                    </Bouton>
                  )}
                </div>
              )}
            </div>

            <Tableau
              lignes={aDispatcherFiltres}
              vide={filtreRecherche || filtreType || filtreEquipe || filtreEtapeTerrain ? "Aucun dossier ne correspond à vos filtres de recherche." : "Aucun dossier en attente d'affectation pour cette journée."}
              colonnes={[
                {
                  cle: 'selection',
                  label: (
                    <input
                      type="checkbox"
                      checked={selectionMultiple.length === aDispatcher.length && aDispatcher.length > 0}
                      onChange={(e) => {
                        if (e.target.checked) setSelectionMultiple(aDispatcher.map((d) => d.id));
                        else setSelectionMultiple([]);
                      }}
                      className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                      title="Tout sélectionner"
                    />
                  ),
                  rendu: (d) => (
                    <input
                      type="checkbox"
                      checked={selectionMultiple.includes(d.id)}
                      onChange={(e) => {
                        if (e.target.checked) setSelectionMultiple([...selectionMultiple, d.id]);
                        else setSelectionMultiple(selectionMultiple.filter((id) => id !== d.id));
                      }}
                      className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                  ),
                },
                { cle: 'client_nom', label: 'Client', rendu: (d) => (
                  <div
                    onClick={() => setDossierEnConsultation(d)}
                    className="cursor-pointer group"
                    title="Cliquer pour ouvrir la fiche détaillée complète"
                  >
                    <p className="font-semibold text-slate-900 group-hover:text-sky-700 group-hover:underline flex items-center gap-1.5">
                      <span>{d.client_nom}</span>
                      <span className="text-[9.5px] font-bold text-sky-600 bg-sky-50 px-1 py-0.2 rounded border border-sky-200 opacity-80 group-hover:opacity-100">Détails</span>
                    </p>
                    <p className="text-xs text-slate-500">{d.client_tel || d.mobile || '-'}</p>
                  </div>
                )},
                { cle: 'fat_msan', label: 'FAT & MSAN', rendu: (d) => (
                  <div className="text-xs">
                    {d.fat_ref && (
                      <div className="flex items-center gap-1">
                        <span className="font-mono font-bold text-purple-800">{d.fat_ref}</span>
                        {d.latitude_fat && d.longitude_fat ? (
                          <a
                            href={`/cartographie?dossierId=${d.id}`}
                            className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-200 hover:bg-emerald-100"
                            title={`Position GPS : ${Number(d.latitude_fat).toFixed(5)}, ${Number(d.longitude_fat).toFixed(5)}`}
                          >
                            📍 GPS OK
                          </a>
                        ) : (
                          <span
                            className="text-[9.5px] text-amber-700 bg-amber-50 px-1 py-0.2 rounded border border-amber-200"
                            title="Position non enregistrée, le technicien devra la relever"
                          >
                            À relever
                          </span>
                        )}
                      </div>
                    )}
                    {d.msan && <span className="font-mono font-semibold text-sky-700">MSAN: {d.msan}</span>}
                    {!d.fat_ref && !d.msan && <span className="text-slate-400">-</span>}
                  </div>
                )},
                { cle: 'ville', label: 'Ville', rendu: (d) => d.ville?.nom ?? '-' },
                { cle: 'adresse', label: 'Adresse / Zone', rendu: (d) => (
                  <span className="text-xs text-slate-600">{d.adresse || '-'}</span>
                )},
                { cle: 'action', label: 'Affecter à une équipe', rendu: (d) => (
                  <div className="flex items-center gap-2">
                    <select
                      value={selectionEquipe[d.id] ?? ''}
                      onChange={(e) => setSelectionEquipe({ ...selectionEquipe, [d.id]: e.target.value })}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 shadow-sm outline-none focus:border-sky-500"
                    >
                      <option value="">Choisir l'équipe</option>
                      {equipes.map((eq) => (
                        <option key={eq.id} value={eq.id}>
                          {eq.nom} ({eq.charge_jour} dossiers)
                        </option>
                      ))}
                    </select>
                    <Bouton
                      variante="primaire"
                      disabled={actionEnCours || !selectionEquipe[d.id]}
                      onClick={() => assigner(d.id)}
                    >
                      Dispatcher
                    </Bouton>
                  </div>
                )},
              ]}
            />
          </div>

          {/* 2. Dossiers déjà dispatchés */}
          <div className="space-y-3 pt-4 border-t border-slate-200">
            <h3 className="text-base font-semibold text-slate-900">
              Dossiers déjà dispatchés ({dispatchesFiltres.length}
              {dispatchesFiltres.length !== dispatches.length ? ` sur ${dispatches.length}` : ''})
            </h3>

            <Tableau
              lignes={dispatchesFiltres}
              vide={filtreRecherche || filtreType || filtreEquipe || filtreEtapeTerrain ? "Aucun dossier dispatché ne correspond à vos filtres." : "Aucun dossier encore dispatché aujourd'hui."}
              colonnes={[
                { cle: 'client_nom', label: 'Client', rendu: (d) => (
                  <div
                    onClick={() => setDossierEnConsultation(d)}
                    className="cursor-pointer group"
                    title="Cliquer pour ouvrir la fiche détaillée complète"
                  >
                    <p className="font-semibold text-slate-900 group-hover:text-sky-700 group-hover:underline flex items-center gap-1.5">
                      <span>{d.client_nom}</span>
                      <span className="text-[9.5px] font-bold text-sky-600 bg-sky-50 px-1 py-0.2 rounded border border-sky-200 opacity-80 group-hover:opacity-100">Détails</span>
                    </p>
                    <p className="text-xs text-slate-500">{d.client_tel || d.mobile || '-'}</p>
                  </div>
                )},
                { cle: 'fat_msan', label: 'FAT / MSAN', rendu: (d) => (
                  <div className="text-xs">
                    {d.fat_ref && (
                      <div className="flex items-center gap-1">
                        <span className="font-mono font-bold text-purple-800">{d.fat_ref}</span>
                        {d.latitude_fat && d.longitude_fat ? (
                          <a
                            href={`/cartographie?dossierId=${d.id}`}
                            className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-200 hover:bg-emerald-100"
                            title={`Position GPS : ${Number(d.latitude_fat).toFixed(5)}, ${Number(d.longitude_fat).toFixed(5)}`}
                          >
                            📍 GPS OK
                          </a>
                        ) : (
                          <span
                            className="text-[9.5px] text-amber-700 bg-amber-50 px-1 py-0.2 rounded border border-amber-200"
                            title="Position non enregistrée, le technicien devra la relever"
                          >
                            À relever
                          </span>
                        )}
                      </div>
                    )}
                    {d.msan && <span className="font-mono font-semibold text-sky-700">MSAN: {d.msan}</span>}
                    {!d.fat_ref && !d.msan && <span className="text-slate-400">-</span>}
                  </div>
                )},
                { cle: 'equipe', label: 'Équipe attribuée', rendu: (d) => (
                  <div>
                    <span className="font-semibold text-sky-700">{d.equipe?.nom ?? '-'}</span>
                    <p className="text-xs text-slate-500">Chef : {d.chef_nom ?? '-'}</p>
                  </div>
                )},
                { cle: 'statut_distribution', label: 'Statut & Étape', rendu: (d) => (
                  <div className="flex flex-col gap-1 items-start">
                    <Badge valeur={d.statut_distribution} />
                    <EtapeTerrainBadge intervention={d} />
                    {d.motif_non_traite && (
                      <p className="text-xs font-medium text-rose-600 mt-1 max-w-xs">{d.motif_non_traite}</p>
                    )}
                  </div>
                )},
                { cle: 'reassigner', label: 'Changer d’équipe', rendu: (d) => (
                  d.statut_distribution !== 'termine' && (
                    <div className="flex items-center gap-2">
                      <select
                        value={reassignEquipe[d.id] ?? ''}
                        onChange={(e) => setReassignEquipe({ ...reassignEquipe, [d.id]: e.target.value })}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 shadow-sm outline-none focus:border-sky-500"
                      >
                        <option value="">- Nouvelle équipe -</option>
                        {equipes.map((eq) => (
                          <option key={eq.id} value={eq.id}>
                            {eq.nom} ({eq.charge_jour} dossiers)
                          </option>
                        ))}
                      </select>
                      <Bouton
                        variante="neutre"
                        disabled={actionEnCours || !reassignEquipe[d.id]}
                        onClick={() => reassigner(d.id, false)}
                      >
                        Réaffecter
                      </Bouton>
                      <Bouton
                        variante="neutre"
                        disabled={actionEnCours}
                        onClick={() => retirer(d.id)}
                        title="Retirer ce dossier de l'équipe"
                      >
                        Retirer
                      </Bouton>
                    </div>
                  )
                )},
                { cle: 'non_traite', label: '', rendu: (d) => (
                  d.statut_distribution !== 'termine' && d.statut_distribution !== 'non_traite' && (
                    <Bouton
                      variante="danger"
                      onClick={() => {
                        setModalNonTraite(d);
                        setMotifNonTraite({ ...motifNonTraite, [d.id]: '' });
                      }}
                    >
                      Non traité
                    </Bouton>
                  )
                )},
              ]}
            />
          </div>
        </div>
      )}

      {/* 2. Onglet Dossiers En Cours Terrain */}
      {onglet === 'en_cours' && data && (
        <div className="space-y-3">
          <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-800 shadow-sm flex items-center justify-between flex-wrap gap-2">
            <span>
              ⚡ Ces dossiers sont activement en cours de réalisation sur le terrain (en route, sur place, ou en intervention).
            </span>
            <span className="font-bold text-sky-900 bg-white px-2.5 py-1 rounded-lg border border-sky-200">
              {enCoursTerrainFiltres.length} intervention{enCoursTerrainFiltres.length > 1 ? 's' : ''} active{enCoursTerrainFiltres.length > 1 ? 's' : ''}
            </span>
          </div>

          <Tableau
            lignes={enCoursTerrainFiltres}
            vide="Aucune intervention active en cours sur le terrain pour le moment."
            colonnes={[
              { cle: 'date_dossier', label: 'Date', rendu: (d) => (
                <span className="font-mono text-xs">{d.date_dossier || String(d.date || '').slice(0, 10) || '-'}</span>
              )},
              { cle: 'client_nom', label: 'Client', rendu: (d) => (
                <div
                  onClick={() => setDossierEnConsultation(d)}
                  className="cursor-pointer group"
                  title="Cliquer pour ouvrir la fiche détaillée complète"
                >
                  <p className="font-semibold text-slate-900 group-hover:text-sky-700 group-hover:underline flex items-center gap-1.5">
                    <span>{d.client_nom}</span>
                    <span className="text-[9.5px] font-bold text-sky-600 bg-sky-50 px-1 py-0.2 rounded border border-sky-200 opacity-80 group-hover:opacity-100">Détails</span>
                  </p>
                  <p className="text-xs text-slate-500">{d.client_tel || d.mobile || '-'}</p>
                </div>
              )},
              { cle: 'fat_msan', label: 'FAT / MSAN', rendu: (d) => (
                <div className="text-xs">
                  {d.fat_ref && <span className="font-mono font-bold text-purple-800">{d.fat_ref}</span>}
                  {d.msan && <span className="font-mono text-slate-600 ml-1">({d.msan})</span>}
                  {!d.fat_ref && !d.msan && <span className="text-slate-400">-</span>}
                </div>
              )},
              { cle: 'equipe', label: 'Équipe sur le terrain', rendu: (d) => (
                <div>
                  <span className="font-semibold text-sky-700">{d.equipe?.nom ?? '-'}</span>
                  <p className="text-xs text-slate-500">Chef : {d.chef_nom ?? '-'}</p>
                </div>
              )},
              { cle: 'etape_terrain', label: 'Étape Terrain', rendu: (d) => (
                <EtapeTerrainBadge intervention={d} />
              )},
              { cle: 'action', label: 'Actions', rendu: (d) => (
                <Bouton
                  variante="secondaire"
                  onClick={() => setDossierEnConsultation(d)}
                >
                  Fiche Complète
                </Bouton>
              )},
            ]}
          />
        </div>
      )}

      {/* 3. Onglet Reliquats antérieurs non terminés */}
      {onglet === 'anterieurs' && data && (
        <div className="space-y-3">
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-800 shadow-sm">
            Ces dossiers proviennent de journées passées et n'ont pas été clôturés (non traités ou en cours).
            Vous pouvez les reprogrammer pour la journée d'aujourd'hui ({today}) en un clic en sélectionnant l'équipe d'affectation.
          </div>

          <Tableau
            lignes={anterieursFiltres}
            vide={filtreRecherche || filtreType || filtreEquipe || filtreEtapeTerrain ? "Aucun reliquat ne correspond à vos filtres." : "Aucun reliquat antérieur en souffrance. Tout est à jour !"}
            colonnes={[
              { cle: 'date_dossier', label: 'Date initiale', rendu: (d) => (
                <span className="font-mono text-xs font-semibold text-amber-800">{d.date_dossier}</span>
              )},
              { cle: 'client_nom', label: 'Client', rendu: (d) => (
                <div>
                  <p className="font-semibold text-slate-900">{d.client_nom}</p>
                  <p className="text-xs text-slate-500">{d.client_tel || d.mobile || '-'}</p>
                </div>
              )},
              { cle: 'ville', label: 'Ville', rendu: (d) => d.ville?.nom ?? '-' },
              { cle: 'equipe_precedente', label: 'Dernière équipe', rendu: (d) => (
                <span className="text-xs text-slate-600">{d.equipe?.nom ?? 'Non assignée'}</span>
              )},
              { cle: 'statut_distribution', label: 'Statut & Étape', rendu: (d) => (
                <div className="flex flex-col gap-1 items-start">
                  <Badge valeur={d.statut_distribution} />
                  <EtapeTerrainBadge intervention={d} />
                  {d.motif_non_traite && (
                    <p className="text-xs font-medium text-rose-600 mt-1 max-w-xs">{d.motif_non_traite}</p>
                  )}
                </div>
              )},
              { cle: 'action', label: 'Réattribuer pour aujourd’hui', rendu: (d) => (
                <div className="flex items-center gap-2">
                  <select
                    value={reassignEquipe[d.id] ?? ''}
                    onChange={(e) => setReassignEquipe({ ...reassignEquipe, [d.id]: e.target.value })}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 shadow-sm outline-none focus:border-sky-500"
                  >
                    <option value="">Choisir équipe</option>
                    {equipes.map((eq) => (
                      <option key={eq.id} value={eq.id}>
                        {eq.nom} ({eq.charge_jour} dossiers aujourd'hui)
                      </option>
                    ))}
                  </select>
                  <Bouton
                    variante="primaire"
                    disabled={actionEnCours || !reassignEquipe[d.id]}
                    onClick={() => reassigner(d.id, true)}
                  >
                    Reprogrammer
                  </Bouton>
                </div>
              )},
            ]}
          />
        </div>
      )}

      {/* Modal Déclarer Non Traité */}
      {modalNonTraite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <form
            onSubmit={soumettreNonTraite}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <h3 className="text-lg font-bold text-slate-900">
              Déclarer le dossier comme Non Traité
            </h3>
            <p className="text-xs text-slate-600">
              Client : <span className="text-slate-900 font-semibold">{modalNonTraite.client_nom}</span>
              <br />
              Ce dossier ne décrémentera aucun stock de matériel et sera conservé dans l'historique pour réaffectation.
            </p>

            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">Motif du non traitement * :</span>
              <textarea
                required
                rows={3}
                placeholder="ex: Client injoignable, client absent, refus d'installation..."
                value={motifNonTraite[modalNonTraite.id] ?? ''}
                onChange={(e) => setMotifNonTraite({ ...motifNonTraite, [modalNonTraite.id]: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900 shadow-sm outline-none focus:border-rose-500 focus:bg-white"
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <Bouton
                type="button"
                variante="neutre"
                onClick={() => setModalNonTraite(null)}
              >
                Annuler
              </Bouton>
              <Bouton
                type="submit"
                variante="danger"
                disabled={actionEnCours}
              >
                Confirmer Non Traité
              </Bouton>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
