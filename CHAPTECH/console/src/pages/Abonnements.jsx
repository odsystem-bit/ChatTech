import { useState } from 'react';
import { api } from '../api.js';
import { Badge, Bouton, useCharge } from '../components/ui.jsx';

const ETATS = ['essai', 'actif', 'lecture_seule', 'suspendu'];

function LigneAbonnement({ ent, onMaj, onOuvrirPaiement }) {
  const [form, setForm] = useState({
    etat_abonnement: ent.etat_abonnement,
    fin_abonnement: ent.fin_abonnement?.slice(0, 10) ?? '',
    limite_equipes: ent.limite_equipes,
  });
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState(null);

  async function enregistrer() {
    setErreur(null);
    setEnvoi(true);
    try {
      await api.put(`/abonnements/${ent.id}`, {
        etat_abonnement: form.etat_abonnement,
        fin_abonnement: form.fin_abonnement || null,
        limite_equipes: Number(form.limite_equipes),
      });
      onMaj();
    } catch (err) {
      setErreur(err.corps?.message ?? 'Échec de la mise à jour.');
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <tr className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70 transition-colors">
      <td className="px-4 py-3 font-semibold text-slate-900">
        <div>
          <span>{ent.nom}</span>
          <p className="text-xs text-slate-400 font-normal">{ent.equipes_count ?? 0} équipe(s) active(s)</p>
        </div>
      </td>
      <td className="px-4 py-3">
        <select value={form.etat_abonnement}
          onChange={(e) => setForm({ ...form, etat_abonnement: e.target.value })}
          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-900 shadow-sm outline-none focus:border-sky-500">
          {ETATS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </td>
      <td className="px-4 py-3">
        <input type="date" value={form.fin_abonnement}
          onChange={(e) => setForm({ ...form, fin_abonnement: e.target.value })}
          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-900 shadow-sm outline-none focus:border-sky-500" />
      </td>
      <td className="px-4 py-3">
        <input type="number" min={1} value={form.limite_equipes}
          onChange={(e) => setForm({ ...form, limite_equipes: e.target.value })}
          className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-900 shadow-sm outline-none focus:border-sky-500 font-mono" />
      </td>
      <td className="px-4 py-3">
        <Badge valeur={ent.etat_abonnement} />
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          <Bouton onClick={enregistrer} disabled={envoi}>Enregistrer</Bouton>
          <Bouton variante="neutre" onClick={() => onOuvrirPaiement(ent)}>Moneroo</Bouton>
        </div>
        {erreur && <p className="mt-1 text-xs font-medium text-rose-600">{erreur}</p>}
      </td>
    </tr>
  );
}

export default function Abonnements() {
  const abonnements = useCharge(() => api.get('/abonnements'));
  const [modalPaiement, setModalPaiement] = useState(null);
  const [mois, setMois] = useState(1);
  const [nbEquipes, setNbEquipes] = useState(5);
  const [envoiPaiement, setEnvoiPaiement] = useState(false);
  const [resultatPaiement, setResultatPaiement] = useState(null);

  function ouvrirModalPaiement(ent) {
    setModalPaiement(ent);
    setNbEquipes(ent.limite_equipes || 5);
    setMois(1);
    setResultatPaiement(null);
  }

  // Calcul du tarif (§6 PLAN.md) : 10 000 FCFA/mois par palier de 5 équipes
  const montantCalcule = Math.ceil(Math.max(1, nbEquipes) / 5) * 10000 * Math.max(1, mois);

  async function genererLienPaiement(e) {
    e.preventDefault();
    setEnvoiPaiement(true);
    try {
      const res = await api.post('/abonnements/paiement', {
        mois: Number(mois),
        nb_equipes: Number(nbEquipes),
      });
      setResultatPaiement(res);
      abonnements.recharger();
    } catch (err) {
      alert(err.corps?.message || 'Erreur création paiement');
    } finally {
      setEnvoiPaiement(false);
    }
  }

  async function validerPaiementManuel() {
    if (!resultatPaiement?.paiement?.id) return;
    setEnvoiPaiement(true);
    try {
      await api.post('/abonnements/confirmer-manuel', {
        paiement_id: resultatPaiement.paiement.id,
      });
      alert('Paiement confirmé manuellement ! L\'abonnement est actif.');
      setModalPaiement(null);
      abonnements.recharger();
    } catch (err) {
      alert(err.corps?.message || 'Erreur confirmation');
    } finally {
      setEnvoiPaiement(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Abonnements des entreprises (SaaS)</h1>
        <p className="text-xs text-slate-500">
          Gestion des paliers tarifaires (10 000 FCFA/mois par tranche de 5 équipes), échéances et paiements Moneroo (§6 PLAN.md)
        </p>
      </div>

      {abonnements.chargement && <p className="text-slate-500">Chargement…</p>}
      {abonnements.data && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3">Entreprise</th>
                <th className="px-4 py-3">Statut d'accès</th>
                <th className="px-4 py-3">Date d'échéance</th>
                <th className="px-4 py-3">Max équipes</th>
                <th className="px-4 py-3">Badge</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(abonnements.data ?? []).map((ent) => (
                <LigneAbonnement
                  key={ent.id}
                  ent={ent}
                  onMaj={abonnements.recharger}
                  onOuvrirPaiement={ouvrirModalPaiement}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal Paiement & Renouvellement Moneroo */}
      {modalPaiement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Renouvellement Moneroo — {modalPaiement.nom}
                </h3>
                <p className="text-xs text-slate-500">Paiement Mobile Money / Carte bancaire</p>
              </div>
              <button
                type="button"
                onClick={() => setModalPaiement(null)}
                className="text-slate-400 hover:text-slate-700 font-bold text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <form onSubmit={genererLienPaiement} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Nombre de mois :
                </label>
                <select
                  value={mois}
                  onChange={(e) => setMois(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none"
                >
                  <option value={1}>1 mois</option>
                  <option value={3}>3 mois (Trimestre)</option>
                  <option value={6}>6 mois (Semestre)</option>
                  <option value={12}>12 mois (1 An)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Quota d'équipes max :
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={nbEquipes}
                  onChange={(e) => setNbEquipes(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 font-mono outline-none"
                />
                <span className="text-[11px] text-slate-400 mt-1 block">
                  1 à 5 équipes = 10 000 FCFA/mois • 6 à 10 = 20 000 FCFA/mois • etc.
                </span>
              </div>

              <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-center">
                <span className="text-xs text-slate-600 font-medium">Montant total de l'abonnement :</span>
                <p className="text-2xl font-extrabold font-mono text-[#142D4E] mt-0.5">
                  {montantCalcule.toLocaleString()} FCFA
                </p>
              </div>

              <div className="pt-2 flex flex-col gap-2">
                <Bouton type="submit" disabled={envoiPaiement}>
                  {envoiPaiement ? 'Génération…' : 'Générer la commande & Lien Moneroo'}
                </Bouton>

                {resultatPaiement && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-2 mt-2">
                    <p className="text-xs font-semibold text-emerald-800">
                      Commande Moneroo prête : <span className="font-mono">{resultatPaiement.paiement?.reference_moneroo}</span>
                    </p>
                    <div className="flex gap-2">
                      <a
                        href={resultatPaiement.checkout_url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex-1 text-center rounded-lg bg-emerald-700 text-white px-3 py-1.5 text-xs font-semibold hover:bg-emerald-800"
                      >
                        Ouvrir page de paiement
                      </a>
                      <button
                        type="button"
                        onClick={validerPaiementManuel}
                        className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                      >
                        Valider (Admin)
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
