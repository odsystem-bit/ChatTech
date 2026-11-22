import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Badge, Bouton, useCharge } from '../components/ui.jsx';

export default function SuperAdminDashboard() {
  const [scanEnCours, setScanEnCours] = useState(false);
  const [resultatScan, setResultatScan] = useState(null);
  const [erreurAction, setErreurAction] = useState(null);

  // Charger les métriques système en temps réel
  const sante = useCharge(() => api.get('/superadmin/system-health'));
  // Charger les entreprises SaaS
  const entreprises = useCharge(() => api.get('/entreprises'));

  // Polling automatique de surveillance toutes les 5 secondes
  useEffect(() => {
    const timer = setInterval(() => {
      sante.recharger();
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  async function lancerScanIa() {
    setScanEnCours(true);
    setResultatScan(null);
    try {
      const res = await api.post('/superadmin/system-health/scan-ia', {});
      setResultatScan(res);
      sante.recharger();
    } catch (err) {
      alert("Échec du scan Sentinelle IA : " + (err.message || "Erreur de communication"));
    } finally {
      setScanEnCours(false);
    }
  }

  async function marquerResolu(erreurId) {
    try {
      await api.post(`/superadmin/system-health/resoudre-erreur/${erreurId}`, {});
      sante.recharger();
    } catch (err) {
      alert("Impossible de marquer l'erreur comme résolue.");
    }
  }

  const data = sante.data || {};
  const score = data.score_sante ?? 100;
  const statut = data.statut_global ?? 'optimal';

  const listeEntreprises = Array.isArray(entreprises.data)
    ? entreprises.data
    : (Array.isArray(entreprises.data?.data) ? entreprises.data.data : []);

  const scoreCouleur =
    score >= 85 ? 'text-emerald-500 border-emerald-500 bg-emerald-50/50' :
    score >= 60 ? 'text-amber-500 border-amber-500 bg-amber-50/50' :
    'text-rose-500 border-rose-500 bg-rose-50/50';

  return (
    <div className="space-y-8">
      {/* En-tête Tour de Contrôle */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-3">
            <span className="flex h-3 w-3 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500" />
            </span>
            <h1 className="text-2xl font-black tracking-tight text-slate-900">
              Tour de Contrôle Globale · IA Sentinelle
            </h1>
            <span className="rounded-full bg-indigo-50 px-3 py-0.5 text-xs font-bold text-indigo-700 border border-indigo-200">
              Super Admin Platform
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Surveillance algorithmique continue, télémétrie des pannes, intégrité multi-tenants et détection prédictive de saturation.
          </p>
        </div>

        <button
          onClick={lancerScanIa}
          disabled={scanEnCours}
          className="flex items-center justify-center gap-2 rounded-xl bg-[#142D4E] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-[#1a3861] transition-all disabled:opacity-50"
        >
          <svg className={`w-4 h-4 ${scanEnCours ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
          </svg>
          <span>{scanEnCours ? 'Diagnostic IA en cours…' : 'Lancer Scan IA Approfondi'}</span>
        </button>
      </div>

      {/* Résultat du Scan IA instantané */}
      {resultatScan && (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5 shadow-xs transition-all">
          <div className="flex items-center justify-between pb-3 border-b border-indigo-200/60">
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-sm text-indigo-950">Rapport Sentinelle IA Proactif</span>
              <span className="text-[11px] text-indigo-600 font-mono">
                Latence DB: {resultatScan.latence_db_ms}ms · {new Date(resultatScan.horodatage).toLocaleTimeString()}
              </span>
            </div>
            <button
              onClick={() => setResultatScan(null)}
              className="text-xs font-bold text-indigo-500 hover:text-indigo-800"
            >
              Fermer
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3 mt-3">
            {resultatScan.rapport?.map((r, i) => (
              <div key={i} className="rounded-xl bg-white p-3 border border-indigo-100 shadow-xs">
                <p className="text-[11px] font-bold text-slate-500">{r.titre}</p>
                <p className="text-sm font-black text-slate-900 mt-0.5">{r.valeur}</p>
                <p className="text-[11.5px] text-slate-600 mt-1">{r.detail}</p>
              </div>
            ))}
          </div>
          <div className="mt-3.5 pt-3 border-t border-indigo-100 text-xs text-indigo-900">
            <span className="font-bold">Recommandations IA : </span>
            {resultatScan.recommandations?.join(' · ')}
          </div>
        </div>
      )}

      {/* Cartes KPI Majeures */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Score Santé IA */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Santé Plateforme</p>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-3xl font-black text-slate-900">{score}%</span>
              <span className="text-xs font-bold capitalize text-slate-600">({statut})</span>
            </div>
            <p className="text-[11px] text-slate-500 mt-1">Algorithme Sentinelle continu</p>
          </div>
          <div className={`w-14 h-14 rounded-full border-4 flex items-center justify-center font-black text-lg ${scoreCouleur}`}>
            {score}
          </div>
        </div>

        {/* Base SQLite & Médias */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Base & Stockage</p>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-black text-slate-900">{data.base?.taille_formatee ?? '0 Mo'}</span>
            <span className="text-xs text-slate-500 font-semibold">+ {data.stockage_medias?.taille_formatee ?? '0 Mo'} médias</span>
          </div>
          <div className="flex items-center gap-1.5 mt-2 text-[11px]">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
            <span className="font-semibold text-slate-600">Intégrité SQLite : {data.integrite_base ?? 'OK'}</span>
          </div>
        </div>

        {/* Volume SaaS Global */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Tenants & Comptes</p>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-black text-slate-900">{data.statistiques?.entreprises_total ?? 0}</span>
            <span className="text-xs text-emerald-600 font-bold">({data.statistiques?.entreprises_actives ?? 0} actives)</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {data.statistiques?.comptes_total ?? 0} utilisateurs · {data.statistiques?.equipes_total ?? 0} équipes
          </p>
        </div>

        {/* Plantages & Télémétrie */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Erreurs & Bugs Sentinelle</p>
          <div className="flex items-baseline gap-2 mt-1">
            <span className={`text-2xl font-black ${data.erreurs?.non_resolues_count > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
              {data.erreurs?.non_resolues_count ?? 0}
            </span>
            <span className="text-xs text-slate-500 font-semibold">
              ({data.erreurs?.occurrences_totales ?? 0} occurrences)
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {data.erreurs?.non_resolues_count > 0 ? 'Action requise ci-dessous' : 'Zéro plantage bloquant'}
          </p>
        </div>
      </div>

      {/* Alertes Proactives Détectées par l'Algorithme */}
      {data.anomalies && data.anomalies.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 shadow-xs">
          <div className="flex items-center gap-2 mb-3">
            <svg className="w-5 h-5 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <h3 className="text-sm font-extrabold text-amber-950 uppercase tracking-wide">
              Anomalies Détectées par l&apos;Algorithme Sentinelle ({data.anomalies.length})
            </h3>
          </div>
          <div className="space-y-2">
            {data.anomalies.map((ano, idx) => (
              <div key={idx} className="flex items-center justify-between bg-white/90 p-3 rounded-xl border border-amber-200 text-xs">
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-0.5 rounded font-extrabold uppercase text-[10px] ${
                    ano.gravite === 'critique' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                  }`}>
                    {ano.gravite}
                  </span>
                  <span className="font-semibold text-slate-800">{ano.message}</span>
                </div>
                <span className="text-slate-400 font-mono text-[11px]">Type: {ano.type}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Grille : Entreprises Clients SaaS + Télémétrie des Erreurs */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Liste des Entreprises Tenants */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs flex flex-col">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Entreprises Clientes (Tenants)</h2>
              <p className="text-xs text-slate-500">Isolées par base et quotas contractuels</p>
            </div>
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">
              {listeEntreprises.length} abonnés
            </span>
          </div>

          <div className="mt-4 flex-1 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-400 font-bold uppercase text-[10px]">
                <tr>
                  <th className="p-2.5 rounded-l-lg">Entreprise</th>
                  <th className="p-2.5">Statut</th>
                  <th className="p-2.5">Quotas Équipes</th>
                  <th className="p-2.5 rounded-r-lg text-right">Créée le</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {listeEntreprises.map((ent) => (
                  <tr key={ent.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="p-2.5 font-bold text-slate-900">
                      <div>{ent.nom}</div>
                      <div className="text-[10px] text-slate-400 font-normal">ID: {ent.id}</div>
                    </td>
                    <td className="p-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                        ent.etat_abonnement === 'actif' ? 'bg-emerald-100 text-emerald-800' :
                        ent.etat_abonnement === 'essai' ? 'bg-sky-100 text-sky-800' : 'bg-slate-100 text-slate-700'
                      }`}>
                        {ent.etat_abonnement}
                      </span>
                    </td>
                    <td className="p-2.5 font-semibold text-slate-700">
                      {ent.equipes_count ?? 0} / {ent.limite_equipes ?? 'Illimité'}
                    </td>
                    <td className="p-2.5 text-right text-slate-400 font-mono text-[11px]">
                      {ent.created_at ? new Date(ent.created_at).toLocaleDateString() : 'N/A'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Télémétrie des Erreurs et Bugs Remontés */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs flex flex-col">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Journal des Erreurs Sentinelle</h2>
              <p className="text-xs text-slate-500">Traçage des plantages clients (Mobile & Web)</p>
            </div>
            <span className="rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1 text-xs font-bold text-rose-700">
              {data.erreurs?.non_resolues_count ?? 0} non résolue(s)
            </span>
          </div>

          <div className="mt-4 flex-1 space-y-3 overflow-y-auto max-h-[380px] pr-1">
            {(!data.erreurs?.liste || data.erreurs.liste.length === 0) ? (
              <div className="flex flex-col items-center justify-center py-12 text-slate-400 text-center">
                <svg className="w-10 h-10 text-emerald-400 mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <p className="text-xs font-bold text-slate-600">Aucun bug actif sur la plateforme</p>
                <p className="text-[11px] text-slate-400 mt-0.5">Toutes les sondes clients fonctionnent normalement.</p>
              </div>
            ) : (
              data.erreurs.liste.map((err) => (
                <div key={err.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs space-y-1.5 hover:border-slate-300 transition-colors">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[#142D4E] text-white px-1.5 py-0.5 font-bold text-[10px] uppercase font-mono">
                        {err.source}
                      </span>
                      <span className="font-extrabold text-slate-800 truncate max-w-[240px]">
                        {err.message}
                      </span>
                    </div>
                    <button
                      onClick={() => marquerResolu(err.id)}
                      className="rounded-lg bg-white border border-slate-200 px-2 py-1 text-[10.5px] font-bold text-slate-600 hover:text-emerald-600 hover:border-emerald-300 shadow-2xs"
                      title="Marquer comme résolu"
                    >
                      Résolu ✓
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                    <span>Occurrences: <strong className="text-slate-800">{err.occurrences}</strong></span>
                    <span>Dernière: {new Date(err.derniere_fois).toLocaleString()}</span>
                  </div>
                  {err.route && (
                    <div className="text-[10px] text-slate-400 truncate">
                      Route : {err.route}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
