import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Bouton, Champ, Select, StatCard } from '../components/ui.jsx';

const API_ORIGIN = (import.meta.env.VITE_API_BASE || 'https://chaptech.fibretrack.mantota.com/api/v1').replace(/\/api\/v1\/?$/, '');

const ACTIVITES = [
  { id: 'raccordement_client', label: 'Raccordement client' },
  { id: 'maintenance_reseau', label: 'Maintenance / Optimisation réseau' },
  { id: 'deploiement', label: 'Déploiement / Desserte' },
  { id: 'it', label: 'IT / Informatique' },
  { id: 'autre', label: 'Autre activité' },
];

function fmtMontant(n) {
  return `${Math.round(Number(n || 0)).toLocaleString('fr-FR')} FCFA`;
}

export default function Comptabilite() {
  const [data, setData] = useState(null);
  const [chargement, setChargement] = useState(true);
  const [onglet, setOnglet] = useState('projets'); // projets | pieces | fiscal
  const [filtreActivite, setFiltreActivite] = useState('tous');
  const [erreur, setErreur] = useState('');
  const [succes, setSucces] = useState('');

  const [projetForm, setProjetForm] = useState({
    nom: '',
    activite: 'raccordement_client',
    client_nom: '',
    montant_facture: '',
  });
  const [pieceForm, setPieceForm] = useState({
    projet_id: '',
    activite: 'raccordement_client',
    type: 'depense',
    categorie: 'materiel',
    libelle: '',
    montant: '',
    date_piece: new Date().toISOString().slice(0, 10),
    numero_facture_normalisee: '',
    justificatif: null,
  });
  const [obligForm, setObligForm] = useState({
    type: 'cnss',
    periode: new Date().toISOString().slice(0, 7),
    montant: '',
    date_echeance: '',
    reference_paiement: '',
  });

  async function charger() {
    setChargement(true);
    try {
      const qs = filtreActivite !== 'tous' ? `?activite=${encodeURIComponent(filtreActivite)}` : '';
      const res = await api.get(`/compta/dashboard${qs}`);
      setData(res);
    } catch (e) {
      setErreur(e?.message || 'Impossible de charger la comptabilité.');
    } finally {
      setChargement(false);
    }
  }

  useEffect(() => {
    charger();
  }, [filtreActivite]);

  async function creerProjet(e) {
    e.preventDefault();
    setErreur('');
    try {
      await api.post('/compta/projets', {
        ...projetForm,
        montant_facture: Number(projetForm.montant_facture || 0),
      });
      setProjetForm({ nom: '', activite: 'raccordement_client', client_nom: '', montant_facture: '' });
      setSucces('Projet comptable créé.');
      charger();
    } catch (err) {
      setErreur(err?.message || 'Erreur création projet.');
    }
  }

  async function creerPiece(e) {
    e.preventDefault();
    setErreur('');
    try {
      const fd = new FormData();
      if (pieceForm.projet_id) fd.append('projet_id', pieceForm.projet_id);
      fd.append('activite', pieceForm.activite);
      fd.append('type', pieceForm.type);
      fd.append('categorie', pieceForm.categorie);
      fd.append('libelle', pieceForm.libelle);
      fd.append('montant', pieceForm.montant);
      fd.append('date_piece', pieceForm.date_piece);
      if (pieceForm.numero_facture_normalisee) fd.append('numero_facture_normalisee', pieceForm.numero_facture_normalisee);
      if (pieceForm.justificatif) fd.append('justificatif', pieceForm.justificatif);

      await api.post('/compta/pieces', fd);
      setPieceForm({
        ...pieceForm,
        libelle: '',
        montant: '',
        numero_facture_normalisee: '',
        justificatif: null,
      });
      setSucces('Pièce comptable enregistrée.');
      charger();
    } catch (err) {
      setErreur(err?.message || 'Erreur lors de l\'enregistrement de la pièce.');
    }
  }

  async function creerObligation(e) {
    e.preventDefault();
    setErreur('');
    try {
      await api.post('/compta/obligations', {
        ...obligForm,
        montant: Number(obligForm.montant || 0),
      });
      setObligForm({ ...obligForm, montant: '', reference_paiement: '' });
      setSucces('Obligation fiscale / CNSS enregistrée.');
      charger();
    } catch (err) {
      setErreur(err?.message || 'Erreur lors de l\'enregistrement.');
    }
  }

  function exporterCsvPieces() {
    const rows = data?.pieces || [];
    const header = ['Date', 'Type', 'Activite', 'Categorie', 'Libelle', 'N_Facture', 'Montant'];
    const lines = [header.join(';')];
    for (const p of rows) {
      lines.push([
        p.date_piece,
        p.type,
        p.activite,
        p.categorie,
        `"${String(p.libelle || '').replace(/"/g, '""')}"`,
        `"${String(p.numero_facture_normalisee || '').replace(/"/g, '""')}"`,
        p.montant,
      ].join(';'));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `comptabilite_pieces_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const stats = data?.stats || {};
  const projets = data?.projets || [];
  const pieces = data?.pieces || [];
  const obligations = data?.obligations || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#142D4E]">Comptabilité & Finance</h1>
          <p className="text-xs text-slate-500">Rentabilité par projet, pièces comptables normalisées, impôts et CNSS</p>
        </div>
        <div className="flex items-center gap-2">
          <Bouton variante="neutre" onClick={exporterCsvPieces}>Export CSV</Bouton>
          <Bouton variante="neutre" onClick={charger}>Actualiser</Bouton>
        </div>
      </div>

      {erreur && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">{erreur}</div>}
      {succes && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700">{succes}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <StatCard titre="Facturé / Recettes" valeur={fmtMontant(stats.total_recettes || stats.total_facture_projets)} />
        <StatCard titre="Total Dépenses" valeur={fmtMontant(stats.total_depenses)} statut="alerte" />
        <StatCard titre="Bénéfice Net" valeur={fmtMontant(stats.benefice_net)} statut={(stats.benefice_net || 0) >= 0 ? 'succes' : 'danger'} />
        <StatCard titre="Impôts / CNSS dus" valeur={fmtMontant(stats.obligations_a_payer)} statut={(stats.obligations_a_payer || 0) > 0 ? 'alerte' : 'succes'} />
        <StatCard titre="CNSS Salariés" valeur={`${data?.cnss?.inscrits_cnss ?? 0} / ${data?.cnss?.total_employes ?? 0}`} />
      </div>

      <div className="flex border-b border-slate-200 space-x-1 overflow-x-auto">
        {[
          { id: 'projets', label: `Projets & Rentabilité (${projets.length})` },
          { id: 'pieces', label: `Pièces & Factures (${pieces.length})` },
          { id: 'fiscal', label: `Impôts, Patente & CNSS (${obligations.length})` },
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
      ) : onglet === 'projets' ? (
        <div className="space-y-4">
          <form onSubmit={creerProjet} className="rounded-xl border border-slate-200 bg-white p-4 grid gap-3 sm:grid-cols-5">
            <Champ label="Nom du projet *" required value={projetForm.nom} onChange={(e) => setProjetForm({ ...projetForm, nom: e.target.value })} placeholder="Ex: Projet Port" />
            <Select label="Activité" value={projetForm.activite} onChange={(e) => setProjetForm({ ...projetForm, activite: e.target.value })}>
              {ACTIVITES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </Select>
            <Champ label="Client / Donneur d'ordre" value={projetForm.client_nom} onChange={(e) => setProjetForm({ ...projetForm, client_nom: e.target.value })} />
            <Champ label="Montant facturé (FCFA)" type="number" value={projetForm.montant_facture} onChange={(e) => setProjetForm({ ...projetForm, montant_facture: e.target.value })} />
            <div className="flex items-end"><Bouton type="submit">Créer projet</Bouton></div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Projet / Activité</th>
                  <th className="px-4 py-3">Facturé</th>
                  <th className="px-4 py-3">Dépenses</th>
                  <th className="px-4 py-3">Bénéfice Net</th>
                  <th className="px-4 py-3">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {projets.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3">
                      <p className="font-bold text-slate-900">{p.nom}</p>
                      <p className="text-[11px] text-slate-500">{ACTIVITES.find((a) => a.id === p.activite)?.label || p.activite}{p.client_nom ? ` · ${p.client_nom}` : ''}</p>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold">{fmtMontant(p.montant_facture)}</td>
                    <td className="px-4 py-3 font-mono text-rose-700">{fmtMontant(p.total_depenses)}</td>
                    <td className={`px-4 py-3 font-mono font-extrabold ${Number(p.benefice_net) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {fmtMontant(p.benefice_net)}
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={p.statut}
                        onChange={async (e) => {
                          await api.patch(`/compta/projets/${p.id}`, { statut: e.target.value });
                          charger();
                        }}
                        className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold"
                      >
                        <option value="en_cours">En cours</option>
                        <option value="facture">Facturé</option>
                        <option value="solde">Soldé</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : onglet === 'pieces' ? (
        <div className="space-y-4">
          <form onSubmit={creerPiece} className="rounded-xl border border-slate-200 bg-white p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select label="Type" value={pieceForm.type} onChange={(e) => setPieceForm({ ...pieceForm, type: e.target.value })}>
              <option value="depense">Dépense</option>
              <option value="recette">Recette / Paiement client</option>
            </Select>
            <Select label="Activité" value={pieceForm.activite} onChange={(e) => setPieceForm({ ...pieceForm, activite: e.target.value })}>
              {ACTIVITES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </Select>
            <Select label="Projet associé (optionnel)" value={pieceForm.projet_id} onChange={(e) => setPieceForm({ ...pieceForm, projet_id: e.target.value })}>
              <option value="">Hors projet spécifique</option>
              {projets.map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
            </Select>
            <Select label="Catégorie" value={pieceForm.categorie} onChange={(e) => setPieceForm({ ...pieceForm, categorie: e.target.value })}>
              <option value="materiel">Matériel / Câbles</option>
              <option value="carburant">Carburant / Essence</option>
              <option value="salaire">Salaires / Primes</option>
              <option value="loyer">Loyer / Charges</option>
              <option value="facture_client">Encaissement client</option>
              <option value="divers">Divers</option>
            </Select>
            <Champ label="Libellé *" required value={pieceForm.libelle} onChange={(e) => setPieceForm({ ...pieceForm, libelle: e.target.value })} placeholder="Ex: Achat carburant motos" />
            <Champ label="Montant (FCFA) *" type="number" required value={pieceForm.montant} onChange={(e) => setPieceForm({ ...pieceForm, montant: e.target.value })} />
            <Champ label="Date *" type="date" required value={pieceForm.date_piece} onChange={(e) => setPieceForm({ ...pieceForm, date_piece: e.target.value })} />
            <Champ label="N° Facture normalisée" value={pieceForm.numero_facture_normalisee} onChange={(e) => setPieceForm({ ...pieceForm, numero_facture_normalisee: e.target.value })} />
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Justificatif / Scan facture (PDF ou Image)</label>
              <input type="file" accept=".pdf,image/*" onChange={(e) => setPieceForm({ ...pieceForm, justificatif: e.target.files?.[0] || null })} className="text-xs" />
            </div>
            <div className="sm:col-span-2 flex items-end justify-end">
              <Bouton type="submit">Enregistrer la pièce</Bouton>
            </div>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-500">Filtrer par activité :</span>
            <select value={filtreActivite} onChange={(e) => setFiltreActivite(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold">
              <option value="tous">Toutes activités</option>
              {ACTIVITES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Libellé / Facture</th>
                  <th className="px-4 py-3">Activité</th>
                  <th className="px-4 py-3">Montant</th>
                  <th className="px-4 py-3 text-right">Pièce</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pieces.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-mono text-slate-600">{p.date_piece}</td>
                    <td className="px-4 py-3">
                      <p className="font-bold text-slate-900">{p.libelle}</p>
                      <p className="text-[11px] text-slate-500">{p.categorie}{p.numero_facture_normalisee ? ` · Facture ${p.numero_facture_normalisee}` : ''}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{ACTIVITES.find((a) => a.id === p.activite)?.label || p.activite}</td>
                    <td className={`px-4 py-3 font-mono font-bold ${p.type === 'recette' ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {p.type === 'recette' ? '+' : '-'} {fmtMontant(p.montant)}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2">
                      {p.justificatif_url && (
                        <a href={`${API_ORIGIN}${p.justificatif_url}`} target="_blank" rel="noreferrer" className="text-[#0284C7] font-bold underline">
                          Justificatif
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          if (!confirm('Supprimer cette pièce comptable ?')) return;
                          await api.delete(`/compta/pieces/${p.id}`);
                          charger();
                        }}
                        className="text-rose-600 font-bold"
                      >
                        Supprimer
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
          <form onSubmit={creerObligation} className="rounded-xl border border-slate-200 bg-white p-4 grid gap-3 sm:grid-cols-5">
            <Select label="Obligation" value={obligForm.type} onChange={(e) => setObligForm({ ...obligForm, type: e.target.value })}>
              <option value="cnss">CNSS (Cotisations)</option>
              <option value="impot">Impôts</option>
              <option value="irf">IRF</option>
              <option value="patente">Patente</option>
              <option value="tva">TVA</option>
              <option value="autre">Autre</option>
            </Select>
            <Champ label="Période *" required value={obligForm.periode} onChange={(e) => setObligForm({ ...obligForm, periode: e.target.value })} placeholder="2026-12" />
            <Champ label="Montant (FCFA) *" type="number" required value={obligForm.montant} onChange={(e) => setObligForm({ ...obligForm, montant: e.target.value })} />
            <Champ label="Échéance" type="date" value={obligForm.date_echeance} onChange={(e) => setObligForm({ ...obligForm, date_echeance: e.target.value })} />
            <div className="flex items-end"><Bouton type="submit">Ajouter</Bouton></div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Période</th>
                  <th className="px-4 py-3">Montant</th>
                  <th className="px-4 py-3">Échéance</th>
                  <th className="px-4 py-3">Statut</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {obligations.map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-3 font-extrabold uppercase text-[#142D4E]">{o.type}</td>
                    <td className="px-4 py-3 font-mono">{o.periode}</td>
                    <td className="px-4 py-3 font-mono font-bold">{fmtMontant(o.montant)}</td>
                    <td className="px-4 py-3 text-slate-600">{o.date_echeance || '-'}</td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        o.statut === 'paye' ? 'bg-emerald-100 text-emerald-800' : o.statut === 'en_retard' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                      }`}>
                        {o.statut}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {o.statut !== 'paye' && (
                        <button
                          type="button"
                          onClick={async () => {
                            const ref = prompt('Référence de paiement / quittance (optionnel) :', '') ?? '';
                            await api.patch(`/compta/obligations/${o.id}`, { statut: 'paye', reference_paiement: ref || null });
                            charger();
                          }}
                          className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-emerald-800"
                        >
                          Marquer payé
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
