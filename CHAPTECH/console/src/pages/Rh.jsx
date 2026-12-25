import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Bouton, Champ, Select, StatCard } from '../components/ui.jsx';

const API_ORIGIN = (import.meta.env.VITE_API_BASE || 'https://chaptech.fibretrack.mantota.com/api/v1').replace(/\/api\/v1\/?$/, '');

function fmtMontant(n) {
  return `${Math.round(Number(n || 0)).toLocaleString('fr-FR')} FCFA`;
}

export default function Rh() {
  const [mois, setMois] = useState(() => new Date().toISOString().slice(0, 7));
  const [data, setData] = useState(null);
  const [chargement, setChargement] = useState(true);
  const [onglet, setOnglet] = useState('personnel'); // personnel | paie | recrutement
  const [recherche, setRecherche] = useState('');
  const [erreur, setErreur] = useState('');
  const [succes, setSucces] = useState('');

  const [dossierModal, setDossierModal] = useState(null);
  const [savingDossier, setSavingDossier] = useState(false);
  const [uploadEnCours, setUploadEnCours] = useState('');

  const [paieForm, setPaieForm] = useState({
    compte_id: '',
    salaire_base: '',
    primes: '0',
    retenues: '0',
    cnss_salarie: '0',
    notes: '',
  });
  const [recrutForm, setRecrutForm] = useState({
    poste_recherche: '',
    nombre_postes: '1',
    urgence: 'normale',
    motif: '',
  });

  async function charger() {
    setChargement(true);
    try {
      const res = await api.get(`/rh/dashboard?mois=${encodeURIComponent(mois)}`);
      setData(res);
    } catch (e) {
      setErreur(e?.message || 'Impossible de charger les données RH.');
    } finally {
      setChargement(false);
    }
  }

  useEffect(() => {
    charger();
  }, [mois]);

  async function sauvegarderDossier(e) {
    e.preventDefault();
    if (!dossierModal) return;
    setSavingDossier(true);
    setErreur('');
    try {
      await api.post('/rh/dossiers', {
        compte_id: dossierModal.compte_id,
        poste: dossierModal.poste || null,
        type_contrat: dossierModal.type_contrat || 'CDD',
        date_arrivee: dossierModal.date_arrivee || null,
        date_debut_contrat: dossierModal.date_debut_contrat || null,
        date_fin_contrat: dossierModal.date_fin_contrat || null,
        salaire_base: Number(dossierModal.salaire_base || 0),
        cnss_inscrit: Boolean(dossierModal.cnss_inscrit),
        numero_cnss: dossierModal.numero_cnss || null,
        jours_conges_annuels: Number(dossierModal.jours_conges_annuels || 24),
        jours_conges_pris: Number(dossierModal.jours_conges_pris || 0),
        jours_conges_non_payes: Number(dossierModal.jours_conges_non_payes || 0),
        derniere_evaluation_note: dossierModal.derniere_evaluation_note || null,
        derniere_evaluation_date: dossierModal.derniere_evaluation_date || null,
        notes_rh: dossierModal.notes_rh || null,
      });
      setSucces(`Dossier RH de ${dossierModal.nom} enregistré.`);
      setDossierModal(null);
      charger();
    } catch (err) {
      setErreur(err?.message || 'Erreur lors de l\'enregistrement du dossier.');
    } finally {
      setSavingDossier(false);
    }
  }

  async function uploaderDoc(compteId, typeDoc, file) {
    if (!file) return;
    setUploadEnCours(typeDoc);
    setErreur('');
    try {
      const fd = new FormData();
      fd.append('type_doc', typeDoc);
      fd.append('fichier', file);
      const res = await api.post(`/rh/dossiers/${compteId}/document`, fd);
      setDossierModal((prev) => (prev ? { ...prev, documents: res.documents || prev.documents } : prev));
      setSucces('Document ajouté au dossier salarié.');
      charger();
    } catch (err) {
      setErreur(err?.message || 'Échec de l\'upload du document.');
    } finally {
      setUploadEnCours('');
    }
  }

  async function creerFichePaie(e) {
    e.preventDefault();
    setErreur('');
    try {
      await api.post('/rh/paie', {
        compte_id: Number(paieForm.compte_id),
        mois,
        salaire_base: Number(paieForm.salaire_base || 0),
        primes: Number(paieForm.primes || 0),
        retenues: Number(paieForm.retenues || 0),
        cnss_salarie: Number(paieForm.cnss_salarie || 0),
        notes: paieForm.notes || null,
      });
      setPaieForm({ compte_id: '', salaire_base: '', primes: '0', retenues: '0', cnss_salarie: '0', notes: '' });
      setSucces('Fiche de paie enregistrée.');
      charger();
    } catch (err) {
      setErreur(err?.message || 'Erreur lors de la création de la fiche de paie.');
    }
  }

  async function changerStatutPaie(id, statut) {
    await api.patch(`/rh/paie/${id}`, { statut });
    charger();
  }

  function imprimerBulletin(f) {
    const w = window.open('', '_blank', 'width=760,height=640');
    if (!w) return;
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Bulletin de paie ${f.employe_nom} ${f.mois}</title>
      <style>body{font-family:Arial,sans-serif;padding:28px;color:#0f172a}h1{color:#142D4E;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border:1px solid #cbd5e1;padding:10px;text-align:left}th{background:#f1f5f9}.net{font-size:18px;font-weight:bold;color:#142D4E;margin-top:18px}</style></head>
      <body><h1>Bulletin de Paie</h1><p>Période : <strong>${f.mois}</strong> · Salarié : <strong>${f.employe_nom}</strong> (${f.employe_role || '-'})</p>
      <table><tr><th>Rubrique</th><th>Montant</th></tr>
      <tr><td>Salaire de base</td><td>${fmtMontant(f.salaire_base)}</td></tr>
      <tr><td>Primes</td><td>+ ${fmtMontant(f.primes)}</td></tr>
      <tr><td>Retenues / Avances</td><td>- ${fmtMontant(f.retenues)}</td></tr>
      <tr><td>Cotisation CNSS salarié</td><td>- ${fmtMontant(f.cnss_salarie)}</td></tr>
      </table><p class="net">Net à payer : ${fmtMontant(f.net_a_payer)}</p>
      <p style="font-size:12px;color:#64748b">Statut : ${f.statut} ${f.date_paiement ? '· Payé le ' + f.date_paiement : ''}</p>
      <script>window.print();</script></body></html>`);
    w.document.close();
  }

  async function creerAlerteEffectif(e) {
    e.preventDefault();
    setErreur('');
    try {
      await api.post('/rh/alertes-effectif', {
        poste_recherche: recrutForm.poste_recherche,
        nombre_postes: Number(recrutForm.nombre_postes || 1),
        urgence: recrutForm.urgence,
        motif: recrutForm.motif || null,
      });
      setRecrutForm({ poste_recherche: '', nombre_postes: '1', urgence: 'normale', motif: '' });
      setSucces('Alerte de besoin en effectif transmise au DG.');
      charger();
    } catch (err) {
      setErreur(err?.message || 'Erreur lors de l\'enregistrement.');
    }
  }

  const employes = data?.employes || [];
  const q = recherche.trim().toLowerCase();
  const employesFiltres = employes.filter((e) => {
    if (!q) return true;
    return `${e.nom} ${e.poste || ''} ${e.role} ${e.equipe || ''}`.toLowerCase().includes(q);
  });
  const stats = data?.stats || {};
  const alertesContrats = data?.alertes_contrats || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#142D4E]">Ressources Humaines</h1>
          <p className="text-xs text-slate-500">Dossiers salariés, contrats, congés, paie et besoins en effectif</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="month"
            value={mois}
            onChange={(e) => setMois(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800"
          />
          <Bouton variante="neutre" onClick={charger}>Actualiser</Bouton>
        </div>
      </div>

      {erreur && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">{erreur}</div>}
      {succes && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700">{succes}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <StatCard titre="Personnel" valeur={stats.total_employes ?? 0} />
        <StatCard titre="En congé / repos" valeur={stats.en_repos_count ?? 0} statut={stats.en_repos_count > 0 ? 'alerte' : 'neutre'} />
        <StatCard titre="Contrats à échéance" valeur={stats.contrats_alerte ?? 0} statut={stats.contrats_alerte > 0 ? 'danger' : 'succes'} />
        <StatCard titre="Déclarés CNSS" valeur={stats.cnss_inscrits ?? 0} />
        <StatCard titre="Masse salariale" valeur={fmtMontant(stats.masse_salariale_mois)} />
      </div>

      {alertesContrats.length > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 space-y-2">
          <p className="text-xs font-extrabold uppercase tracking-wider text-rose-900">
            Alertes fin de contrat ({alertesContrats.length})
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {alertesContrats.map((a) => (
              <div key={a.compte_id} className="rounded-lg border border-rose-200 bg-white px-3 py-2 flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-slate-900">{a.nom}</p>
                  <p className="text-[11px] text-slate-500">Fin : {a.date_fin_contrat}</p>
                </div>
                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-extrabold text-rose-800">
                  {a.jours_restants < 0 ? 'Expiré' : `J-${a.jours_restants} (${a.niveau})`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex border-b border-slate-200 space-x-1 overflow-x-auto">
        {[
          { id: 'personnel', label: `Personnel & Dossiers (${employes.length})` },
          { id: 'paie', label: `Fiches de paie (${(data?.fiches_paie || []).length})` },
          { id: 'recrutement', label: `Effectifs & Recrutement (${(data?.alertes_effectif || []).filter((x) => x.statut !== 'cloturee').length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setOnglet(t.id)}
            className={`pb-2.5 px-3.5 text-xs font-bold border-b-2 whitespace-nowrap transition-all ${
              onglet === t.id ? 'border-[#142D4E] text-[#142D4E]' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {chargement && !data ? (
        <p className="text-sm text-slate-500 py-8 text-center">Chargement...</p>
      ) : onglet === 'personnel' ? (
        <div className="space-y-3">
          <input
            type="search"
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Rechercher un employé, poste ou équipe..."
            className="w-full sm:w-80 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs outline-none focus:border-[#0284C7]"
          />
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Salarié</th>
                  <th className="px-4 py-3">Contrat</th>
                  <th className="px-4 py-3">Salaire base</th>
                  <th className="px-4 py-3">Congés payés</th>
                  <th className="px-4 py-3">CNSS</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employesFiltres.map((e) => {
                  const restants = Math.max(0, (e.jours_conges_annuels || 24) - (e.jours_conges_pris || 0));
                  return (
                    <tr key={e.compte_id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-bold text-slate-900">{e.nom}</p>
                        <p className="text-[11px] text-slate-500">{e.poste || e.role}{e.equipe ? ` · ${e.equipe}` : ''}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-slate-800">{e.type_contrat}</span>
                        {e.date_fin_contrat && (
                          <p className="text-[11px] text-slate-500">Fin : {e.date_fin_contrat}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold">{fmtMontant(e.salaire_base)}</td>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-slate-800">{restants}j restants</span>
                        <p className="text-[11px] text-slate-500">{e.jours_conges_pris}j pris · {e.jours_conges_non_payes}j non payés</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${e.cnss_inscrit ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                          {e.cnss_inscrit ? (e.numero_cnss || 'Inscrit') : 'Non inscrit'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Bouton variante="secondaire" onClick={() => setDossierModal({ ...e })}>
                          Dossier & Pièces
                        </Bouton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : onglet === 'paie' ? (
        <div className="space-y-4">
          <form onSubmit={creerFichePaie} className="rounded-xl border border-slate-200 bg-white p-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Select
              label="Salarié *"
              required
              value={paieForm.compte_id}
              onChange={(e) => {
                const emp = employes.find((x) => String(x.compte_id) === e.target.value);
                setPaieForm({ ...paieForm, compte_id: e.target.value, salaire_base: emp ? String(emp.salaire_base || 0) : '' });
              }}
            >
              <option value="">Choisir</option>
              {employes.map((e) => <option key={e.compte_id} value={e.compte_id}>{e.nom}</option>)}
            </Select>
            <Champ label="Salaire base *" type="number" required value={paieForm.salaire_base} onChange={(e) => setPaieForm({ ...paieForm, salaire_base: e.target.value })} />
            <Champ label="Primes" type="number" value={paieForm.primes} onChange={(e) => setPaieForm({ ...paieForm, primes: e.target.value })} />
            <Champ label="Retenues" type="number" value={paieForm.retenues} onChange={(e) => setPaieForm({ ...paieForm, retenues: e.target.value })} />
            <Champ label="CNSS salarié" type="number" value={paieForm.cnss_salarie} onChange={(e) => setPaieForm({ ...paieForm, cnss_salarie: e.target.value })} />
            <div className="flex items-end">
              <Bouton type="submit">Créer fiche</Bouton>
            </div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Salarié</th>
                  <th className="px-4 py-3">Base</th>
                  <th className="px-4 py-3">Primes</th>
                  <th className="px-4 py-3">Retenues / CNSS</th>
                  <th className="px-4 py-3">Net à payer</th>
                  <th className="px-4 py-3">Statut</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.fiches_paie || []).map((f) => (
                  <tr key={f.id}>
                    <td className="px-4 py-3 font-bold text-slate-900">{f.employe_nom}</td>
                    <td className="px-4 py-3 font-mono">{fmtMontant(f.salaire_base)}</td>
                    <td className="px-4 py-3 font-mono text-emerald-700">+ {fmtMontant(f.primes)}</td>
                    <td className="px-4 py-3 font-mono text-rose-700">- {fmtMontant(Number(f.retenues) + Number(f.cnss_salarie))}</td>
                    <td className="px-4 py-3 font-mono font-extrabold text-[#142D4E]">{fmtMontant(f.net_a_payer)}</td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${f.statut === 'payee' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                        {f.statut}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-2">
                      {f.statut !== 'payee' && (
                        <button type="button" onClick={() => changerStatutPaie(f.id, 'payee')} className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                          Marquer payée
                        </button>
                      )}
                      <button type="button" onClick={() => imprimerBulletin(f)} className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700">
                        PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <form onSubmit={creerAlerteEffectif} className="rounded-xl border border-slate-200 bg-white p-4 grid gap-3 sm:grid-cols-4">
            <Champ label="Poste recherché *" required value={recrutForm.poste_recherche} onChange={(e) => setRecrutForm({ ...recrutForm, poste_recherche: e.target.value })} />
            <Champ label="Nombre" type="number" min={1} value={recrutForm.nombre_postes} onChange={(e) => setRecrutForm({ ...recrutForm, nombre_postes: e.target.value })} />
            <Select label="Urgence" value={recrutForm.urgence} onChange={(e) => setRecrutForm({ ...recrutForm, urgence: e.target.value })}>
              <option value="normale">Normale</option>
              <option value="urgente">Urgente</option>
            </Select>
            <div className="flex items-end">
              <Bouton type="submit">Signaler manque d&apos;effectif</Bouton>
            </div>
            <div className="sm:col-span-4">
              <Champ label="Motif / Contexte" value={recrutForm.motif} onChange={(e) => setRecrutForm({ ...recrutForm, motif: e.target.value })} />
            </div>
          </form>

          <div className="space-y-2">
            {(data?.alertes_effectif || []).map((a) => (
              <div key={a.id} className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <p className="font-bold text-slate-900">{a.poste_recherche} ({a.nombre_postes} poste(s))</p>
                  {a.motif && <p className="text-slate-500 mt-0.5">{a.motif}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${a.urgence === 'urgente' ? 'bg-rose-100 text-rose-800' : 'bg-sky-100 text-sky-800'}`}>
                    {a.urgence}
                  </span>
                  <select
                    value={a.statut}
                    onChange={async (e) => {
                      await api.patch(`/rh/alertes-effectif/${a.id}`, { statut: e.target.value });
                      charger();
                    }}
                    className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold"
                  >
                    <option value="ouverte">Ouverte</option>
                    <option value="en_cours">Recrutement en cours</option>
                    <option value="cloturee">Clôturée</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {dossierModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto" onClick={() => setDossierModal(null)}>
          <form onSubmit={sauvegarderDossier} onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4 my-8">
            <h3 className="text-base font-extrabold text-[#142D4E]">Dossier salarié : {dossierModal.nom}</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <Champ label="Poste" value={dossierModal.poste || ''} onChange={(e) => setDossierModal({ ...dossierModal, poste: e.target.value })} />
              <Select label="Type contrat" value={dossierModal.type_contrat || 'CDD'} onChange={(e) => setDossierModal({ ...dossierModal, type_contrat: e.target.value })}>
                <option value="CDI">CDI</option>
                <option value="CDD">CDD</option>
                <option value="Stage">Stage</option>
                <option value="Prestation">Prestation</option>
              </Select>
              <Champ label="Salaire base (FCFA)" type="number" value={dossierModal.salaire_base || 0} onChange={(e) => setDossierModal({ ...dossierModal, salaire_base: e.target.value })} />
              <Champ label="Date d'arrivée" type="date" value={dossierModal.date_arrivee || ''} onChange={(e) => setDossierModal({ ...dossierModal, date_arrivee: e.target.value })} />
              <Champ label="Début contrat" type="date" value={dossierModal.date_debut_contrat || ''} onChange={(e) => setDossierModal({ ...dossierModal, date_debut_contrat: e.target.value })} />
              <Champ label="Fin contrat (alerte 30j/7j/72h)" type="date" value={dossierModal.date_fin_contrat || ''} onChange={(e) => setDossierModal({ ...dossierModal, date_fin_contrat: e.target.value })} />
              <Champ label="Congés annuels (jours)" type="number" value={dossierModal.jours_conges_annuels || 24} onChange={(e) => setDossierModal({ ...dossierModal, jours_conges_annuels: e.target.value })} />
              <Champ label="Congés payés pris" type="number" value={dossierModal.jours_conges_pris || 0} onChange={(e) => setDossierModal({ ...dossierModal, jours_conges_pris: e.target.value })} />
              <Champ label="Congés non payés" type="number" value={dossierModal.jours_conges_non_payes || 0} onChange={(e) => setDossierModal({ ...dossierModal, jours_conges_non_payes: e.target.value })} />
              <Champ label="N° CNSS" value={dossierModal.numero_cnss || ''} onChange={(e) => setDossierModal({ ...dossierModal, numero_cnss: e.target.value })} />
              <Champ label="Note évaluation" value={dossierModal.derniere_evaluation_note || ''} onChange={(e) => setDossierModal({ ...dossierModal, derniere_evaluation_note: e.target.value })} />
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 pt-5">
                <input type="checkbox" checked={Boolean(dossierModal.cnss_inscrit)} onChange={(e) => setDossierModal({ ...dossierModal, cnss_inscrit: e.target.checked })} />
                Inscrit à la CNSS
              </label>
            </div>

            <div className="border-t border-slate-100 pt-3 space-y-2">
              <p className="text-xs font-bold text-[#142D4E]">Pièces du dossier (PDF / Image)</p>
              <div className="grid gap-2 sm:grid-cols-2 text-xs">
                {[
                  { k: 'photo_id', label: 'Pièce / Photo identité' },
                  { k: 'acte_naissance', label: 'Acte de naissance' },
                  { k: 'cv', label: 'CV' },
                  { k: 'contrat', label: 'Contrat signé' },
                ].map((doc) => {
                  const exist = dossierModal.documents?.[doc.k];
                  return (
                    <div key={doc.k} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-800">{doc.label}</p>
                        {exist?.url ? (
                          <a href={`${API_ORIGIN}${exist.url}`} target="_blank" rel="noreferrer" className="text-[11px] font-semibold text-[#0284C7] underline">
                            Voir le fichier
                          </a>
                        ) : (
                          <span className="text-[11px] text-slate-400">Non fourni</span>
                        )}
                      </div>
                      <label className="cursor-pointer rounded-lg bg-white border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100">
                        {uploadEnCours === doc.k ? 'Envoi...' : 'Importer'}
                        <input type="file" accept=".pdf,image/*" className="hidden" onChange={(e) => uploaderDoc(dossierModal.compte_id, doc.k, e.target.files?.[0])} />
                      </label>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Bouton type="button" variante="neutre" onClick={() => setDossierModal(null)}>Annuler</Bouton>
              <Bouton type="submit" disabled={savingDossier}>{savingDossier ? 'Enregistrement...' : 'Enregistrer'}</Bouton>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
