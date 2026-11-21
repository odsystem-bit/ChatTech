import { useState } from 'react';
import { api } from '../api.js';
import { Badge, Bouton, Champ, Select, Tableau, useCharge } from '../components/ui.jsx';
import { imprimerBilanStockEquipe } from '../lib/rapportPdf.js';

// Libellé lisible d'un propriétaire de stock
function proprietaire(s, equipes, villes) {
  if (s.proprietaire_type === 'central') return 'Stock Central';
  if (s.proprietaire_type === 'intervention') return 'Posé sur chantiers';
  if (s.proprietaire_type === 'ville') {
    const v = villes.find((x) => x.id === s.proprietaire_id);
    return v ? `Dépôt Ville (${v.nom})` : `Dépôt Ville #${s.proprietaire_id}`;
  }
  const eq = equipes.find((e) => e.id === s.proprietaire_id);
  return eq ? `Équipe ${eq.nom}` : `Équipe #${s.proprietaire_id}`;
}

export default function Stock() {
  const equipes = useCharge(() => api.get('/equipes'));
  const villes = useCharge(() => api.get('/villes'));

  const [filtre, setFiltre] = useState({ type: 'central', id: '' });
  let chemin = '/stock?central=1';
  if (filtre.type === 'equipe' && filtre.id) {
    chemin = `/stock?equipe=${filtre.id}`;
  } else if (filtre.type === 'ville' && filtre.id) {
    chemin = `/stock?ville=${filtre.id}`;
  }

  const stocks = useCharge(() => api.get(chemin), [chemin]);
  const alertes = useCharge(() => api.get('/stock/alertes'));
  const mouvementsHist = useCharge(() => api.get('/stock/mouvements?limit=300'));

  // Mode de gestion : 'consulter' | 'journal_audit' | 'dotation_rapide' | 'import_csv' | 'mouvement_unitaire'
  const [onglet, setOnglet] = useState('consulter');

  // Filtres avancés pour le journal d'audit anti-détournement
  const [filtreAuditFlux, setFiltreAuditFlux] = useState('tous');
  const [rechercheAudit, setRechercheAudit] = useState('');
  const [filtreAuditAuteur, setFiltreAuditAuteur] = useState('');

  // État formulaire Mouvement Unitaire
  const [mvt, setMvt] = useState({
    article_id: '',
    de_type: 'central',
    de_id: '0',
    vers_type: 'equipe',
    vers_id: '',
    quantite: 1,
    motif: 'attribution_equipe',
  });

  // État formulaire Dotation Rapide en 1 clic
  const [dotationEquipeId, setDotationEquipeId] = useState('');
  const [packSelectionne, setPackSelectionne] = useState('pack_standard');
  const [lignesDotation, setLignesDotation] = useState([]);

  // État Import CSV
  const [csvTexte, setCsvTexte] = useState('');
  const [lignesImport, setLignesImport] = useState([]);
  const [importEnCours, setImportEnCours] = useState(false);

  const [articles, setArticles] = useState([]);
  const [erreur, setErreur] = useState(null);
  const [succes, setSucces] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [exportEnCours, setExportEnCours] = useState(false);

  // État Modal Ajustement Direct Stock Central & Dépôts
  const [ajustementModal, setAjustementModal] = useState(null);
  const [ajustementEnCours, setAjustementEnCours] = useState(false);

  async function soumettreAjustement(e) {
    e.preventDefault();
    if (!ajustementModal) return;
    setAjustementEnCours(true);
    setErreur(null);
    try {
      await api.post('/stock/ajustement', {
        article_id: ajustementModal.article_id,
        proprietaire_type: ajustementModal.proprietaire_type || 'central',
        proprietaire_id: ajustementModal.proprietaire_id ?? 0,
        quantite: Number(ajustementModal.nouvelleQuantite),
        motif: ajustementModal.motif || 'Ajustement inventaire physique',
      });
      setSucces(`Niveau de stock mis à jour pour ${ajustementModal.code} (${ajustementModal.nouvelleQuantite} ${ajustementModal.unite || ''}).`);
      setAjustementModal(null);
      stocks.recharger();
      mouvementsHist.recharger();
    } catch (err) {
      setErreur(err.message || 'Erreur lors de l\'ajustement du stock.');
    } finally {
      setAjustementEnCours(false);
    }
  }

  // Charge le catalogue articles
  useCharge(async () => {
    const page = await api.get('/articles');
    const arts = page.data ?? [];
    setArticles(arts);
    return page;
  }, []);

  // Définition de packs de dotation standards
  function appliquerPack(nomPack) {
    setPackSelectionne(nomPack);
    if (articles.length === 0) return;

    if (nomPack === 'pack_standard') {
      // 5 raccords : 5 ONT, 5 PTO, 5 Jarretières, 200m Câble, 10 Pinces, 10 Crochets
      const packArticles = [];
      articles.forEach((a) => {
        const code = a.code.toLowerCase();
        if (code.includes('ont')) packArticles.push({ article_id: a.id, code: a.code, libelle: a.libelle, quantite: 5 });
        else if (code.includes('pto')) packArticles.push({ article_id: a.id, code: a.code, libelle: a.libelle, quantite: 5 });
        else if (code.includes('jarret') || code.includes('patch')) packArticles.push({ article_id: a.id, code: a.code, libelle: a.libelle, quantite: 5 });
        else if (code.includes('cable') || code.includes('drop') || code.includes('1fo')) packArticles.push({ article_id: a.id, code: a.code, libelle: a.libelle, quantite: 200 });
        else if (code.includes('pince')) packArticles.push({ article_id: a.id, code: a.code, libelle: a.libelle, quantite: 10 });
        else if (code.includes('crochet')) packArticles.push({ article_id: a.id, code: a.code, libelle: a.libelle, quantite: 10 });
      });
      setLignesDotation(packArticles);
    } else if (nomPack === 'pack_reappro') {
      // Réapprovisionnement simple : 10 ONT, 10 PTO, 10 Jarretières
      const packArticles = [];
      articles.forEach((a) => {
        const code = a.code.toLowerCase();
        if (code.includes('ont')) packArticles.push({ article_id: a.id, code: a.code, libelle: a.libelle, quantite: 10 });
        else if (code.includes('pto')) packArticles.push({ article_id: a.id, code: a.code, libelle: a.libelle, quantite: 10 });
        else if (code.includes('jarret') || code.includes('patch')) packArticles.push({ article_id: a.id, code: a.code, libelle: a.libelle, quantite: 10 });
      });
      setLignesDotation(packArticles);
    }
  }

  // Attribution par lot en 1 clic
  async function soumettreDotationLot(e) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);

    if (!dotationEquipeId) {
      setErreur('Veuillez sélectionner l\'équipe bénéficiaire de la dotation.');
      return;
    }

    if (lignesDotation.length === 0) {
      setErreur('Veuillez ajouter au moins un article dans le lot de dotation.');
      return;
    }

    setEnvoi(true);
    try {
      const res = await api.post('/stock/dotation-lot', {
        equipe_id: Number(dotationEquipeId),
        lignes: lignesDotation.map((l) => ({
          article_id: l.article_id,
          quantite: Number(l.quantite),
        })),
        de_type: 'central',
        de_id: 0,
        motif: 'dotation_equipe_pack',
      });

      setSucces(res.message || 'Dotation attribuée avec succès à l\'équipe !');
      stocks.recharger();
      alertes.recharger();
      mouvementsHist.recharger();
      setLignesDotation([]);
      setDotationEquipeId('');
    } catch (err) {
      setErreur(err.corps?.error ?? err.corps?.message ?? 'Échec de l\'attribution du lot.');
    } finally {
      setEnvoi(false);
    }
  }

  async function mouvement(e) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      const deId = mvt.de_type === 'central' || mvt.de_type === 'exterieur' ? 0 : Number(mvt.de_id);
      const versId = mvt.vers_type === 'central' || mvt.vers_type === 'exterieur' ? 0 : Number(mvt.vers_id);

      await api.post('/stock/mouvements', {
        uuid: crypto.randomUUID(),
        article_id: Number(mvt.article_id),
        de_type: mvt.de_type,
        de_id: deId,
        vers_type: mvt.vers_type,
        vers_id: versId,
        quantite: Number(mvt.quantite),
        motif: mvt.motif,
      });
      setSucces('Transfert de stock effectué avec succès.');
      stocks.recharger();
      alertes.recharger();
      mouvementsHist.recharger();
    } catch (err) {
      setErreur(err.corps?.errors
        ? Object.values(err.corps.errors).flat().join(' ')
        : err.corps?.error ?? err.corps?.message ?? 'Mouvement refusé.');
    } finally {
      setEnvoi(false);
    }
  }

  async function exporterInventaire() {
    setExportEnCours(true);
    try {
      let url = '/stock/export';
      if (filtre.type === 'equipe' && filtre.id) url += `?equipe=${filtre.id}`;
      else if (filtre.type === 'ville' && filtre.id) url += `?ville=${filtre.id}`;
      else if (filtre.type === 'central') url += '?central=1';

      await api.telecharger(url, `inventaire_stock_${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      alert(err.message || 'Erreur lors du téléchargement de l\'inventaire.');
    } finally {
      setExportEnCours(false);
    }
  }

  function analyserCsv(texte) {
    setCsvTexte(texte);
    const lignes = texte.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lignes.length === 0) {
      setLignesImport([]);
      return;
    }

    const parsed = [];
    lignes.forEach((l, index) => {
      const separateur = l.includes(';') ? ';' : (l.includes('\t') ? '\t' : ',');
      const parties = l.split(separateur).map((p) => p.trim().replace(/^["']|["']$/g, ''));
      if (parties.length < 2) return;

      const codeRaw = parties[0];
      const qteRaw = parties[parties.length - 1];

      if (index === 0 && (codeRaw.toLowerCase().includes('code') || codeRaw.toLowerCase().includes('article') || codeRaw.toLowerCase().includes('designation'))) {
        return;
      }

      const qte = parseInt(qteRaw, 10);
      if (isNaN(qte) || qte <= 0) return;

      const art = articles.find(
        (a) =>
          a.code.toLowerCase() === codeRaw.toLowerCase() ||
          a.libelle.toLowerCase() === codeRaw.toLowerCase()
      );

      if (art) {
        parsed.push({
          article_id: art.id,
          code: art.code,
          libelle: art.libelle,
          unite: art.unite,
          quantite: qte,
          valide: true,
        });
      } else {
        parsed.push({
          article_id: null,
          code: codeRaw,
          libelle: 'Article introuvable dans le catalogue',
          unite: '—',
          quantite: qte,
          valide: false,
        });
      }
    });

    setLignesImport(parsed);
  }

  function handleFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      analyserCsv(evt.target.result);
    };
    reader.readAsText(file);
  }

  function telechargerModeleCsv() {
    let csv = "\xEF\xBB\xBFCode Article;Désignation;Quantité\r\n";
    if (articles.length > 0) {
      articles.forEach((a) => {
        csv += `${a.code};${a.libelle};50\r\n`;
      });
    } else {
      csv += "ONT-HUAWEI;ONT Huawei EchoLife;50\r\nPTO-1FO;Prise Terminale Optique 1FO;50\r\n";
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'modele_import_stock.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  async function soumettreImportCsv(e) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);

    const lignesValides = lignesImport.filter((l) => l.valide && l.article_id);
    if (lignesValides.length === 0) {
      setErreur('Aucun article valide à importer. Veuillez vérifier les codes articles.');
      return;
    }

    setImportEnCours(true);
    try {
      await api.post('/stock/import', {
        uuid: crypto.randomUUID(),
        lignes: lignesValides.map((l) => ({
          article_id: l.article_id,
          quantite: l.quantite,
        })),
      });

      setSucces(`Importation réussie : ${lignesValides.length} articles entrés au Stock Central.`);
      stocks.recharger();
      alertes.recharger();
      mouvementsHist.recharger();
      setLignesImport([]);
      setCsvTexte('');
      setOnglet('consulter');
    } catch (err) {
      setErreur(err.corps?.error ?? err.corps?.message ?? 'Échec de l\'importation CSV.');
    } finally {
      setImportEnCours(false);
    }
  }

  const listeEquipes = equipes.data ?? [];
  const listeVilles = villes.data ?? [];

  // Mouvements filtrés pour le Journal d'Audit Anti-Détournement
  const mouvementsListe = mouvementsHist.data ?? [];
  const auteursUniques = Array.from(new Set(mouvementsListe.map(m => m.auteur?.nom).filter(Boolean)));

  const mouvementsFiltres = mouvementsListe.filter(m => {
    // Filtre de recherche texte (code article, libellé, motif, auteur)
    if (rechercheAudit.trim()) {
      const q = rechercheAudit.toLowerCase();
      const matchArt = (m.article?.code || '').toLowerCase().includes(q) || (m.article?.libelle || '').toLowerCase().includes(q);
      const matchMotif = (m.motif || '').toLowerCase().includes(q);
      const matchAuteur = (m.auteur?.nom || '').toLowerCase().includes(q);
      if (!matchArt && !matchMotif && !matchAuteur) return false;
    }

    // Filtre Auteur
    if (filtreAuditAuteur && (m.auteur?.nom !== filtreAuditAuteur)) return false;

    // Filtre Type de flux
    if (filtreAuditFlux === 'dotations' && m.vers_type !== 'equipe') return false;
    if (filtreAuditFlux === 'consommations' && m.vers_type !== 'abonne' && m.motif !== 'consommation_chantier') return false;
    if (filtreAuditFlux === 'ajustements' && !m.motif?.includes('ajustement') && !m.motif?.includes('inventaire')) return false;
    if (filtreAuditFlux === 'entrees' && m.de_type !== 'fournisseur' && m.de_type !== 'central') return false;

    return true;
  });

  // Export CSV propre du Journal d'Audit Anti-Détournement
  function exporterAuditJournalCsv() {
    if (mouvementsFiltres.length === 0) return;
    const lignes = [
      ['Date & Heure', 'Auteur', 'Rôle Auteur', 'Code Article', 'Libellé Article', 'De (Origine)', 'Vers (Destination)', 'Quantité', 'Unité', 'Motif Déclaré', 'Réf Opération'].join(';')
    ];
    mouvementsFiltres.forEach(m => {
      lignes.push([
        m.created_at ? new Date(m.created_at).toLocaleString('fr-FR') : '—',
        `"${(m.auteur?.nom ?? 'Système').replace(/"/g, '""')}"`,
        `"${(m.auteur?.role ?? 'admin').replace(/"/g, '""')}"`,
        `"${(m.article?.code ?? '').replace(/"/g, '""')}"`,
        `"${(m.article?.libelle ?? '').replace(/"/g, '""')}"`,
        `"${m.de_type} #${m.de_id}"`,
        `"${m.vers_type} #${m.vers_id}"`,
        m.quantite,
        `"${(m.article?.unite ?? 'U').replace(/"/g, '""')}"`,
        `"${(m.motif ?? '').replace(/"/g, '""')}"`,
        `"${(m.operation_id ?? m.intervention_id ?? '').replace(/"/g, '""')}"`
      ].join(';'));
    });
    const blob = new Blob(['\uFEFF' + lignes.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit_mouvements_stock_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Gestion du Stock</h1>
          <p className="text-xs text-slate-500">
            Stock Central &rarr; Dépôts par Ville &rarr; Dotations d'Équipes terrain (§3, §5 PLAN.md)
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Bouton
            variante="neutre"
            onClick={exporterInventaire}
            disabled={exportEnCours}
            title="Télécharger l'inventaire filtré au format CSV / Excel"
          >
            {exportEnCours ? 'Téléchargement…' : 'Exporter l’inventaire (Excel/CSV)'}
          </Bouton>
        </div>
      </div>

      {alertes.data?.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
          <p className="font-semibold text-amber-800">
            {alertes.data.length} stock{alertes.data.length > 1 ? 's' : ''} négatif{alertes.data.length > 1 ? 's' : ''} à régulariser
          </p>
          <ul className="mt-2 space-y-1 text-sm text-amber-900">
            {alertes.data.map((a) => (
              <li key={a.id}>
                {a.proprietaire} — {a.article?.code} {a.article?.libelle} :{' '}
                <span className="font-bold text-rose-600">{a.quantite}</span>
                {a.article?.unite ? ` ${a.article.unite}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Onglets d'action rapide */}
      <div className="flex border-b border-slate-200 space-x-4 overflow-x-auto">
        <button
          type="button"
          onClick={() => { setOnglet('consulter'); setErreur(null); setSucces(null); }}
          className={`pb-2.5 px-1 text-sm font-semibold border-b-2 whitespace-nowrap transition-all ${
            onglet === 'consulter'
              ? 'border-[#142D4E] text-[#142D4E]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Consulter l'Inventaire & Soldes
        </button>

        <button
          type="button"
          onClick={() => { setOnglet('journal_audit'); setErreur(null); setSucces(null); mouvementsHist.recharger(); }}
          className={`pb-2.5 px-2 text-sm font-semibold border-b-2 whitespace-nowrap transition-all flex items-center gap-1.5 ${
            onglet === 'journal_audit'
              ? 'border-emerald-600 text-emerald-800 font-bold'
              : 'border-transparent text-slate-600 hover:text-emerald-700'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>Journal d'Audit & Traçabilité (Anti-Détournement)</span>
          {mouvementsListe.length > 0 && (
            <span className="ml-1 text-[11px] px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 font-bold">
              {mouvementsListe.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setOnglet('dotation_rapide');
            setErreur(null);
            setSucces(null);
            if (lignesDotation.length === 0) appliquerPack('pack_standard');
          }}
          className={`pb-2.5 px-1 text-sm font-semibold border-b-2 transition-all ${
            onglet === 'dotation_rapide'
              ? 'border-[#142D4E] text-[#142D4E]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Attribution Équipe en 1 Clic (Dotation Lot)
        </button>

        <button
          type="button"
          onClick={() => { setOnglet('import_csv'); setErreur(null); setSucces(null); }}
          className={`pb-2.5 px-1 text-sm font-semibold border-b-2 transition-all ${
            onglet === 'import_csv'
              ? 'border-[#142D4E] text-[#142D4E]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Importer un Inventaire (CSV / Excel)
        </button>

        <button
          type="button"
          onClick={() => { setOnglet('mouvement_unitaire'); setErreur(null); setSucces(null); }}
          className={`pb-2.5 px-1 text-sm font-semibold border-b-2 transition-all ${
            onglet === 'mouvement_unitaire'
              ? 'border-[#142D4E] text-[#142D4E]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Transfert Unitaire Manuel
        </button>
      </div>

      {/* ========================================================================= */}
      {/* ONGLET AUDIT : JOURNAL D'AUDIT & TRAÇABILITÉ ANTI-DÉTOURNEMENT            */}
      {/* ========================================================================= */}
      {onglet === 'journal_audit' && (
        <div className="space-y-5 rounded-2xl border border-emerald-200/80 bg-white p-6 shadow-sm">
          {/* Bannière de Sécurité & Conformité */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-gradient-to-r from-emerald-950 via-slate-900 to-teal-950 p-4 text-white">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                </span>
                <h2 className="text-base font-bold tracking-tight text-white">
                  Registre d'Audit & Surveillance des Mouvements de Stock
                </h2>
                <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 border border-emerald-500/30">
                  Anti-Détournement Actif
                </span>
              </div>
              <p className="text-xs text-slate-300">
                Journal immuable infalsifiable : chaque dotation de camionnette, sortie de stock, retour d'intervention et ajustement d'inventaire est signé par son auteur, horodaté à la seconde et audité en temps réel (§5 PLAN.md).
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exporterAuditJournalCsv}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500 transition-colors shadow-sm"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                <span>Télécharger Registre (Excel/CSV)</span>
              </button>

              <button
                type="button"
                onClick={() => mouvementsHist.recharger()}
                className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-xs font-medium text-white hover:bg-white/20 transition-colors"
                title="Actualiser en temps réel"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                </svg>
                <span>Actualiser</span>
              </button>
            </div>
          </div>

          {/* 4 Compteurs d'Audit */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Total Opérations Tracées</div>
              <div className="mt-1 text-2xl font-black text-slate-900">{mouvementsListe.length}</div>
              <div className="text-[11px] text-slate-400">Derniers mouvements enregistrés</div>
            </div>

            <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3.5">
              <div className="text-[11px] font-semibold text-sky-700 uppercase tracking-wider">Dotations Camionnettes</div>
              <div className="mt-1 text-2xl font-black text-sky-900">
                {mouvementsListe.filter(m => m.vers_type === 'equipe').length}
              </div>
              <div className="text-[11px] text-sky-600">Attribuées aux techniciens</div>
            </div>

            <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
              <div className="text-[11px] font-semibold text-indigo-700 uppercase tracking-wider">Sorties / Consommations</div>
              <div className="mt-1 text-2xl font-black text-indigo-900">
                {mouvementsListe.filter(m => m.vers_type === 'abonne' || m.motif === 'consommation_chantier').length}
              </div>
              <div className="text-[11px] text-indigo-600">Posées chez les abonnés</div>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
              <div className="text-[11px] font-semibold text-amber-700 uppercase tracking-wider">Ajustements Manuels</div>
              <div className="mt-1 text-2xl font-black text-amber-900">
                {mouvementsListe.filter(m => m.motif?.includes('ajustement') || m.motif?.includes('inventaire')).length}
              </div>
              <div className="text-[11px] text-amber-600">Déclarations d'écarts inventaire</div>
            </div>
          </div>

          {/* Barre de Filtrage & Recherche */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center gap-3 flex-1">
              <div className="relative min-w-[220px] flex-1 max-w-sm">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                </span>
                <input
                  type="text"
                  value={rechercheAudit}
                  onChange={(e) => setRechercheAudit(e.target.value)}
                  placeholder="Rechercher par article, motif, auteur..."
                  className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1 text-xs">
                <span className="text-slate-500 font-medium">Type :</span>
                <select
                  value={filtreAuditFlux}
                  onChange={(e) => setFiltreAuditFlux(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none"
                >
                  <option value="tous">Tous les flux</option>
                  <option value="dotations">Dotations Camionnettes</option>
                  <option value="consommations">Consommations Chantiers</option>
                  <option value="ajustements">Ajustements Manuels</option>
                  <option value="entrees">Entrées Magasin Central</option>
                </select>
              </div>

              {auteursUniques.length > 0 && (
                <div className="flex items-center gap-1 text-xs">
                  <span className="text-slate-500 font-medium">Auteur :</span>
                  <select
                    value={filtreAuditAuteur}
                    onChange={(e) => setFiltreAuditAuteur(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none"
                  >
                    <option value="">Tous les auteurs</option>
                    {auteursUniques.map(nom => (
                      <option key={nom} value={nom}>{nom}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="text-xs text-slate-500 font-medium">
              <span className="font-bold text-slate-800">{mouvementsFiltres.length}</span> mouvement(s) affiché(s)
            </div>
          </div>

          {/* Tableau d'Audit des Mouvements */}
          <Tableau
            lignes={mouvementsFiltres}
            vide="Aucun mouvement de stock ne correspond aux critères de surveillance."
            colonnes={[
              {
                cle: 'date',
                label: 'Horodatage',
                rendu: (m) => (
                  <div className="font-mono text-xs text-slate-700">
                    <span className="font-bold text-slate-900">
                      {m.created_at ? new Date(m.created_at).toLocaleDateString('fr-FR') : '—'}
                    </span>
                    <span className="text-slate-500 block text-[11px]">
                      {m.created_at ? new Date(m.created_at).toLocaleTimeString('fr-FR') : ''}
                    </span>
                  </div>
                ),
              },
              {
                cle: 'auteur',
                label: 'Auteur / Gestionnaire',
                rendu: (m) => (
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 font-bold text-xs text-slate-700 border border-slate-200">
                      {(m.auteur?.nom || 'S').slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="font-semibold text-xs text-slate-900">
                        {m.auteur?.nom ?? 'Système'}
                      </div>
                      <div className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">
                        {m.auteur?.role ?? 'Opérateur'}
                      </div>
                    </div>
                  </div>
                ),
              },
              {
                cle: 'article',
                label: 'Article Tracé',
                rendu: (m) => (
                  <div>
                    <span className="font-mono text-xs font-bold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded mr-1.5">
                      {m.article?.code || 'ART'}
                    </span>
                    <span className="text-xs font-medium text-slate-800">
                      {m.article?.libelle || '—'}
                    </span>
                  </div>
                ),
              },
              {
                cle: 'flux',
                label: 'Flux (Origine → Destination)',
                rendu: (m) => (
                  <div className="text-xs flex items-center gap-1.5 flex-wrap">
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium capitalize border border-slate-200">
                      {m.de_type === 'central' ? 'Magasin Central' : `${m.de_type} #${m.de_id}`}
                    </span>
                    <span className="text-slate-400 font-bold">&rarr;</span>
                    <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-800 font-bold capitalize border border-sky-200">
                      {m.vers_type === 'equipe' ? `Camionnette Équipe #${m.vers_id}` : m.vers_type === 'abonne' ? `Abonné Chantier` : `${m.vers_type} #${m.vers_id}`}
                    </span>
                  </div>
                ),
              },
              {
                cle: 'quantite',
                label: 'Quantité',
                rendu: (m) => {
                  const isEntree = m.vers_type === 'central' || m.de_type === 'fournisseur';
                  return (
                    <div className="text-right pr-4">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full font-mono font-bold text-xs ${
                        isEntree 
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
                          : 'bg-rose-50 text-rose-800 border border-rose-200'
                      }`}>
                        {isEntree ? `+${m.quantite}` : `-${m.quantite}`} {m.article?.unite || 'U'}
                      </span>
                    </div>
                  );
                },
              },
              {
                cle: 'motif',
                label: 'Motif Déclaré',
                rendu: (m) => (
                  <div className="text-xs max-w-xs">
                    <span className="font-semibold text-slate-800 block capitalize">
                      {(m.motif || 'Non renseigné').replace(/_/g, ' ')}
                    </span>
                    {m.operation_id && (
                      <span className="font-mono text-[11px] text-slate-500">
                        Réf: {m.operation_id}
                      </span>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* ========================================================================= */}
      {/* ONGLET 1 : ATTRIBUTION ÉQUIPE EN 1 CLIC (DOTATION RAPIDE)                 */}
      {/* ========================================================================= */}
      {onglet === 'dotation_rapide' && (
        <form onSubmit={soumettreDotationLot} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Attribution rapide de matériel à une équipe
              </h2>
              <p className="text-xs text-slate-500">
                Alimente en 1 clic l'équipe depuis le Stock Central pour ses interventions (§5).
              </p>
            </div>

            <div className="w-72">
              <Select
                label="Équipe bénéficiaire *"
                required
                value={dotationEquipeId}
                onChange={(e) => setDotationEquipeId(e.target.value)}
              >
                <option value="">— Choisir l'équipe —</option>
                {listeEquipes.map((eq) => (
                  <option key={eq.id} value={eq.id}>{eq.nom} (Chef: {eq.chef?.nom ?? 'Non assigné'})</option>
                ))}
              </Select>
            </div>
          </div>

          {/* Sélection rapide de pack */}
          <div className="flex items-center gap-2 pt-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Packs rapides :</span>
            <button
              type="button"
              onClick={() => appliquerPack('pack_standard')}
              className={`rounded-lg px-3 py-1 text-xs font-medium border transition-colors ${
                packSelectionne === 'pack_standard'
                  ? 'border-sky-500 bg-sky-50 text-sky-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Pack Standard Raccordement (5 ONT, 5 PTO, 5 Jarretières, 200m Câble, etc.)
            </button>
            <button
              type="button"
              onClick={() => appliquerPack('pack_reappro')}
              className={`rounded-lg px-3 py-1 text-xs font-medium border transition-colors ${
                packSelectionne === 'pack_reappro'
                  ? 'border-sky-500 bg-sky-50 text-sky-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Pack Réappro Box & Prises (10 ONT, 10 PTO, 10 Jarretières)
            </button>
          </div>

          {/* Tableau des articles dans la dotation */}
          {lignesDotation.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="p-2.5">Code</th>
                    <th className="p-2.5">Désignation</th>
                    <th className="p-2.5 w-32">Quantité à donner</th>
                    <th className="p-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lignesDotation.map((ligne, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                      <td className="p-2.5 font-mono font-semibold text-slate-900">{ligne.code}</td>
                      <td className="p-2.5 text-slate-800 font-medium">{ligne.libelle}</td>
                      <td className="p-2.5">
                        <input
                          type="number"
                          min={1}
                          required
                          value={ligne.quantite}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setLignesDotation((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, quantite: val } : item))
                            );
                          }}
                          className="w-24 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 shadow-sm outline-none focus:border-sky-500"
                        />
                      </td>
                      <td className="p-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setLignesDotation((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-xs font-medium text-rose-600 hover:text-rose-700"
                        >
                          Retirer
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <Bouton type="submit" disabled={envoi || !dotationEquipeId || lignesDotation.length === 0}>
              {envoi ? 'Attribution en cours…' : 'Valider la dotation en 1 clic'}
            </Bouton>

            {erreur && <p className="text-sm font-medium text-rose-600">{erreur}</p>}
            {succes && <p className="text-sm font-medium text-emerald-600">{succes}</p>}
          </div>
        </form>
      )}

      {/* ========================================================================= */}
      {/* ONGLET 2 : FORMULAIRE DE TRANSFERT UNITAIRE MANUEL                        */}
      {/* ========================================================================= */}
      {onglet === 'mouvement_unitaire' && (
        <form onSubmit={mouvement}
          className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <Select label="Article *" required value={mvt.article_id}
            onChange={(e) => setMvt({ ...mvt, article_id: e.target.value })}>
            <option value="">— Choisir article —</option>
            {articles.map((a) => (
              <option key={a.id} value={a.id}>{a.code} — {a.libelle}</option>
            ))}
          </Select>

          <Select label="Depuis" value={mvt.de_type}
            onChange={(e) => setMvt({ ...mvt, de_type: e.target.value })}>
            <option value="central">Central (Base)</option>
            <option value="ville">Dépôt de Ville</option>
            <option value="equipe">Équipe</option>
            <option value="exterieur">Extérieur (Achat)</option>
          </Select>

          {mvt.de_type === 'ville' && (
            <Select label="Ville d'origine *" required value={mvt.de_id}
              onChange={(e) => setMvt({ ...mvt, de_id: e.target.value })}>
              <option value="">— Choisir ville —</option>
              {listeVilles.map((v) => <option key={v.id} value={v.id}>{v.nom}</option>)}
            </Select>
          )}

          {mvt.de_type === 'equipe' && (
            <Select label="Équipe d'origine *" required value={mvt.de_id}
              onChange={(e) => setMvt({ ...mvt, de_id: e.target.value })}>
              <option value="">— Choisir équipe —</option>
              {listeEquipes.map((eq) => <option key={eq.id} value={eq.id}>{eq.nom}</option>)}
            </Select>
          )}

          <Select label="Vers" value={mvt.vers_type}
            onChange={(e) => setMvt({ ...mvt, vers_type: e.target.value })}>
            <option value="equipe">Équipe</option>
            <option value="ville">Dépôt de Ville</option>
            <option value="central">Central (Retour)</option>
          </Select>

          {mvt.vers_type === 'ville' && (
            <Select label="Ville cible *" required value={mvt.vers_id}
              onChange={(e) => setMvt({ ...mvt, vers_id: e.target.value })}>
              <option value="">— Choisir ville —</option>
              {listeVilles.map((v) => <option key={v.id} value={v.id}>{v.nom}</option>)}
            </Select>
          )}

          {mvt.vers_type === 'equipe' && (
            <Select label="Équipe cible *" required value={mvt.vers_id}
              onChange={(e) => setMvt({ ...mvt, vers_id: e.target.value })}>
              <option value="">— Choisir équipe —</option>
              {listeEquipes.map((eq) => <option key={eq.id} value={eq.id}>{eq.nom}</option>)}
            </Select>
          )}

          <Champ label="Quantité *" type="number" min={1} required value={mvt.quantite}
            onChange={(e) => setMvt({ ...mvt, quantite: e.target.value })} />

          <div className="flex items-end">
            <Bouton type="submit" disabled={envoi}>Transférer</Bouton>
          </div>
          {erreur && <p className="col-span-full text-sm font-medium text-rose-600">{erreur}</p>}
          {succes && <p className="col-span-full text-sm font-medium text-emerald-600">{succes}</p>}
        </form>
      )}

      {/* ========================================================================= */}
      {/* ONGLET 3 : IMPORTATION CSV / EXCEL DEPUIS LIVRAISON EXTÉRIEURE            */}
      {/* ========================================================================= */}
      {onglet === 'import_csv' && (
        <form onSubmit={soumettreImportCsv} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Importation d'inventaire vers le Stock Central
              </h2>
              <p className="text-xs text-slate-500">
                Alimente le Stock Central à partir d'un fichier fournisseur CSV ou Excel (§2 & §5 PLAN.md).
              </p>
            </div>

            <Bouton
              type="button"
              variante="neutre"
              onClick={telechargerModeleCsv}
              title="Télécharger un fichier d'exemple pré-rempli avec vos articles"
            >
              Télécharger Modèle CSV
            </Bouton>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Fichier CSV ou Excel (.csv)
              </label>
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                onChange={handleFileChange}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-sky-50 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-sky-700 hover:file:bg-sky-100"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Format attendu : <span className="font-mono">Code_Article;Quantite</span> (avec ou sans en-tête)
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Ou collez directement vos lignes texte
              </label>
              <textarea
                rows={3}
                placeholder="ONT-HUAWEI;50&#10;PTO-1FO;50&#10;JARRET-SC-APC;50"
                value={csvTexte}
                onChange={(e) => analyserCsv(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs text-slate-800 focus:outline-none"
              />
            </div>
          </div>

          {/* Aperçu interactif avec validation */}
          {lignesImport.length > 0 && (
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-slate-800">
                  Aperçu de validation ({lignesImport.filter((l) => l.valide).length} / {lignesImport.length} articles reconnus)
                </span>
                <span className="text-sky-700 font-bold">
                  Total à intégrer : {lignesImport.filter((l) => l.valide).reduce((acc, l) => acc + l.quantite, 0)} unité(s)
                </span>
              </div>

              <div className="max-h-60 overflow-y-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase font-semibold">
                    <tr>
                      <th className="p-2.5">Code Article</th>
                      <th className="p-2.5">Désignation</th>
                      <th className="p-2.5 text-right">Quantité</th>
                      <th className="p-2.5 text-center">Statut</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lignesImport.map((l, idx) => (
                      <tr key={idx} className={l.valide ? 'bg-white' : 'bg-rose-50/50'}>
                        <td className="p-2.5 font-mono font-medium text-slate-800">{l.code}</td>
                        <td className="p-2.5 text-slate-700">{l.libelle}</td>
                        <td className="p-2.5 font-mono font-bold text-right text-slate-900">
                          {l.quantite} {l.unite || ''}
                        </td>
                        <td className="p-2.5 text-center">
                          {l.valide ? (
                            <span className="inline-flex rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
                              Valide
                            </span>
                          ) : (
                            <span className="inline-flex rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 border border-rose-200">
                              Introuvable
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <Bouton
              type="submit"
              disabled={importEnCours || lignesImport.filter((l) => l.valide).length === 0}
            >
              {importEnCours ? 'Intégration en cours…' : 'Valider l\'importation vers le Stock Central'}
            </Bouton>

            {erreur && <p className="text-sm font-medium text-rose-600">{erreur}</p>}
            {succes && <p className="text-sm font-medium text-emerald-600">{succes}</p>}
          </div>
        </form>
      )}

      {/* ========================================================================= */}
      {/* VUE DU STOCK COURANT (FILTRAGE CENTRAL / VILLES / ÉQUIPES)                */}
      {/* ========================================================================= */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-600">
              Emplacement à afficher
            </span>
            <select
              value={`${filtre.type}:${filtre.id}`}
              onChange={(e) => {
                const [t, id] = e.target.value.split(':');
                setFiltre({ type: t, id: id || '' });
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none focus:border-sky-500"
            >
              <option value="central:">Stock Central Entreprise</option>
              <optgroup label="Dépôts par Ville">
                {listeVilles.map((v) => (
                  <option key={`v-${v.id}`} value={`ville:${v.id}`}>Dépôt Ville : {v.nom}</option>
                ))}
              </optgroup>
              <optgroup label="Équipes terrain">
                {listeEquipes.map((eq) => (
                  <option key={`eq-${eq.id}`} value={`equipe:${eq.id}`}>Équipe : {eq.nom}</option>
                ))}
              </optgroup>
            </select>
          </label>

          {stocks.data && stocks.data.length > 0 && (
            <Bouton
              variant="secondaire"
              onClick={() => {
                let eqNom = 'Stock Central Entreprise';
                if (filtre.type === 'equipe') {
                  const eq = listeEquipes.find(e => String(e.id) === String(filtre.id));
                  eqNom = eq ? `Équipe ${eq.nom}` : `Équipe #${filtre.id}`;
                } else if (filtre.type === 'ville') {
                  const v = listeVilles.find(x => String(x.id) === String(filtre.id));
                  eqNom = v ? `Dépôt Ville ${v.nom}` : `Dépôt Ville #${filtre.id}`;
                }
                imprimerBilanStockEquipe(stocks.data, [], { equipeNom: eqNom });
              }}
              className="flex items-center gap-1.5"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                <polyline points="14 2 14 8 20 8"/>
                <line x1="16" y1="13" x2="8" y2="13"/>
                <line x1="16" y1="17" x2="8" y2="17"/>
              </svg>
              Télécharger Bilan Inventaire Matériel (PDF)
            </Bouton>
          )}
        </div>

        {stocks.chargement && <p className="text-slate-500">Chargement…</p>}
        {stocks.data && (
          <Tableau
            lignes={stocks.data}
            vide="Aucune ligne de stock sur cet emplacement."
            colonnes={[
              { cle: 'article', label: 'Article', rendu: (s) => (
                <div>
                  <span className="font-semibold text-slate-900">{s.article?.code}</span>
                  <p className="text-xs text-slate-500">{s.article?.libelle}</p>
                </div>
              )},
              { cle: 'proprietaire', label: 'Propriétaire', rendu: (s) => (
                <span className="text-xs font-medium text-slate-600">{proprietaire(s, listeEquipes, listeVilles)}</span>
              )},
              {
                cle: 'quantite', label: 'Niveau de Stock',
                rendu: (s) => {
                  let badgeClass = 'bg-emerald-50 text-emerald-700 border-emerald-200';
                  let etatTexte = 'Disponible';
                  if (s.quantite <= 0) {
                    badgeClass = 'bg-rose-50 text-rose-700 border-rose-200';
                    etatTexte = 'Rupture';
                  } else if (s.quantite <= 5) {
                    badgeClass = 'bg-amber-50 text-amber-700 border-amber-200';
                    etatTexte = 'Stock Faible';
                  }
                  return (
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}>
                        {s.quantite} {s.article?.unite ?? ''} ({etatTexte})
                      </span>
                    </div>
                  );
                },
              },
              {
                cle: 'action', label: 'Action Rapide',
                rendu: (s) => (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setAjustementModal({
                          article_id: s.article_id,
                          code: s.article?.code || '',
                          libelle: s.article?.libelle || '',
                          unite: s.article?.unite || '',
                          quantiteActuelle: s.quantite,
                          nouvelleQuantite: s.quantite,
                          proprietaire_type: s.proprietaire_type,
                          proprietaire_id: s.proprietaire_id,
                          motif: 'Inventaire physique / Régularisation centrale',
                        });
                      }}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 transition-colors flex items-center gap-1"
                      title="Modifier directement la quantité (inventaire/comptage)"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                      </svg>
                      Ajuster
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMvt((m) => ({
                          ...m,
                          article_id: String(s.article_id),
                          de_type: s.proprietaire_type,
                          de_id: String(s.proprietaire_id || 0),
                          quantite: 5,
                        }));
                        setOnglet('mouvement_unitaire');
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                      title="Transférer ou réapprovisionner cet article spécifique"
                    >
                      Transférer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDotationEquipeId(s.proprietaire_type === 'equipe' ? String(s.proprietaire_id) : '');
                        setLignesDotation([
                          {
                            article_id: s.article_id,
                            code: s.article?.code || '',
                            libelle: s.article?.libelle || '',
                            quantite: 10,
                          },
                        ]);
                        setOnglet('dotation_rapide');
                      }}
                      className="rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-1 text-xs font-semibold text-sky-700 hover:bg-sky-100 transition-colors"
                      title="Attribuer un lot de cet article à une équipe"
                    >
                      + Dotation
                    </button>
                  </div>
                ),
              },
            ]}
          />
        )}
      </div>

      {/* ========================================================================= */}
      {/* HISTORIQUE RÉCENT DES MOUVEMENTS DE STOCK                                */}
      {/* ========================================================================= */}
      {mouvementsHist.data && mouvementsHist.data.length > 0 && (
        <div className="space-y-3 pt-6 border-t border-slate-200">
          <h3 className="text-base font-bold text-slate-900">
            Derniers mouvements de stock tracés (§5)
          </h3>
          <Tableau
            lignes={mouvementsHist.data}
            vide="Aucun mouvement tracé."
            colonnes={[
              { cle: 'date', label: 'Date', rendu: (m) => (
                <span className="font-mono text-xs text-slate-600">
                  {m.created_at ? new Date(m.created_at).toLocaleString() : '—'}
                </span>
              )},
              { cle: 'article', label: 'Article', rendu: (m) => (
                <span className="font-medium text-slate-900">{m.article?.code} - {m.article?.libelle}</span>
              )},
              { cle: 'trajet', label: 'De &rarr; Vers', rendu: (m) => (
                <span className="text-xs text-slate-700">
                  <span className="font-medium capitalize">{m.de_type}</span> &rarr; <span className="font-semibold capitalize text-sky-700">{m.vers_type} #{m.vers_id}</span>
                </span>
              )},
              { cle: 'quantite', label: 'Quantité', rendu: (m) => (
                <span className="font-mono font-bold text-slate-900">{m.quantite}</span>
              )},
              { cle: 'motif', label: 'Motif', rendu: (m) => (
                <span className="text-xs text-slate-500">{m.motif}</span>
              )},
              { cle: 'par', label: 'Auteur', rendu: (m) => (
                <span className="text-xs font-medium text-slate-700">{m.auteur?.nom ?? 'Système'}</span>
              )},
            ]}
          />
        </div>
      )}
      {/* Modal Ajustement Direct Stock Central & Dépôts */}
      {ajustementModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-900 mb-1">
              Ajuster la quantité en stock
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Article : <span className="font-bold text-slate-800">{ajustementModal.code}</span> — {ajustementModal.libelle}
            </p>
            <form onSubmit={soumettreAjustement} className="space-y-4">
              <div className="rounded-lg bg-slate-50 p-3 border border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-600 font-medium">Quantité actuelle enregistrée :</span>
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {ajustementModal.quantiteActuelle} {ajustementModal.unite}
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Nouvelle quantité réelle constatée *
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={ajustementModal.nouvelleQuantite}
                  onChange={(e) => setAjustementModal({ ...ajustementModal, nouvelleQuantite: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base font-bold text-slate-900 shadow-sm focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Motif de l'ajustement
                </label>
                <input
                  type="text"
                  value={ajustementModal.motif}
                  onChange={(e) => setAjustementModal({ ...ajustementModal, motif: e.target.value })}
                  placeholder="Ex: Comptage inventaire, Réception fournisseur..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAjustementModal(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Annuler
                </button>
                <Bouton type="submit" disabled={ajustementEnCours}>
                  {ajustementEnCours ? 'Enregistrement…' : 'Enregistrer la quantité'}
                </Bouton>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
