import { useState } from 'react';
import { api } from '../api.js';
import { Badge, Bouton, Champ, Select, Tableau, useCharge } from '../components/ui.jsx';

export default function Audit() {
  const [action, setAction] = useState('');
  const [date, setDate] = useState('');
  const [page, setPage] = useState(1);
  const [detailLog, setDetailLog] = useState(null);
  const [sauvegardeEnCours, setSauvegardeEnCours] = useState(false);

  const params = new URLSearchParams();
  if (action) params.set('action', action);
  if (date) params.set('date', date);
  params.set('page', page);

  const logs = useCharge(() => api.get(`/audit/journal?${params}`), [action, date, page]);
  const donnees = logs.data;
  const liste = donnees?.data ?? [];

  async function telechargerSauvegarde() {
    setSauvegardeEnCours(true);
    try {
      await api.telecharger('/audit/sauvegarde', `sauvegarde_chaptech_${new Date().toISOString().slice(0, 10)}.json`);
      logs.recharger();
    } catch (err) {
      alert(err.message || 'Erreur lors du téléchargement de la sauvegarde.');
    } finally {
      setSauvegardeEnCours(false);
    }
  }

  function libelleAction(act) {
    switch (act) {
      case 'login': return { libelle: 'Connexion', style: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
      case 'login_plateforme_refuse': return { libelle: 'Échec Connexion', style: 'bg-rose-50 text-rose-700 border-rose-200' };
      case 'dotation_lot': return { libelle: 'Dotation Stock Équipe', style: 'bg-sky-50 text-sky-700 border-sky-200' };
      case 'import_stock': return { libelle: 'Import Inventaire Central', style: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
      case 'SAUVEGARDE_TELECHARGEE': return { libelle: 'Export Sauvegarde', style: 'bg-purple-50 text-purple-700 border-purple-200' };
      default: return { libelle: act, style: 'bg-slate-100 text-slate-700 border-slate-200' };
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Journal d'Audit & Sécurité</h1>
          <p className="text-xs text-slate-500">
            Traçabilité intégrale des opérations sensibles et sauvegarde de continuité d'activité (§8 PLAN.md, §13 ARCHITECTURE.md)
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Bouton
            variante="primaire"
            onClick={telechargerSauvegarde}
            desactive={sauvegardeEnCours}
          >
            {sauvegardeEnCours ? 'Génération de l\'archive…' : 'Sauvegarde Complète Tenant (JSON)'}
          </Bouton>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="w-56">
          <Select
            label="Filtrer par action"
            value={action}
            onChange={(e) => { setAction(e.target.value); setPage(1); }}
          >
            <option value="">Toutes les actions</option>
            <option value="login">Connexions</option>
            <option value="dotation_lot">Dotations de lot</option>
            <option value="import_stock">Imports inventaire</option>
            <option value="SAUVEGARDE_TELECHARGEE">Sauvegardes exportées</option>
          </Select>
        </div>
        <div className="w-48">
          <Champ
            type="date"
            label="Date précise"
            value={date}
            onChange={(e) => { setDate(e.target.value); setPage(1); }}
          />
        </div>
        {(action || date) && (
          <button
            onClick={() => { setAction(''); setDate(''); setPage(1); }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            Réinitialiser filtres
          </button>
        )}
      </div>

      {logs.chargement && <p className="text-sm text-slate-500">Chargement du journal d'audit…</p>}

      {donnees && (
        <>
          <Tableau
            lignes={liste}
            vide="Aucun enregistrement d'audit pour les critères demandés."
            colonnes={[
              { cle: 'date', label: 'Horodatage', rendu: (l) => (
                <span className="font-mono text-xs font-semibold text-slate-700">
                  {l.created_at ? l.created_at.slice(0, 19).replace('T', ' ') : '—'}
                </span>
              )},
              { cle: 'auteur', label: 'Utilisateur', rendu: (l) => (
                <div>
                  <div className="font-semibold text-slate-900">{l.auteur_nom}</div>
                  <div className="text-xs text-slate-500 font-mono">
                    {l.auteur_identifiant} · <span className="capitalize text-sky-700 font-semibold">{l.auteur_role}</span>
                  </div>
                </div>
              )},
              { cle: 'action', label: 'Action Réalisée', rendu: (l) => {
                const conf = libelleAction(l.action);
                return (
                  <span className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold ${conf.style}`}>
                    {conf.libelle}
                  </span>
                );
              }},
              { cle: 'cible', label: 'Cible', rendu: (l) => (
                <span className="text-xs text-slate-600 font-mono">
                  {l.cible_type ? `${l.cible_type} #${l.cible_id ?? '—'}` : '—'}
                </span>
              )},
              { cle: 'ip', label: 'Adresse IP', rendu: (l) => (
                <span className="font-mono text-xs text-slate-400">{l.ip || '—'}</span>
              )},
              { cle: 'details', label: 'Détails', rendu: (l) => (
                <button
                  onClick={() => setDetailLog(l)}
                  className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 hover:text-sky-700"
                >
                  Voir données
                </button>
              )},
            ]}
          />

          {donnees.last_page > 1 && (
            <div className="flex items-center gap-3 text-sm">
              <button
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-40"
              >
                ← Précédent
              </button>
              <span className="text-xs font-medium text-slate-500">
                Page {donnees.current_page} / {donnees.last_page}
              </span>
              <button
                disabled={page >= donnees.last_page}
                onClick={() => setPage(page + 1)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-40"
              >
                Suivant →
              </button>
            </div>
          )}
        </>
      )}

      {/* Modal Visualisation Détails Audit */}
      {detailLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Détail Entrée d'Audit #{detailLog.id}
                </h3>
                <p className="text-xs text-slate-500">
                  {detailLog.action} · {detailLog.created_at?.slice(0, 19).replace('T', ' ')}
                </p>
              </div>
              <button
                onClick={() => setDetailLog(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div><span className="text-slate-500">Auteur :</span> <span className="font-semibold text-slate-900">{detailLog.auteur_nom}</span></div>
                <div><span className="text-slate-500">Rôle :</span> <span className="font-semibold text-sky-700">{detailLog.auteur_role}</span></div>
                <div><span className="text-slate-500">IP Machine :</span> <span className="font-mono text-slate-800">{detailLog.ip || '—'}</span></div>
                <div><span className="text-slate-500">Cible :</span> <span className="font-mono text-slate-800">{detailLog.cible_type || '—'} ({detailLog.cible_id || '—'})</span></div>
              </div>

              <div>
                <p className="text-xs font-semibold text-slate-700 mb-1">Payload JSON :</p>
                <pre className="max-h-60 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800">
                  {JSON.stringify(detailLog.details, null, 2)}
                </pre>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-3 border-t border-slate-100 pt-3">
              <Bouton
                variante="neutre"
                onClick={() => setDetailLog(null)}
              >
                Fermer
              </Bouton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
