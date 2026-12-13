import { useState, useMemo, useEffect } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, Bouton, Champ, Select, Tableau, StatCard, useCharge } from '../components/ui.jsx';
import { imprimerBilanStockEquipe, imprimerBordereauDotation } from '../lib/rapportPdf.js';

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
  const { compte } = useAuth();
  const estAdmin = compte?.role === 'admin' || compte?.role === 'super_admin';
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
  const stocksCentral = useCharge(() => api.get('/stock?central=1'));
  const alertes = useCharge(() => api.get('/stock/alertes'));
  const mouvementsHist = useCharge(() => api.get('/stock/mouvements?limit=300'));
  const resumeEquipes = useCharge(() => api.get('/stock/equipes-resume'));
  const demandesDotation = useCharge(() => api.get('/stock/demandes'));

  // Mode de gestion : 'demandes_bordereaux' | 'suivi_equipes' | 'consulter' | 'journal_audit' | 'dotation_rapide' | 'import_csv' | 'mouvement_unitaire'
  const [onglet, setOnglet] = useState('demandes_bordereaux');
  const [filtreDemandesStatut, setFiltreDemandesStatut] = useState('tous');
  const [emissionModal, setEmissionModal] = useState(null);
  const [emissionEnCours, setEmissionEnCours] = useState(false);
  const [apercuBordereau, setApercuBordereau] = useState(null);

  useEffect(() => {
    const t = setInterval(() => {
      demandesDotation.recharger();
    }, 8000);
    return () => clearInterval(t);
  }, []);

  function uniteNormalisee(code, uniteRaw) {
    const c = String(code || '').toUpperCase();
    if (/^CPC[_-]?\d+$/.test(c)) return 'pièce';
    return uniteRaw || 'pièce';
  }

  function metrageCpcInfo(code, qte) {
    const m = String(code || '').toUpperCase().match(/^CPC[_-]?(\d+)$/);
    if (!m || !qte || Number(qte) <= 0) return null;
    const unitaireM = Number(m[1]);
    return `${Number(qte) * unitaireM}m (${qte}×${unitaireM}m)`;
  }

  function ouvrirModalEmission(demande) {
    const centralList = Array.isArray(stocksCentral.data) ? stocksCentral.data : [];
    const equipesResList = Array.isArray(resumeEquipes.data?.equipes) ? resumeEquipes.data.equipes : [];
    const eqCourante = equipesResList.find((e) => Number(e.equipe_id) === Number(demande.equipe_id));

    setEmissionModal({
      id: demande.id,
      reference: demande.reference,
      equipeNom: demande.equipe?.nom || `#${demande.equipe_id}`,
      demandeurNom: demande.demandeur?.nom || 'Chef d\'équipe',
      note_demande: demande.note_demande || '',
      note_gestionnaire: demande.note_gestionnaire || '',
      de_type: compte?.ville_id ? 'ville' : 'central',
      de_id: compte?.ville_id ? String(compte.ville_id) : '0',
      lignes: (demande.lignes || []).map((l) => {
        const stCentral = centralList.find((s) => Number(s.article_id) === Number(l.article_id));
        const stEqLive = (eqCourante?.articles || []).find((a) => Number(a.article_id) === Number(l.article_id));
        const code = l.article?.code || `#${l.article_id}`;
        const restantDeclare = l.quantite_restante_equipe != null
          ? Number(l.quantite_restante_equipe)
          : (stEqLive ? Number(stEqLive.quantite) : 0);
        const stockSys = l.stock_systeme_equipe != null
          ? Number(l.stock_systeme_equipe)
          : (stEqLive ? Number(stEqLive.quantite) : restantDeclare);

        return {
          article_id: l.article_id,
          code,
          libelle: l.article?.libelle || '',
          unite: uniteNormalisee(code, l.article?.unite),
          stock_systeme_equipe: stockSys,
          quantite_restante_equipe: restantDeclare,
          ecart_inventaire: restantDeclare - stockSys,
          quantite_demandee: Number(l.quantite_demandee) || 0,
          quantite_accordee: l.quantite_accordee != null ? Number(l.quantite_accordee) : (Number(l.quantite_demandee) || 0),
          dispo_central: stCentral ? Number(stCentral.quantite) : 0,
        };
      }),
    });
  }

  async function soumettreEmissionBordereau(e) {
    e.preventDefault();
    if (!emissionModal) return;
    setEmissionEnCours(true);
    setErreur(null);
    setSucces(null);
    try {
      const res = await api.post(`/stock/demandes/${emissionModal.id}/emettre-bordereau`, {
        de_type: emissionModal.de_type,
        de_id: emissionModal.de_type === 'ville' ? Number(emissionModal.de_id || 0) : 0,
        note_gestionnaire: emissionModal.note_gestionnaire,
        lignes: emissionModal.lignes.map((l) => ({
          article_id: l.article_id,
          quantite_accordee: Math.max(0, Number(l.quantite_accordee) || 0),
        })),
      });
      setSucces(res.message || `Bordereau ${emissionModal.reference} émis et envoyé au Chef d'équipe pour signature.`);
      setEmissionModal(null);
      demandesDotation.recharger();
      stocks.recharger();
      stocksCentral.recharger();
      mouvementsHist.recharger();
    } catch (err) {
      setErreur(err.corps?.error ?? err.corps?.message ?? err.message ?? 'Échec d\'émission du bordereau.');
    } finally {
      setEmissionEnCours(false);
    }
  }

  // Filtres avancés pour le journal d'audit anti-détournement
  const [filtreAuditFlux, setFiltreAuditFlux] = useState('tous');
  const [rechercheAudit, setRechercheAudit] = useState('');
  const [filtreAuditAuteur, setFiltreAuditAuteur] = useState('');
  const [filtreAuditEquipe, setFiltreAuditEquipe] = useState('');
  const [rechercheEquipeStock, setRechercheEquipeStock] = useState('');
  const [filtreSanteEquipe, setFiltreSanteEquipe] = useState('tous'); // 'tous' | 'alerte' | 'ok'
  const [equipeStockSelectionneeId, setEquipeStockSelectionneeId] = useState(null);
  const [detailEquipeOnglet, setDetailEquipeOnglet] = useState('inventaire'); // 'inventaire' | 'mouvements'
  const [afficherAlertesBandeau, setAfficherAlertesBandeau] = useState(false);
  const [rechercheDemandes, setRechercheDemandes] = useState('');
  const [rechercheDepot, setRechercheDepot] = useState('');
  const [filtreDepotEtat, setFiltreDepotEtat] = useState('tous'); // 'tous' | 'alerte'
  const [modeOperations, setModeOperations] = useState('dotation_rapide'); // 'dotation_rapide' | 'mouvement_unitaire' | 'import_csv'
  const [articleAAjouter, setArticleAAjouter] = useState('');

  // Sentinelle Stock Chap IA (Rupture J+5 & Anomalies de consommation)
  const [sentinelleIa, setSentinelleIa] = useState(null);
  const [sentinelleChargement, setSentinelleChargement] = useState(false);

  async function chargerSentinelleStockIa() {
    setSentinelleChargement(true);
    try {
      const res = await api.get('/ai-admin/sentinelle-stock');
      setSentinelleIa(res);
    } catch (err) {
      setErreur(err?.message || 'Sentinelle Chap IA indisponible.');
    } finally {
      setSentinelleChargement(false);
    }
  }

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

  // État formulaire Dotation Rapide en 1 clic (Équipe ou Dépôt de Ville)
  const [dotationVersType, setDotationVersType] = useState('equipe'); // 'equipe' | 'ville'
  const [dotationEquipeId, setDotationEquipeId] = useState('');
  const [dotationVilleId, setDotationVilleId] = useState('');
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

    if (dotationVersType === 'ville' && !dotationVilleId) {
      setErreur('Veuillez sélectionner la ville bénéficiaire de la dotation.');
      return;
    }
    if (dotationVersType === 'equipe' && !dotationEquipeId) {
      setErreur('Veuillez sélectionner l\'équipe bénéficiaire de la dotation.');
      return;
    }

    if (lignesDotation.length === 0) {
      setErreur('Veuillez ajouter au moins un article dans le lot de dotation.');
      return;
    }

    setEnvoi(true);
    try {
      const payload = {
        vers_type: dotationVersType,
        lignes: lignesDotation.map((l) => ({
          article_id: l.article_id,
          quantite: Number(l.quantite),
        })),
        de_type: 'central',
        de_id: 0,
        motif: dotationVersType === 'ville' ? 'dotation_ville_pack' : 'dotation_equipe_pack',
      };
      if (dotationVersType === 'ville') {
        payload.ville_id = Number(dotationVilleId);
      } else {
        payload.equipe_id = Number(dotationEquipeId);
      }

      const res = await api.post('/stock/dotation-lot', payload);

      setSucces(res.message || 'Dotation attribuée avec succès !');
      stocks.recharger();
      alertes.recharger();
      mouvementsHist.recharger();
      setLignesDotation([]);
      setDotationEquipeId('');
      setDotationVilleId('');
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
          unite: '-',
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

    // Filtre Équipe (dotations + sorties + ajustements de cette équipe)
    if (filtreAuditEquipe) {
      const eqId = String(filtreAuditEquipe);
      const matchVers = m.vers_type === 'equipe' && String(m.vers_id) === eqId;
      const matchDe = m.de_type === 'equipe' && String(m.de_id) === eqId;
      if (!matchVers && !matchDe) return false;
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

  function nomTrajet(type, id) {
    if (type === 'equipe') {
      const eq = listeEquipes.find((e) => String(e.id) === String(id));
      return eq ? `Équipe ${eq.nom}` : `Équipe #${id}`;
    }
    if (type === 'ville') {
      const v = listeVilles.find((x) => String(x.id) === String(id));
      return v ? `Dépôt ${v.nom}` : `Ville #${id}`;
    }
    if (type === 'central') return 'Stock Central';
    if (type === 'transit' || type === 'transit_dotation') return `Transit Bordereau #${id} (Attente signature Chef)`;
    if (type === 'exterieur') return 'Fournisseur / Extérieur';
    if (type === 'rebut') return 'Régularisation / Rebut';
    return `${type} #${id}`;
  }

  // Export CSV propre du Journal d'Audit Anti-Détournement
  function exporterAuditJournalCsv() {
    if (mouvementsFiltres.length === 0) {
      alert('Aucun mouvement à exporter pour les filtres actuels.');
      return;
    }
    const lignes = [
      ['Date & Heure', 'Auteur', 'Rôle Auteur', 'Code Article', 'Libellé Article', 'De (Origine)', 'Vers (Destination)', 'Quantité', 'Unité', 'Motif Déclaré', 'Réf Opération'].join(';')
    ];
    mouvementsFiltres.forEach(m => {
      lignes.push([
        m.created_at ? new Date(m.created_at).toLocaleString('fr-FR') : '-',
        `"${String(m.auteur?.nom ?? 'Système').replace(/"/g, '""')}"`,
        `"${String(m.auteur?.role ?? 'admin').replace(/"/g, '""')}"`,
        `"${String(m.article?.code ?? '').replace(/"/g, '""')}"`,
        `"${String(m.article?.libelle ?? '').replace(/"/g, '""')}"`,
        `"${nomTrajet(m.de_type, m.de_id).replace(/"/g, '""')}"`,
        `"${nomTrajet(m.vers_type, m.vers_id).replace(/"/g, '""')}"`,
        m.quantite,
        `"${String(m.article?.unite ?? 'U').replace(/"/g, '""')}"`,
        `"${String(m.motif ?? '').replace(/"/g, '""')}"`,
        `"${String(m.operation_id ?? m.intervention_id ?? '').replace(/"/g, '""')}"`
      ].join(';'));
    });
    const blob = new Blob(['\uFEFF' + lignes.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `historique_stock_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const totauxStock = useMemo(() => {
    const listEq = resumeEquipes.data?.equipes ?? [];
    const totalPiecesEquipes = listEq.reduce((acc, eq) => acc + (Number(eq.total_pieces) || 0), 0);
    const alertesList = alertes.data ?? [];
    const nbRuptures = alertesList.filter((a) => Number(a.quantite) <= 0).length;
    const nbFaibles = alertesList.filter((a) => Number(a.quantite) > 0 && Number(a.quantite) <= 5).length;
    return {
      totalPieces: totalPiecesEquipes,
      nbEquipes: listEq.length,
      nbRuptures,
      nbFaibles,
      totalAlertes: alertesList.length,
    };
  }, [resumeEquipes.data, alertes.data]);

  return (
    <div className="space-y-6">
      {/* En-tête épuré style GLPI / Google */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Stock & Matériel</h1>
        <div className="flex items-center gap-2">
          <Bouton
            variante="primaire"
            onClick={chargerSentinelleStockIa}
            disabled={sentinelleChargement}
          >
            {sentinelleChargement ? 'Analyse IA...' : 'Sentinelle Chap IA (J+5)'}
          </Bouton>
          <Bouton
            variante="neutre"
            onClick={exporterInventaire}
            disabled={exportEnCours}
            title="Télécharger l'inventaire filtré au format CSV / Excel"
          >
            {exportEnCours ? 'Téléchargement…' : 'Exporter CSV'}
          </Bouton>
          <Bouton
            variante="neutre"
            onClick={() => {
              demandesDotation.recharger();
              stocks.recharger();
              stocksCentral.recharger();
              alertes.recharger();
              resumeEquipes.recharger();
              mouvementsHist.recharger();
            }}
          >
            Actualiser
          </Bouton>
        </div>
      </div>

      {/* Cartes KPI épurées (StatCards) */}
      {sentinelleIa && (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-4 shadow-xs">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Sentinelle Stock Chap IA : Prévision J+5 et Contrôle Anti-Coulage</h3>
              <p className="text-xs text-slate-600">
                Moyenne câble entreprise : <strong>{sentinelleIa.moyenne_entreprise_cable_m ?? 0} m / dossier clôturé</strong>
                {sentinelleIa.total_dossiers_analyses ? ` (sur ${sentinelleIa.total_dossiers_analyses} raccordements mesurés)` : ''}
              </p>
              {sentinelleIa.synthese_ia && (
                <p className="mt-1 text-xs font-medium text-indigo-950">{sentinelleIa.synthese_ia}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSentinelleIa(null)}
              className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              Fermer
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
              <p className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                Prévisions de rupture sous 7 jours ({sentinelleIa.ruptures_prevues_j5?.length || 0})
              </p>
              {(!sentinelleIa.ruptures_prevues_j5 || sentinelleIa.ruptures_prevues_j5.length === 0) ? (
                <p className="text-xs text-emerald-700 font-medium">Aucune rupture imminente détectée au rythme actuel.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs">
                  {sentinelleIa.ruptures_prevues_j5.map((r, ri) => (
                    <li key={ri} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900">{r.libelle}</span>{' '}
                        <span className="font-mono text-[11px] text-slate-500">({r.code})</span>
                        <p className="text-[11px] text-slate-500">
                          Central : {r.stock_central} {r.unite} | Flux : {r.vitesse_jour}/j | Réappro : +{r.commande_suggeree}
                        </p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${r.urgence === 'critique' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>
                        {r.jours_autonomie != null ? `${r.jours_autonomie} j` : 'Stock bas'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
              <p className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                Équipes à réapprovisionner ({sentinelleIa.equipes_a_reapprovisionner?.length || 0})
              </p>
              {(!sentinelleIa.equipes_a_reapprovisionner || sentinelleIa.equipes_a_reapprovisionner.length === 0) ? (
                <p className="text-xs text-emerald-700 font-medium">Toutes les équipes disposent d'un kit complet (ONT, PTO, Câble).</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs">
                  {sentinelleIa.equipes_a_reapprovisionner.map((eq, ei) => (
                    <li key={ei} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">{eq.equipe}</p>
                        <p className="text-[11px] text-amber-800 font-medium">Stock restant : {eq.detail}</p>
                      </div>
                      <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                        À doter
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
              <p className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                Écarts de consommation & Rebuts ({sentinelleIa.anomalies_consommation?.length || 0})
              </p>
              {(!sentinelleIa.anomalies_consommation || sentinelleIa.anomalies_consommation.length === 0) ? (
                <p className="text-xs text-emerald-700 font-medium">Aucun dépassement anormal détecté par rapport à la moyenne.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {sentinelleIa.anomalies_consommation.map((an, ai) => (
                    <li key={ai} className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-rose-950">
                      <p className="font-bold">{an.equipe}</p>
                      <p className="text-[11px] mt-0.5">{an.alerte}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          titre="Matériel en circulation"
          valeur={totauxStock.totalPieces.toLocaleString('fr-FR')}
          unite="unités"
          statut="neutre"
        />
        <StatCard
          titre="Équipes dotées"
          valeur={totauxStock.nbEquipes}
          unite="équipes"
          statut="info"
        />
        <StatCard
          titre="Alertes stock (≤ 5)"
          valeur={totauxStock.nbFaibles}
          statut={totauxStock.nbFaibles > 0 ? "alerte" : "succes"}
          badge={totauxStock.nbFaibles > 0 ? "Réappro requis" : "OK"}
        />
        <StatCard
          titre="Ruptures de stock"
          valeur={totauxStock.nbRuptures}
          statut={totauxStock.nbRuptures > 0 ? "danger" : "succes"}
          badge={totauxStock.nbRuptures > 0 ? "Critique" : "0 rupture"}
        />
      </div>

      {/* Alertes actives sous forme de bandeau repliable */}
      {alertes.data?.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-2 w-2 rounded-full bg-amber-500" />
              <span className="text-xs font-bold text-amber-950">
                {alertes.data.length} {alertes.data.length > 1 ? 'alertes' : 'alerte'} de stock sous le seuil (≤ 5)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAfficherAlertesBandeau((v) => !v)}
              className="text-xs font-bold text-[#142D4E] hover:text-[#0284C7] transition-colors"
            >
              {afficherAlertesBandeau ? 'Masquer le détail' : 'Voir le détail'}
            </button>
          </div>
          {afficherAlertesBandeau && (
            <ul className="mt-3 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs">
              {alertes.data.map((a) => (
                <li key={a.id} className="bg-white rounded-lg p-2.5 border border-amber-200/80 flex items-center justify-between">
                  <div className="min-w-0 pr-2">
                    <span className="font-semibold text-slate-800 block truncate">{a.proprietaire}</span>
                    <span className="text-[11px] text-slate-500 block truncate">{a.article?.code} - {a.article?.libelle}</span>
                  </div>
                  <span className={`shrink-0 font-mono font-bold px-2 py-0.5 rounded text-xs ${
                    a.quantite <= 0 ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-amber-50 text-amber-700 border border-amber-200'
                  }`}>
                    {a.quantite <= 0 ? 'Rupture' : `${a.quantite} ${a.article?.unite || ''}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Navigation 5 onglets épurés ChapTech */}
      <div className="flex border-b border-slate-200 space-x-1 overflow-x-auto">
        <button
          type="button"
          onClick={() => { setOnglet('demandes_bordereaux'); setErreur(null); setSucces(null); demandesDotation.recharger(); }}
          className={`pb-2.5 px-3.5 text-xs font-bold border-b-2 whitespace-nowrap transition-all flex items-center gap-1.5 ${
            onglet === 'demandes_bordereaux'
              ? 'border-[#142D4E] text-[#142D4E]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <span>Demandes & Bordereaux</span>
          {((demandesDotation.data?.compteurs?.soumise || 0) + (demandesDotation.data?.compteurs?.contestee || 0)) > 0 && (
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-rose-600 text-white font-extrabold">
              {(demandesDotation.data?.compteurs?.soumise || 0) + (demandesDotation.data?.compteurs?.contestee || 0)}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => { setOnglet('suivi_equipes'); setErreur(null); setSucces(null); resumeEquipes.recharger(); }}
          className={`pb-2.5 px-3.5 text-xs font-bold border-b-2 whitespace-nowrap transition-all ${
            onglet === 'suivi_equipes'
              ? 'border-[#142D4E] text-[#142D4E]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Par équipe
          {resumeEquipes.data?.equipes && (
            <span className="ml-1.5 text-[10px] px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-700">
              {resumeEquipes.data.equipes.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => { setOnglet('consulter'); setErreur(null); setSucces(null); }}
          className={`pb-2.5 px-3.5 text-xs font-bold border-b-2 whitespace-nowrap transition-all ${
            onglet === 'consulter'
              ? 'border-[#142D4E] text-[#142D4E]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Dépôt central & Villes
        </button>

        <button
          type="button"
          onClick={() => {
            setOnglet('operations');
            setErreur(null);
            setSucces(null);
            if (!estAdmin && modeOperations === 'dotation_rapide') {
              setModeOperations('mouvement_unitaire');
            } else if (estAdmin && modeOperations === 'dotation_rapide' && lignesDotation.length === 0) {
              appliquerPack('pack_standard');
            }
          }}
          className={`pb-2.5 px-3.5 text-xs font-bold border-b-2 whitespace-nowrap transition-all ${
            onglet === 'operations'
              ? 'border-[#142D4E] text-[#142D4E]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Doter / Transférer
        </button>

        <button
          type="button"
          onClick={() => { setOnglet('journal_audit'); setErreur(null); setSucces(null); mouvementsHist.recharger(); }}
          className={`pb-2.5 px-3.5 text-xs font-bold border-b-2 whitespace-nowrap transition-all ${
            onglet === 'journal_audit'
              ? 'border-[#142D4E] text-[#142D4E]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Journal des mouvements
          {mouvementsListe.length > 0 && (
            <span className="ml-1.5 text-[10px] px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-700">
              {mouvementsListe.length}
            </span>
          )}
        </button>
      </div>

      {/* Messages globaux Succès / Erreur */}
      {erreur && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
          {erreur}
        </div>
      )}
      {succes && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
          {succes}
        </div>
      )}

      {/* ========================================================================= */}
      {/* ONGLET DEMANDES ÉQUIPES & BORDEREAUX CONTRADICTOIRES SIGNÉS               */}
      {/* ========================================================================= */}
      {onglet === 'demandes_bordereaux' && (() => {
        const listeDem = Array.isArray(demandesDotation.data?.demandes) ? demandesDotation.data.demandes : [];
        const cpt = demandesDotation.data?.compteurs || {};
        const contestationsActives = listeDem.filter((d) => d.statut === 'contestee');
        const qDem = rechercheDemandes.trim().toLowerCase();
        const demandesAffichees = listeDem.filter((d) => {
          if (filtreDemandesStatut !== 'tous' && d.statut !== filtreDemandesStatut) return false;
          if (!qDem) return true;
          const hay = `${d.reference || ''} ${d.equipe?.nom || ''} ${d.demandeur?.nom || ''} ${d.note_demande || ''}`.toLowerCase();
          return hay.includes(qDem);
        });

        const badgeStatut = (st) => {
          if (st === 'soumise') return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-800 border border-sky-200">À préparer</span>;
          if (st === 'bordereau_emis') return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">Attente signature Chef</span>;
          if (st === 'signee_validee') return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">Signé & Crédité</span>;
          if (st === 'contestee') return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300">Écart contesté</span>;
          return <span className="text-xs font-semibold text-slate-600">{st}</span>;
        };

        return (
          <div className="space-y-4">
            {/* Barre de recherche + filtres de statut épurés */}
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-3">
              <input
                type="search"
                value={rechercheDemandes}
                onChange={(e) => setRechercheDemandes(e.target.value)}
                placeholder="Rechercher référence, équipe ou chef..."
                className="w-full sm:w-72 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs text-slate-800 placeholder-slate-400 outline-none focus:border-[#0284C7] focus:bg-white"
              />
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'tous', label: `Tous (${listeDem.length})` },
                  { id: 'soumise', label: `À traiter (${cpt.soumise || 0})` },
                  { id: 'bordereau_emis', label: `Attente signature (${cpt.bordereau_emis || 0})` },
                  { id: 'signee_validee', label: `Signés (${cpt.signee_validee || 0})` },
                  { id: 'contestee', label: `Contestés (${cpt.contestee || 0})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFiltreDemandesStatut(f.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                      filtreDemandesStatut === f.id
                        ? 'bg-[#142D4E] text-white border-[#142D4E]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Bannière rouge immédiate pour l'Admin en cas d'écart signalé par un Chef */}
            {contestationsActives.length > 0 && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-wider text-rose-900">
                  {contestationsActives.length} bordereau(x) refusé(s) pour écart (0 pièce imputée à l'équipe)
                </p>
                {contestationsActives.map((c) => (
                  <div key={c.id} className="bg-white rounded-lg border border-rose-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono font-extrabold text-rose-800">{c.reference}</span>
                      {'-'}
                      <span className="font-bold text-slate-900">{c.equipe?.nom}</span>
                      {' (Chef : '}
                      <span className="font-semibold">{c.demandeur?.nom}</span>
                      {') : '}
                      <span className="text-rose-700 font-semibold">« {c.motif_contestation} »</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => ouvrirModalEmission(c)}
                        className="rounded-lg bg-rose-700 text-white px-3 py-1.5 text-xs font-bold hover:bg-rose-800"
                      >
                        Corriger & Ré-émettre Bordereau
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {demandesDotation.chargement && listeDem.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 bg-white rounded-xl border border-slate-200">
                Chargement des demandes de dotation et bordereaux...
              </div>
            ) : demandesAffichees.length === 0 ? (
              <div className="p-10 text-center bg-white rounded-xl border border-slate-200">
                <p className="text-sm font-bold text-slate-700">Aucune demande de dotation ou bordereau dans cette vue.</p>
                <p className="text-xs text-slate-500 mt-1">
                  Dès qu'un Chef d'équipe lance une demande depuis l'APK ChapTech, elle apparaît ici en temps réel avec alerte sonore.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {demandesAffichees.map((d) => (
                  <div key={d.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs hover:border-slate-300 transition-all">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-black text-[#142D4E]">{d.reference}</span>
                          {badgeStatut(d.statut)}
                          <span className="text-xs font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded">
                            Équipe : {d.equipe?.nom || `#${d.equipe_id}`}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600">
                          Demandé par <strong>{d.demandeur?.nom || 'Chef'}</strong> le {d.created_at ? new Date(d.created_at).toLocaleString('fr-FR') : '-'}
                          {d.gestionnaire && (
                            <> • Préparé par <strong>{d.gestionnaire.nom}</strong></>
                          )}
                          {d.signe_le && (
                            <> • <span className="text-emerald-700 font-semibold">Signé le {new Date(d.signe_le).toLocaleString('fr-FR')}</span></>
                          )}
                        </p>
                        {d.note_demande && (
                          <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200/80 rounded px-2.5 py-1 inline-block mt-1">
                            💬 Note du Chef : <em>{d.note_demande}</em>
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {(d.statut === 'soumise' || d.statut === 'contestee') && (
                          <Bouton onClick={() => ouvrirModalEmission(d)}>
                            Préparer & Émettre Bordereau
                          </Bouton>
                        )}
                        <button
                          type="button"
                          onClick={() => setApercuBordereau(d)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          Voir Bordereau
                        </button>
                        <button
                          type="button"
                          onClick={() => imprimerBordereauDotation(d)}
                          className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800 hover:bg-sky-100"
                        >
                          Imprimer PDF
                        </button>
                      </div>
                    </div>

                    {/* Détail contradictoire des articles : Restant Équipe | Demandé | Accordé | Écart */}
                    <div className="mt-3 pt-3 border-t border-slate-100 overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="text-[10px] uppercase text-slate-500 border-b border-slate-100">
                          <tr>
                            <th className="py-1.5 text-left">Article</th>
                            <th className="py-1.5 text-right">Restant Équipe</th>
                            <th className="py-1.5 text-right">Demandé</th>
                            <th className="py-1.5 text-right">Accordé</th>
                            <th className="py-1.5 text-right">Écart</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                          {(d.lignes || []).map((l) => {
                            const code = l.article?.code || `#${l.article_id}`;
                            const unite = uniteNormalisee(code, l.article?.unite);
                            const restant = l.quantite_restante_equipe ?? l.stock_systeme_equipe ?? 0;
                            const ecartInv = Number(l.ecart_inventaire || 0);
                            const ecartDot = l.quantite_accordee != null
                              ? Number(l.quantite_accordee) - Number(l.quantite_demandee || 0)
                              : null;
                            const cpcInfo = metrageCpcInfo(code, l.quantite_accordee ?? l.quantite_demandee);

                            return (
                              <tr key={l.id}>
                                <td className="py-1.5 pr-2">
                                  <span className="font-bold text-slate-900">{code}</span>
                                  <span className="text-slate-500 ml-1.5">{l.article?.libelle || ''}</span>
                                  {cpcInfo && (
                                    <span className="ml-1.5 inline-block rounded bg-indigo-50 px-1.5 py-0.2 text-[10px] font-bold text-indigo-700 border border-indigo-200">
                                      Câble : {cpcInfo}
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono font-semibold text-slate-700">
                                  {restant} {unite}
                                  {ecartInv !== 0 && (
                                    <span className="ml-1 text-[10px] font-extrabold text-rose-600">
                                      (inv {ecartInv > 0 ? `+${ecartInv}` : ecartInv})
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono font-bold text-slate-900">
                                  {l.quantite_demandee} {unite}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono font-extrabold text-sky-700">
                                  {l.quantite_accordee != null ? `${l.quantite_accordee} ${unite}` : '-'}
                                </td>
                                <td className="py-1.5 pl-2 text-right font-mono font-extrabold">
                                  {ecartDot != null ? (
                                    <span className={ecartDot === 0 ? 'text-emerald-700' : ecartDot < 0 ? 'text-amber-700' : 'text-sky-700'}>
                                      {ecartDot > 0 ? `+${ecartDot}` : ecartDot}
                                    </span>
                                  ) : (
                                    <span className={ecartInv !== 0 ? 'text-rose-600' : 'text-slate-400'}>
                                      {ecartInv !== 0 ? (ecartInv > 0 ? `+${ecartInv}` : ecartInv) : '0'}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* ONGLET SUIVI EN DIRECT DES ÉQUIPES                                        */}
      {/* ========================================================================= */}
      {onglet === 'suivi_equipes' && (() => {
        const toutesEquipes = resumeEquipes.data?.equipes || [];

        const calculerSyntheseEquipe = (eq) => {
          const arts = eq.articles || [];
          let ont = 0;
          let pto = 0;
          let cableM = 0;
          let accessoires = 0;
          const parCategorie = { equipements: [], cables: [], fixation: [] };

          arts.forEach((art) => {
            const c = `${art.code || ''} ${art.libelle || ''}`.toLowerCase();
            const q = Number(art.quantite || 0);
            if (c.includes('ont') || c.includes('modem')) {
              ont += q;
              parCategorie.equipements.push(art);
            } else if (c.includes('pto') || c.includes('prise')) {
              pto += q;
              parCategorie.equipements.push(art);
            } else if (c.includes('cpc_') || c.includes('fibre') || c.includes('cable') || c.includes('drop') || c.includes('jarret')) {
              const info = metrageCpcInfo(art.code, q);
              cableM += info ? info.metres : q;
              parCategorie.cables.push({ ...art, metrageInfo: info });
            } else {
              accessoires += q;
              parCategorie.fixation.push(art);
            }
          });

          const besoinReappro = ont < 1 || pto < 1 || cableM < 50 || (eq.nb_ruptures || 0) > 0;
          return { ont, pto, cableM: Math.round(cableM), accessoires, parCategorie, besoinReappro };
        };

        const qEq = rechercheEquipeStock.trim().toLowerCase();
        const equipesFiltrees = toutesEquipes.filter((eq) => {
          const syn = calculerSyntheseEquipe(eq);
          if (filtreSanteEquipe === 'alerte' && !syn.besoinReappro && (eq.nb_faibles || 0) === 0) return false;
          if (filtreSanteEquipe === 'ok' && (syn.besoinReappro || (eq.nb_faibles || 0) > 0)) return false;
          if (!qEq) return true;
          return (eq.nom || '').toLowerCase().includes(qEq) ||
            (eq.articles || []).some((a) => `${a.code} ${a.libelle}`.toLowerCase().includes(qEq));
        });

        const equipeActive = equipesFiltrees.find((e) => String(e.equipe_id) === String(equipeStockSelectionneeId))
          || equipesFiltrees[0]
          || null;
        const synActive = equipeActive ? calculerSyntheseEquipe(equipeActive) : null;

        return (
          <div className="space-y-4">
            {/* Barre de filtrage claire */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={rechercheEquipeStock}
                  onChange={(e) => setRechercheEquipeStock(e.target.value)}
                  placeholder="Rechercher une équipe ou un article..."
                  className="w-60 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs outline-none focus:border-[#0284C7] focus:bg-white"
                />
                <div className="flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
                  {[
                    { id: 'tous', label: `Toutes (${toutesEquipes.length})` },
                    { id: 'alerte', label: 'À réapprovisionner' },
                    { id: 'ok', label: 'Kit complet' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFiltreSanteEquipe(f.id)}
                      className={`rounded-lg px-3 py-1.5 transition cursor-pointer ${
                        filtreSanteEquipe === f.id
                          ? 'bg-white text-[#142D4E] shadow-2xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <Bouton
                variante="neutre"
                onClick={() => {
                  resumeEquipes.recharger();
                  alertes.recharger();
                }}
              >
                Actualiser
              </Bouton>
            </div>

            {resumeEquipes.chargement && (
              <div className="p-8 text-center text-sm font-semibold text-slate-500 bg-white rounded-2xl border border-slate-200">
                Chargement des stocks d&apos;équipes...
              </div>
            )}

            {!resumeEquipes.chargement && equipesFiltrees.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500 bg-white rounded-2xl border border-slate-200">
                Aucune équipe ne correspond à ce filtre.
              </div>
            )}

            {!resumeEquipes.chargement && equipesFiltrees.length > 0 && (
              <div className="grid gap-4 lg:grid-cols-12 items-start">
                {/* Colonne gauche : Cartes synthétiques par équipe (4 jauges lisibles) */}
                <div className="lg:col-span-5 space-y-2.5">
                  {equipesFiltrees.map((eq) => {
                    const syn = calculerSyntheseEquipe(eq);
                    const estSel = equipeActive && String(equipeActive.equipe_id) === String(eq.equipe_id);
                    return (
                      <div
                        key={eq.equipe_id}
                        onClick={() => setEquipeStockSelectionneeId(eq.equipe_id)}
                        className={`rounded-2xl border p-4 transition cursor-pointer ${
                          estSel
                            ? 'border-[#0284C7] bg-sky-50/40 ring-2 ring-[#0284C7]/15 shadow-xs'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#142D4E] text-white font-extrabold text-xs">
                              {eq.nom.slice(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-extrabold text-[#142D4E] truncate">{eq.nom}</p>
                              <p className="text-[11px] text-slate-500">{eq.total_pieces} unités au total</p>
                            </div>
                          </div>
                          <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold ${
                            syn.besoinReappro
                              ? 'bg-rose-100 text-rose-800'
                              : (eq.nb_faibles > 0 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800')
                          }`}>
                            {syn.besoinReappro ? 'Réappro requis' : (eq.nb_faibles > 0 ? `${eq.nb_faibles} bas` : 'Kit prêt')}
                          </span>
                        </div>

                        {/* 4 jauges métier lisibles au lieu de 20 micro-tuiles */}
                        <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                          <div className={`rounded-xl px-2 py-1.5 ${syn.ont <= 0 ? 'bg-rose-50 text-rose-800' : 'bg-slate-50 text-slate-800'}`}>
                            <p className="text-[10px] font-semibold opacity-70">ONT</p>
                            <p className="text-sm font-black">{syn.ont}</p>
                          </div>
                          <div className={`rounded-xl px-2 py-1.5 ${syn.pto <= 0 ? 'bg-rose-50 text-rose-800' : 'bg-slate-50 text-slate-800'}`}>
                            <p className="text-[10px] font-semibold opacity-70">PTO</p>
                            <p className="text-sm font-black">{syn.pto}</p>
                          </div>
                          <div className={`rounded-xl px-2 py-1.5 ${syn.cableM < 50 ? 'bg-amber-50 text-amber-800' : 'bg-slate-50 text-slate-800'}`}>
                            <p className="text-[10px] font-semibold opacity-70">Câble</p>
                            <p className="text-sm font-black">{syn.cableM}m</p>
                          </div>
                          <div className="rounded-xl bg-slate-50 px-2 py-1.5 text-slate-800">
                            <p className="text-[10px] font-semibold opacity-70">Quinc.</p>
                            <p className="text-sm font-black">{syn.accessoires}</p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Colonne droite : Détail propre et classé par catégorie pour l'équipe sélectionnée */}
                {equipeActive && synActive && (
                  <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-4">
                      <div>
                        <h3 className="text-base font-extrabold text-[#142D4E]">{equipeActive.nom}</h3>
                        <p className="text-xs text-slate-500">
                          {synActive.ont} ONT · {synActive.pto} PTO · {synActive.cableM} m de câble · {synActive.accessoires} accessoires
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Bouton
                          variante="neutre"
                          onClick={() => imprimerBilanStockEquipe(
                            equipeActive.articles || [],
                            equipeActive.derniers_mouvements || [],
                            { equipeNom: equipeActive.nom },
                          )}
                        >
                          Imprimer PDF
                        </Bouton>
                        <Bouton
                          variante="primaire"
                          onClick={() => {
                            setDotationEquipeId(String(equipeActive.equipe_id));
                            setOnglet('operations');
                            setModeOperations('dotation_rapide');
                            if (lignesDotation.length === 0) appliquerPack('pack_standard');
                          }}
                        >
                          Doter l&apos;équipe
                        </Bouton>
                      </div>
                    </div>

                    {/* Sous-onglets Inventaire vs Consommations */}
                    <div className="flex items-center justify-between border-b border-slate-100 px-5">
                      <div className="flex space-x-4">
                        <button
                          type="button"
                          onClick={() => setDetailEquipeOnglet('inventaire')}
                          className={`border-b-2 py-2.5 text-xs font-bold cursor-pointer ${
                            detailEquipeOnglet === 'inventaire'
                              ? 'border-[#0284C7] text-[#0284C7]'
                              : 'border-transparent text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          Inventaire classé ({(equipeActive.articles || []).length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailEquipeOnglet('mouvements')}
                          className={`border-b-2 py-2.5 text-xs font-bold cursor-pointer ${
                            detailEquipeOnglet === 'mouvements'
                              ? 'border-[#0284C7] text-[#0284C7]'
                              : 'border-transparent text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          Dernières sorties ({(equipeActive.derniers_mouvements || []).length})
                        </button>
                      </div>
                    </div>

                    {detailEquipeOnglet === 'inventaire' ? (
                      <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
                        {[
                          { titre: 'Équipements Abonné (ONT & PTO)', liste: synActive.parCategorie.equipements },
                          { titre: 'Câbles & Bobines Fibre', liste: synActive.parCategorie.cables },
                          { titre: 'Armement & Quincaillerie', liste: synActive.parCategorie.fixation },
                        ].map((cat) => cat.liste.length > 0 && (
                          <div key={cat.titre} className="p-4 space-y-2">
                            <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                              {cat.titre}
                            </p>
                            <div className="divide-y divide-slate-100 rounded-xl border border-slate-100">
                              {cat.liste.map((art) => {
                                const q = Number(art.quantite || 0);
                                const badgeClass = q <= 0
                                  ? 'bg-rose-100 text-rose-800'
                                  : (q <= 5 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800');
                                const badgeTxt = q <= 0 ? 'Rupture' : (q <= 5 ? 'Bas' : 'Dispo');
                                return (
                                  <div key={art.article_id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-slate-50/70">
                                    <div className="min-w-0">
                                      <p className="font-bold text-slate-900 truncate">{art.libelle}</p>
                                      <p className="font-mono text-[10.5px] text-slate-400">
                                        {art.code}
                                        {art.metrageInfo ? ` · ${art.metrageInfo.metres} m` : ''}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-2.5 shrink-0">
                                      <span className="font-mono text-sm font-black text-[#142D4E]">
                                        {q} <span className="text-[10px] font-semibold text-slate-400">{art.unite || 'U'}</span>
                                      </span>
                                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeClass}`}>
                                        {badgeTxt}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="p-4 max-h-[540px] overflow-y-auto">
                        {(!equipeActive.derniers_mouvements || equipeActive.derniers_mouvements.length === 0) ? (
                          <p className="py-8 text-center text-xs text-slate-400">Aucun mouvement récent pour cette équipe.</p>
                        ) : (
                          <div className="divide-y divide-slate-100 text-xs">
                            {equipeActive.derniers_mouvements.map((m) => (
                              <div key={m.id} className="py-2.5 flex items-center justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="font-semibold text-slate-800 truncate">{m.article_libelle}</p>
                                  <p className="text-[11px] text-slate-500">
                                    {m.client_nom ? `Client : ${m.client_nom}` : (m.motif || '').replace(/_/g, ' ')}
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <span className={`inline-block rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${
                                    m.type === 'sortie' ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                                  }`}>
                                    {m.type === 'sortie' ? `-${m.quantite}` : `+${m.quantite}`} {m.article_code}
                                  </span>
                                  <p className="text-[10px] text-slate-400 mt-0.5">{m.created_at || ''}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* ONGLET AUDIT : JOURNAL D'AUDIT                                             */}
      {/* ========================================================================= */}
      {onglet === 'journal_audit' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          {/* En-tête sobre style GLPI */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900">
              Journal des mouvements de stock
            </h2>
            <div className="flex items-center gap-2">
              <Bouton variante="neutre" onClick={exporterAuditJournalCsv}>
                Exporter CSV
              </Bouton>
              <Bouton variante="neutre" onClick={() => mouvementsHist.recharger()}>
                Actualiser
              </Bouton>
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

              <div className="flex items-center gap-1 text-xs">
                <span className="text-slate-500 font-medium">Équipe :</span>
                <select
                  value={filtreAuditEquipe}
                  onChange={(e) => setFiltreAuditEquipe(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none"
                >
                  <option value="">Toutes les équipes</option>
                  {listeEquipes.map((eq) => (
                    <option key={eq.id} value={eq.id}>{eq.nom}</option>
                  ))}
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
                      {m.created_at ? new Date(m.created_at).toLocaleDateString('fr-FR') : '-'}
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
                      {m.article?.code || m.article_code || (m.article_id ? `ART#${m.article_id}` : 'MAT')}
                    </span>
                    <span className="text-xs font-medium text-slate-800">
                      {m.article?.libelle || m.article_libelle || 'Matériel réseau standard'}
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
                      {m.de_type === 'central' ? 'Magasin Central' : m.de_type === 'equipe' ? `Équipe #${m.de_id}` : `${m.de_type} #${m.de_id}`}
                    </span>
                    <span className="text-slate-400 font-bold">&rarr;</span>
                    <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-800 font-bold capitalize border border-sky-200">
                      {m.vers_type === 'equipe' ? `Camionnette Équipe #${m.vers_id}` : m.vers_type === 'abonne' ? (m.intervention?.client_nom ? `Abonné: ${m.intervention.client_nom}` : `Abonné Chantier`) : `${m.vers_type} #${m.vers_id}`}
                    </span>
                    {m.intervention_id && (
                      <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200" title={m.intervention_id}>
                        Dossier: {m.intervention_id.slice(0, 8)}...
                      </span>
                    )}
                  </div>
                ),
              },
              {
                cle: 'quantite',
                label: 'Quantité',
                rendu: (m) => {
                  const isSortie = m.vers_type === 'abonne' || m.motif === 'consommation_chantier' || m.vers_type === 'rebut';
                  return (
                    <div className="text-right pr-4">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full font-mono font-bold text-xs ${
                        !isSortie 
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
                          : 'bg-rose-50 text-rose-800 border border-rose-200'
                      }`}>
                        {!isSortie ? `+${m.quantite}` : `-${m.quantite}`} {m.article?.unite || 'U'}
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
      {/* ONGLET DOTER / TRANSFÉRER / IMPORTER (3 SOUS-MODES UNIFIÉS)               */}
      {/* ========================================================================= */}
      {onglet === 'operations' && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {estAdmin && (
              <button
                type="button"
                onClick={() => {
                  setModeOperations('dotation_rapide');
                  if (lignesDotation.length === 0) appliquerPack('pack_standard');
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  modeOperations === 'dotation_rapide'
                    ? 'bg-[#142D4E] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Dotation par lot
              </button>
            )}
            <button
              type="button"
              onClick={() => setModeOperations('mouvement_unitaire')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                modeOperations === 'mouvement_unitaire'
                  ? 'bg-[#142D4E] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Transfert unitaire
            </button>
            <button
              type="button"
              onClick={() => setModeOperations('import_csv')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                modeOperations === 'import_csv'
                  ? 'bg-[#142D4E] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Importer livraison CSV
            </button>
          </div>
          <span className="text-[11px] font-medium text-slate-500">
            Sorties magasin central, retours et entrées fournisseurs
          </span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SOUS-MODE 1 : ATTRIBUTION ÉQUIPE PAR LOT (DOTATION)                       */}
      {/* ========================================================================= */}
      {onglet === 'operations' && modeOperations === 'dotation_rapide' && (
        <form onSubmit={soumettreDotationLot} className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900">
              Dotation d'équipements par lot
            </h2>

            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setDotationVersType('equipe')}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                    dotationVersType === 'equipe'
                      ? 'bg-[#142D4E] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Équipe terrain
                </button>
                <button
                  type="button"
                  onClick={() => setDotationVersType('ville')}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                    dotationVersType === 'ville'
                      ? 'bg-[#142D4E] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Dépôt de Ville
                </button>
              </div>

              <div className="w-72">
                {dotationVersType === 'ville' ? (
                  <Select
                    label="Ville bénéficiaire *"
                    required
                    value={dotationVilleId}
                    onChange={(e) => setDotationVilleId(e.target.value)}
                  >
                    <option value="">Choisir la ville</option>
                    {listeVilles.map((v) => (
                      <option key={v.id} value={v.id}>{v.nom}</option>
                    ))}
                  </Select>
                ) : (
                  <Select
                    label="Équipe bénéficiaire *"
                    required
                    value={dotationEquipeId}
                    onChange={(e) => setDotationEquipeId(e.target.value)}
                  >
                    <option value="">Choisir l'équipe</option>
                    {listeEquipes.map((eq) => (
                      <option key={eq.id} value={eq.id}>{eq.nom} (Chef: {eq.chef?.nom ?? 'Non assigné'})</option>
                    ))}
                  </Select>
                )}
              </div>
            </div>
          </div>

          {/* Sélection rapide de pack + ajout manuel d'article */}
          <div className="flex flex-wrap items-center gap-2 pt-2">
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

            <div className="ml-auto flex items-center gap-2">
              <select
                value={articleAAjouter}
                onChange={(e) => setArticleAAjouter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-sky-500 focus:outline-none"
              >
                <option value="">- Ajouter un article au lot -</option>
                {articles.map((a) => (
                  <option key={a.id} value={a.id}>{a.code} · {a.libelle}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={!articleAAjouter}
                onClick={() => {
                  const art = articles.find((a) => String(a.id) === String(articleAAjouter));
                  if (!art) return;
                  setLignesDotation((prev) => {
                    if (prev.some((l) => String(l.article_id) === String(art.id))) return prev;
                    return [...prev, { article_id: art.id, code: art.code, libelle: art.libelle, quantite: 10 }];
                  });
                  setArticleAAjouter('');
                }}
                className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
              >
                + Ajouter
              </button>
            </div>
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
      {/* SOUS-MODE 2 : FORMULAIRE DE TRANSFERT UNITAIRE MANUEL                     */}
      {/* ========================================================================= */}
      {onglet === 'operations' && modeOperations === 'mouvement_unitaire' && (
        <form onSubmit={mouvement}
          className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <Select label="Article *" required value={mvt.article_id}
            onChange={(e) => setMvt({ ...mvt, article_id: e.target.value })}>
            <option value="">Choisir article</option>
            {articles.map((a) => (
              <option key={a.id} value={a.id}>{a.code} · {a.libelle}</option>
            ))}
          </Select>

          <Select label="Depuis" value={mvt.de_type}
            onChange={(e) => {
              const t = e.target.value;
              setMvt({ ...mvt, de_type: t, de_id: t === 'central' || t === 'exterieur' ? '0' : '' });
            }}>
            <option value="central">Central (Base)</option>
            <option value="ville">Dépôt de Ville</option>
            <option value="equipe">Équipe</option>
            <option value="exterieur">Extérieur (Achat)</option>
          </Select>

          {mvt.de_type === 'ville' && (
            <Select label="Ville d'origine *" required value={mvt.de_id}
              onChange={(e) => setMvt({ ...mvt, de_id: e.target.value })}>
              <option value="">Choisir ville</option>
              {listeVilles.map((v) => <option key={v.id} value={v.id}>{v.nom}</option>)}
            </Select>
          )}

          {mvt.de_type === 'equipe' && (
            <Select label="Équipe d'origine *" required value={mvt.de_id}
              onChange={(e) => setMvt({ ...mvt, de_id: e.target.value })}>
              <option value="">Choisir équipe</option>
              {listeEquipes.map((eq) => <option key={eq.id} value={eq.id}>{eq.nom}</option>)}
            </Select>
          )}

          <Select label="Vers" value={mvt.vers_type}
            onChange={(e) => {
              const t = e.target.value;
              const motif = t === 'ville' ? 'dotation_ville' : t === 'central' ? 'retour_central' : 'attribution_equipe';
              setMvt({ ...mvt, vers_type: t, vers_id: '', motif });
            }}>
            <option value="equipe">Équipe</option>
            <option value="ville">Dépôt de Ville</option>
            <option value="central">Central (Retour)</option>
          </Select>

          {mvt.vers_type === 'ville' && (
            <Select label="Ville cible *" required value={mvt.vers_id}
              onChange={(e) => setMvt({ ...mvt, vers_id: e.target.value })}>
              <option value="">Choisir ville</option>
              {listeVilles.map((v) => <option key={v.id} value={v.id}>{v.nom}</option>)}
            </Select>
          )}

          {mvt.vers_type === 'equipe' && (
            <Select label="Équipe cible *" required value={mvt.vers_id}
              onChange={(e) => setMvt({ ...mvt, vers_id: e.target.value })}>
              <option value="">Choisir équipe</option>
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
      {/* SOUS-MODE 3 : IMPORTATION CSV / EXCEL DEPUIS LIVRAISON EXTÉRIEURE         */}
      {/* ========================================================================= */}
      {onglet === 'operations' && modeOperations === 'import_csv' && (
        <form onSubmit={soumettreImportCsv} className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900">
              Importation d'inventaire
            </h2>

            <Bouton
              type="button"
              variante="neutre"
              onClick={telechargerModeleCsv}
              title="Télécharger un fichier d'exemple pré-rempli avec vos articles"
            >
              Modèle CSV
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
      {onglet === 'consulter' && (() => {
        const qDep = rechercheDepot.trim().toLowerCase();
        const lignesDepot = (stocks.data || []).filter((s) => {
          if (filtreDepotEtat === 'alerte' && Number(s.quantite) > 5) return false;
          if (!qDep) return true;
          const hay = `${s.article?.code || ''} ${s.article?.libelle || ''}`.toLowerCase();
          return hay.includes(qDep);
        });
        return (
      <div className="space-y-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3 flex-1 min-w-[260px]">
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Emplacement
              </span>
              <select
                value={`${filtre.type}:${filtre.id}`}
                onChange={(e) => {
                  const [t, id] = e.target.value.split(':');
                  setFiltre({ type: t, id: id || '' });
                }}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-[#0284C7] focus:bg-white"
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

            <div className="flex-1 min-w-[180px] max-w-xs">
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Filtrer les articles
              </span>
              <input
                type="search"
                value={rechercheDepot}
                onChange={(e) => setRechercheDepot(e.target.value)}
                placeholder="Code ou libellé matériel..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 placeholder-slate-400 outline-none focus:border-[#0284C7] focus:bg-white"
              />
            </div>

            <div className="flex items-center gap-1.5">
              {[
                { id: 'tous', label: 'Tous' },
                { id: 'alerte', label: 'Faibles & Ruptures' },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setFiltreDepotEtat(st.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${
                    filtreDepotEtat === st.id
                      ? 'bg-[#142D4E] text-white border-[#142D4E]'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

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
              Bilan PDF ({lignesDepot.length})
            </Bouton>
          )}
        </div>

        {stocks.chargement && <p className="text-slate-500">Chargement…</p>}
        {stocks.data && (
          <Tableau
            lignes={lignesDepot}
            vide="Aucune ligne de stock correspondante sur cet emplacement."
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
                        setOnglet('operations');
                        setModeOperations('mouvement_unitaire');
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                      title="Transférer ou réapprovisionner cet article spécifique"
                    >
                      Transférer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (s.proprietaire_type === 'equipe' && !dotationEquipeId) {
                          setDotationEquipeId(String(s.proprietaire_id));
                        }
                        setLignesDotation((prev) => {
                          if (prev.some((l) => String(l.article_id) === String(s.article_id))) {
                            return prev;
                          }
                          return [
                            ...prev,
                            {
                              article_id: s.article_id,
                              code: s.article?.code || '',
                              libelle: s.article?.libelle || '',
                              quantite: 10,
                            },
                          ];
                        });
                        setSucces(`Article ${s.article?.code || ''} ajouté au lot de dotation.`);
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                        lignesDotation.some((l) => String(l.article_id) === String(s.article_id))
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                          : 'bg-sky-50 border-sky-200 text-sky-700 hover:bg-sky-100'
                      }`}
                      title="Ajouter cet article au lot de dotation"
                    >
                      {lignesDotation.some((l) => String(l.article_id) === String(s.article_id)) ? '✓ Dans le lot' : '+ Dotation'}
                    </button>
                  </div>
                ),
              },
            ]}
          />
        )}

        {/* Historique récent de l'emplacement */}
        {mouvementsHist.data && mouvementsHist.data.length > 0 && (
          <div className="space-y-3 pt-6 border-t border-slate-200">
            <h3 className="text-base font-bold text-slate-900">
              Derniers mouvements de stock tracés
            </h3>
            <Tableau
              lignes={mouvementsHist.data}
              vide="Aucun mouvement tracé."
              colonnes={[
                { cle: 'date', label: 'Date', rendu: (m) => (
                  <span className="font-mono text-xs text-slate-600">
                    {m.created_at ? new Date(m.created_at).toLocaleString() : '-'}
                  </span>
                )},
                { cle: 'article', label: 'Article', rendu: (m) => (
                  <span className="font-medium text-slate-900">{m.article?.code} - {m.article?.libelle}</span>
                )},
                { cle: 'trajet', label: 'De → Vers', rendu: (m) => (
                  <span className="text-xs text-slate-700">
                    <span className="font-medium">{nomTrajet(m.de_type, m.de_id)}</span> &rarr; <span className="font-semibold text-sky-700">{nomTrajet(m.vers_type, m.vers_id)}</span>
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
      </div>
        );
      })()}
      {/* Modal Ajustement Direct Stock Central & Dépôts */}
      {ajustementModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-900 mb-1">
              Ajuster la quantité en stock
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Article : <span className="font-bold text-slate-800">{ajustementModal.code}</span> · {ajustementModal.libelle}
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

      {/* Modal Préparation & Émission de Bordereau de Dotation (Gestionnaire / Admin) */}
      {emissionModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3 mb-4">
              <div>
                <h3 className="text-lg font-extrabold text-[#142D4E]">
                  Émettre le Bordereau Officiel · {emissionModal.reference}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Équipe : <strong>{emissionModal.equipeNom}</strong> • Demandeur : <strong>{emissionModal.demandeurNom}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEmissionModal(null)}
                className="text-slate-400 hover:text-slate-700 font-bold text-sm"
              >
                ✕
              </button>
            </div>

            {emissionModal.note_demande && (
              <div className="mb-4 rounded-lg bg-sky-50 border border-sky-200 px-3 py-2 text-xs text-sky-900">
                <strong>Message du Chef d'équipe :</strong> {emissionModal.note_demande}
              </div>
            )}

            <form onSubmit={soumettreEmissionBordereau} className="space-y-4">
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700 uppercase text-[10px]">
                    <tr>
                      <th className="px-3 py-2 text-left">Article</th>
                      <th className="px-3 py-2 text-right">Dispo Central</th>
                      <th className="px-3 py-2 text-right">Restant Équipe</th>
                      <th className="px-3 py-2 text-right">Demandé</th>
                      <th className="px-3 py-2 text-right">Accordé</th>
                      <th className="px-3 py-2 text-right">Écart</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {emissionModal.lignes.map((l, idx) => {
                      const ecartLive = (Number(l.quantite_accordee) || 0) - (Number(l.quantite_demandee) || 0);
                      const cpcInfo = metrageCpcInfo(l.code, l.quantite_accordee);
                      return (
                        <tr key={l.article_id}>
                          <td className="px-3 py-2.5">
                            <span className="font-bold text-slate-900 block">{l.code}</span>
                            <span className="text-[11px] text-slate-500 block">{l.libelle}</span>
                            {cpcInfo && (
                              <span className="text-[10px] font-bold text-indigo-700">Soit {cpcInfo}</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-600">
                            {l.dispo_central} {l.unite}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-amber-800 bg-amber-50/40">
                            {l.quantite_restante_equipe} {l.unite}
                            {l.ecart_inventaire !== 0 && (
                              <span className="block text-[10px] text-rose-600">
                                Écart inv: {l.ecart_inventaire > 0 ? `+${l.ecart_inventaire}` : l.ecart_inventaire}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-800">
                            {l.quantite_demandee} {l.unite}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <input
                              type="number"
                              min="0"
                              max="10000"
                              required
                              value={l.quantite_accordee}
                              onChange={(e) => {
                                const copie = [...emissionModal.lignes];
                                copie[idx] = { ...copie[idx], quantite_accordee: e.target.value };
                                setEmissionModal({ ...emissionModal, lignes: copie });
                              }}
                              className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-right font-mono font-extrabold text-slate-900 focus:border-sky-600 focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-extrabold">
                            <span className={`px-2 py-0.5 rounded ${
                              ecartLive === 0
                                ? 'bg-emerald-50 text-emerald-700'
                                : ecartLive < 0
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-sky-50 text-sky-800'
                            }`}>
                              {ecartLive > 0 ? `+${ecartLive}` : ecartLive}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Observation du Gestionnaire (figurera sur le bordereau)
                </label>
                <input
                  type="text"
                  value={emissionModal.note_gestionnaire}
                  onChange={(e) => setEmissionModal({ ...emissionModal, note_gestionnaire: e.target.value })}
                  placeholder="Ex: Lot complet vérifié au magasin central, prêt pour enlèvement..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
                />
              </div>

              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-[11px] text-amber-900">
                <strong>Sécurité Double Verrou :</strong> En validant ce bordereau, le matériel est placé en réserve de transit et une notification est envoyée sur le téléphone du Chef d'équipe. Le stock ne sera crédité sur l'équipe qu'au moment précis où le Chef signera sur l'APK.
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEmissionModal(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  Annuler
                </button>
                <Bouton type="submit" disabled={emissionEnCours}>
                  {emissionEnCours ? 'Émission du bordereau…' : 'Émettre le Bordereau & Notifier le Chef'}
                </Bouton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Aperçu Officiel du Bordereau + Signature Tactile du Chef */}
      {apercuBordereau && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-sky-700">Bordereau Officiel Contradictoire</p>
                <h3 className="text-xl font-black text-[#142D4E] font-mono">{apercuBordereau.reference}</h3>
              </div>
              <div className="flex items-center gap-2">
                <Bouton onClick={() => imprimerBordereauDotation(apercuBordereau)}>
                  Imprimer / PDF
                </Bouton>
                <button
                  type="button"
                  onClick={() => setApercuBordereau(null)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  Fermer
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1">
                <div><strong>Équipe :</strong> {apercuBordereau.equipe?.nom || '-'}</div>
                <div><strong>Chef demandeur :</strong> {apercuBordereau.demandeur?.nom || '-'}</div>
                <div><strong>Demandé le :</strong> {apercuBordereau.created_at ? new Date(apercuBordereau.created_at).toLocaleString('fr-FR') : '-'}</div>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1">
                <div><strong>Gestionnaire :</strong> {apercuBordereau.gestionnaire?.nom || 'En attente'}</div>
                <div><strong>Émis le :</strong> {apercuBordereau.bordereau_emis_le ? new Date(apercuBordereau.bordereau_emis_le).toLocaleString('fr-FR') : '-'}</div>
                <div><strong>Statut :</strong> <span className="font-bold uppercase">{apercuBordereau.statut}</span></div>
              </div>
            </div>

            {apercuBordereau.statut === 'contestee' && apercuBordereau.motif_contestation && (
              <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
                <strong>🚨 Écart signalé par le Chef :</strong> {apercuBordereau.motif_contestation}
              </div>
            )}

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-xs">
                <thead className="bg-[#142D4E] text-white uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-2 text-left">Article</th>
                    <th className="px-3 py-2 text-right">Restant Équipe</th>
                    <th className="px-3 py-2 text-right">Demandé</th>
                    <th className="px-3 py-2 text-right">Accordé</th>
                    <th className="px-3 py-2 text-right">Écart</th>
                    <th className="px-3 py-2 text-right">Reçu & Signé</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(apercuBordereau.lignes || []).map((l) => {
                    const code = l.article?.code || '';
                    const unite = uniteNormalisee(code, l.article?.unite);
                    const restant = l.quantite_restante_equipe ?? l.stock_systeme_equipe ?? 0;
                    const ecartDot = l.quantite_accordee != null
                      ? Number(l.quantite_accordee) - Number(l.quantite_demandee || 0)
                      : null;
                    const cpcInfo = metrageCpcInfo(code, l.quantite_accordee ?? l.quantite_demandee);

                    return (
                      <tr key={l.id}>
                        <td className="px-3 py-2">
                          <span className="font-bold text-slate-900 block">{code} · {l.article?.libelle}</span>
                          {cpcInfo && <span className="text-[10px] font-bold text-indigo-700">Câble : {cpcInfo}</span>}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-amber-800">{restant} {unite}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold">{l.quantite_demandee} {unite}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-sky-700">
                          {l.quantite_accordee != null ? `${l.quantite_accordee} ${unite}` : '-'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-extrabold">
                          {ecartDot != null ? (
                            <span className={ecartDot === 0 ? 'text-emerald-700' : 'text-amber-700'}>
                              {ecartDot > 0 ? `+${ecartDot}` : ecartDot}
                            </span>
                          ) : '0'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-extrabold text-emerald-700">
                          {apercuBordereau.statut === 'signee_validee' ? `${l.quantite_recue_declaree ?? l.quantite_accordee} ${unite}` : '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200 p-3 bg-slate-50/60">
                <p className="font-extrabold uppercase text-[10px] text-slate-500 mb-1">1. Visa Magasinier</p>
                <p className="font-bold text-slate-900">{apercuBordereau.gestionnaire?.nom || 'Non émis'}</p>
                {apercuBordereau.bordereau_emis_le && (
                  <p className="text-[11px] text-emerald-700 font-semibold mt-1">✓ Lot préparé et validé</p>
                )}
              </div>
              <div className="rounded-xl border border-slate-200 p-3 bg-slate-50/60">
                <p className="font-extrabold uppercase text-[10px] text-slate-500 mb-1">2. Signature Tactile Chef d'Équipe</p>
                {apercuBordereau.signature_chef ? (
                  <div>
                    <img
                      src={String(apercuBordereau.signature_chef).startsWith('data:image') ? apercuBordereau.signature_chef : `data:image/png;base64,${apercuBordereau.signature_chef}`}
                      alt="Signature Chef"
                      className="max-h-20 mx-auto object-contain bg-white rounded border border-slate-200 p-1"
                    />
                    <p className="text-[10px] text-emerald-700 font-bold text-center mt-1">
                      Signé par {apercuBordereau.signataire?.nom || apercuBordereau.demandeur?.nom} le {apercuBordereau.signe_le ? new Date(apercuBordereau.signe_le).toLocaleString('fr-FR') : ''}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs italic text-slate-400 py-4 text-center">En attente de signature sur l'APK</p>
                )}
              </div>
            </div>

            {apercuBordereau.hash_integrite && (
              <div className="rounded-lg bg-slate-100 px-3 py-2 font-mono text-[10px] text-slate-600 break-all">
                <strong>SHA-256 :</strong> {apercuBordereau.hash_integrite}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
