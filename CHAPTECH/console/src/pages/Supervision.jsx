import { useEffect, useState, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, EtapeTerrainBadge, Bouton, StatCard, useCharge } from '../components/ui.jsx';
import FicheDossierModal from '../components/FicheDossierModal.jsx';

function getNomClient(d) {
  if (!d) return 'Client sans nom';
  let val = d.client_nom ?? d.nom_client;
  if (!val) return 'Client sans nom';
  if (typeof val === 'object') {
    val = val.nom || val.nom_client || val.client_nom || val.valeur || val.name || '';
  }
  val = String(val).trim();
  return (val && val !== '[object Object]') ? val : 'Client sans nom';
}

export default function Supervision() {
  const navigate = useNavigate();
  const { compte } = useAuth();
  const peutGerer = ['admin', 'super_admin', 'coordonnateur', 'superviseur'].includes(compte?.role);
  const [derniereMaj, setDerniereMaj] = useState(new Date());
  const [equipeApercu, setEquipeApercu] = useState(null);
  const [dossierConsultation, setDossierConsultation] = useState(null);
  const [modalPdfData, setModalPdfData] = useState(null);
  const [modalReassigner, setModalReassigner] = useState(null);

  async function accorderDerogationGps(d) {
    const motif = prompt(`Motif de la dérogation GPS pour ${d.client_nom || 'ce dossier'} ?`, 'GPS client erroné / Technicien confirmé sur place');
    if (motif === null) return;
    try {
      await api.post(`/interventions/${d.id}/geofence-derogation`, { motif });
      alert('Dérogation GPS accordée pour ce dossier.');
      chargerDonnees();
    } catch (err) {
      alert(err?.message || 'Erreur lors de la dérogation GPS.');
    }
  }
  const [nouvelleEquipeId, setNouvelleEquipeId] = useState('');

  // Données temps réel
  const equipes = useCharge(() => api.get('/equipes'));
  const villes = useCharge(() => api.get('/villes'));
  const dossiers = useCharge(() => api.get('/dossiers/du-jour'));
  const epiJour = useCharge(() => api.get('/epi/jour'));
  const alertesStock = useCharge(() => api.get('/stock/alertes'));
  const stock = useCharge(() => api.get('/stock'));
  const poteaux = useCharge(() => api.get('/poteaux'));

  const listeEquipes = Array.isArray(equipes.data) ? equipes.data : (equipes.data?.data ?? []);
  const listeVilles = Array.isArray(villes.data) ? villes.data : (villes.data?.data ?? []);
  const listeDossiers = Array.isArray(dossiers.data?.dossiers)
    ? dossiers.data.dossiers
    : (Array.isArray(dossiers.data) ? dossiers.data : []);
  const listeEpi = Array.isArray(epiJour.data) ? epiJour.data : (epiJour.data?.data ?? []);

  const totauxPoteaux = useMemo(() => {
    const lignes = poteaux.data?.lignes ?? [];
    return {
      implantes: poteaux.data?.totaux?.implantes ?? lignes.reduce((s, l) => s + (l.implantes || 0), 0),
      armes: poteaux.data?.totaux?.armes ?? lignes.reduce((s, l) => s + (l.armes || 0), 0),
      traverses: poteaux.data?.totaux?.traverses ?? lignes.reduce((s, l) => s + (l.traverses || 0), 0),
      totalFiches: lignes.length,
    };
  }, [poteaux.data]);

  // Rafraîchissement automatique toutes les 30 secondes
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      equipes.recharger();
      dossiers.recharger();
      epiJour.recharger();
      alertesStock.recharger();
      stock.recharger();
      poteaux.recharger();
      setDerniereMaj(new Date());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  function forcerRafraichissement() {
    equipes.recharger();
    dossiers.recharger();
    epiJour.recharger();
    alertesStock.recharger();
    stock.recharger();
    poteaux.recharger();
    setDerniereMaj(new Date());
  }

  async function supprimerDossierDirect(d) {
    const nom = getNomClient(d);
    if (!confirm(`Supprimer définitivement le dossier de "${nom}" ?\nCette action supprimera également le dossier dans FibreTrack.`)) return;
    try {
      await api.delete(`/dossiers/${d.id}`);
      forcerRafraichissement();
      if (equipeApercu) {
        setEquipeApercu((prev) => prev ? {
          ...prev,
          dossierActif: prev.dossierActif?.id === d.id ? null : prev.dossierActif
        } : null);
      }
    } catch (err) {
      alert(err.corps?.message ?? err.message ?? 'Impossible de supprimer ce dossier.');
    }
  }

  async function retirerAffectationDirect(d) {
    const nom = getNomClient(d);
    if (!confirm(`Retirer le dossier de "${nom}" de cette équipe ? Il repassera dans la liste "À dispatcher".`)) return;
    try {
      await api.post(`/dispatching/${d.id}/retirer`);
      forcerRafraichissement();
      if (equipeApercu) {
        setEquipeApercu((prev) => prev ? {
          ...prev,
          dossierActif: prev.dossierActif?.id === d.id ? null : prev.dossierActif
        } : null);
      }
    } catch (err) {
      alert(err.corps?.message ?? err.message ?? 'Impossible de retirer ce dossier.');
    }
  }

  async function executerReassignation() {
    if (!modalReassigner || !nouvelleEquipeId) return;
    try {
      await api.post(`/dispatching/${modalReassigner.id}/reassigner`, {
        equipe_id: Number(nouvelleEquipeId),
        reprogrammer_aujourdhui: true,
      });
      setModalReassigner(null);
      setNouvelleEquipeId('');
      forcerRafraichissement();
      if (equipeApercu) {
        setEquipeApercu((prev) => prev ? {
          ...prev,
          dossierActif: prev.dossierActif?.id === modalReassigner.id ? null : prev.dossierActif
        } : null);
      }
    } catch (err) {
      alert(err.corps?.message ?? err.message ?? 'Erreur lors de la réaffectation.');
    }
  }

  // Filtres d'export pour Superviseur / Coordonnateur
  const [exportEquipeId, setExportEquipeId] = useState('all');
  const [exportPeriode, setExportPeriode] = useState('cumulatif');
  const [exportExcelEnCours, setExportExcelEnCours] = useState(false);
  const [exportPdfEnCours, setExportPdfEnCours] = useState(false);

  // Briefing Exécutif 18h30 & Détecteur de blocages Chap IA
  const [briefingIa, setBriefingIa] = useState(null);
  const [briefingChargement, setBriefingChargement] = useState(false);
  const [copieBriefingOk, setCopieBriefingOk] = useState(false);

  async function genererBriefingDirectionIa() {
    setBriefingChargement(true);
    try {
      const res = await api.get('/ai-admin/supervision-briefing');
      setBriefingIa(res);
    } catch (err) {
      alert(err?.message || 'Impossible de générer le briefing Chap IA.');
    } finally {
      setBriefingChargement(false);
    }
  }

  async function relancerEquipeBlocageIa(blocage) {
    try {
      await api.post('/ai-admin/executer-action', {
        code: 'relancer_blocage_chat',
        payload: {
          message: `Point supervision : merci de confirmer l'avancement sur #DOS-${blocage.id} [${blocage.client}] (${blocage.minutes} min sur place).`,
        },
      });
      alert(`Relance envoyée à ${blocage.equipe} dans ChatTech.`);
    } catch (err) {
      alert(err?.message || 'Relance impossible.');
    }
  }

  function construireHtmlRapport(info) {
    const { nomEquipe, periodeLabel, totalInterventions, totalMetrage, totalImplantes = 0, totalArmes = 0, cloturees, list } = info;
    return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <title>Rapport d'Activité · ${nomEquipe}</title>
  <style>
    @page { size: A4 landscape; margin: 8mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #0f172a; margin: 0; padding: 12px; font-size: 10px; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0284c7; padding-bottom: 8px; margin-bottom: 10px; }
    .title { font-size: 16px; font-weight: 800; color: #0f172a; }
    .subtitle { font-size: 10.5px; color: #64748b; margin-top: 2px; }
    .badge { display: inline-block; padding: 4px 10px; background: #e0f2fe; color: #0369a1; border-radius: 6px; font-weight: 700; font-size: 10.5px; }
    .kpi-row { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin-bottom: 10px; }
    .kpi-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 6px 10px; text-align: center; }
    .kpi-title { font-size: 9.5px; font-weight: 700; color: #64748b; text-transform: uppercase; }
    .kpi-val { font-size: 15px; font-weight: 800; color: #0284c7; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 9.5px; }
    th { background: #f1f5f9; color: #334155; font-weight: 700; text-align: left; padding: 6px 7px; border: 1px solid #cbd5e1; }
    td { padding: 5px 7px; border: 1px solid #e2e8f0; color: #1e293b; }
    tr:nth-child(even) td { background: #f8fafc; }
    .status-ok { color: #166534; font-weight: bold; background: #dcfce7; padding: 2px 6px; border-radius: 4px; display: inline-block; }
    .badge-oui-imp { background: #fef3c7; color: #92400e; font-weight: 700; padding: 2px 6px; border-radius: 4px; font-size: 9px; border: 1px solid #fcd34d; display: inline-block; }
    .badge-oui-arm { background: #e0f2fe; color: #0369a1; font-weight: 700; padding: 2px 6px; border-radius: 4px; font-size: 9px; border: 1px solid #bae6fd; display: inline-block; }
    .signatures { margin-top: 20px; display: flex; justify-content: space-between; page-break-inside: avoid; }
    .sign-box { width: 45%; border-top: 1px dashed #94a3b8; padding-top: 6px; font-size: 10.5px; color: #475569; }
    .no-print { margin-bottom: 12px; }
    @media print {
      .no-print { display: none; }
      body { padding: 0; }
    }
  </style>
</head>
<body>
  <div class="no-print" style="background:#e0f2fe; border:1px solid #7dd3fc; border-radius:8px; padding:10px 15px; display:flex; justify-content:space-between; align-items:center;">
    <span style="font-weight:700; color:#0369a1;">Aperçu officiel certifié · Prêt pour impression ou export PDF</span>
    <button onclick="window.print()" style="background:#0284c7; color:#fff; border:none; padding:8px 18px; border-radius:6px; font-weight:700; cursor:pointer; font-size:12px;">Imprimer / Enregistrer en PDF</button>
  </div>

  <div class="header">
    <div>
      <div class="title">RAPPORT OFFICIEL D'ACTIVITÉ & RÉCOLLEMENT TERRAIN</div>
      <div class="subtitle">CHAPTECH Operations · Suivi certifié des raccordements & travaux optiques</div>
    </div>
    <div style="text-align: right;">
      <span class="badge">${nomEquipe}</span>
      <div class="subtitle" style="margin-top:4px;">${periodeLabel} | Édité le ${new Date().toLocaleDateString('fr-FR')}</div>
    </div>
  </div>

  <div class="kpi-row">
    <div class="kpi-card">
      <div class="kpi-title">Total Interventions</div>
      <div class="kpi-val">${totalInterventions}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-title">Dossiers Clôturés</div>
      <div class="kpi-val">${cloturees}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-title">Métrage Câble Déployé</div>
      <div class="kpi-val">${totalMetrage.toLocaleString('fr-FR')} m</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-title">Poteaux Implantés</div>
      <div class="kpi-val" style="color: #b45309;">${totalImplantes}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-title">Poteaux Armés</div>
      <div class="kpi-val" style="color: #0369a1;">${totalArmes}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-title">Taux de Réussite</div>
      <div class="kpi-val">${totalInterventions > 0 ? Math.round((cloturees / totalInterventions) * 100) : 100}%</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width: 22px;">#</th>
        <th style="width: 60px;">ID Dossier</th>
        <th style="width: 70px;">Date</th>
        <th>Client</th>
        <th style="width: 75px;">N° Ligne</th>
        <th style="width: 75px;">N° Téléphone</th>
        <th style="width: 65px;">Ville</th>
        <th style="width: 80px;">FAT / Port</th>
        <th style="width: 75px;">Puissances</th>
        <th style="width: 90px;">SN ONT / MAC</th>
        <th style="width: 55px; text-align: right;">Câble</th>
        <th style="width: 65px; text-align: center;">Poteau Implanté</th>
        <th style="width: 65px; text-align: center;">Poteau Armé</th>
        <th style="width: 60px; text-align: center;">Statut</th>
      </tr>
    </thead>
    <tbody>
      ${list.map((it, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td style="font-family:monospace; font-weight:700;">#${String(it.dossier_id || '').slice(0, 8)}</td>
          <td>${it.date ? it.date.slice(0, 10) : '-'}</td>
          <td style="font-weight:600;">${it.client_nom || '-'}</td>
          <td style="font-family:monospace; font-weight:600; color:#0369a1;">${it.numero_ligne || it.client_tel || '-'}</td>
          <td style="font-family:monospace;">${it.mobile || it.client_tel || '-'}</td>
          <td>${it.ville || '-'}</td>
          <td>${it.fat_ref || '-'}${it.port ? ' / P' + it.port : ''}</td>
          <td style="font-size:8.5px; line-height:1.2;">FAT: ${it.puissance_fat_dbm || '-'}<br>PTO: ${it.puissance_pto_dbm || '-'}</td>
          <td style="font-family:monospace; font-size:8.5px;">${it.sn_ont || it.mac || '-'}</td>
          <td style="text-align: right; font-weight:700;">${it.lineaire_m || 0} m</td>
          <td style="text-align: center;">
            ${(Number(it.nb_poteaux_implantes) > 0)
              ? `<span class="badge-oui-imp">Oui (${it.nb_poteaux_implantes})</span>`
              : `<span style="color:#94a3b8; font-size:9px;">Non</span>`
            }
          </td>
          <td style="text-align: center;">
            ${(Number(it.nb_poteaux_armes) > 0)
              ? `<span class="badge-oui-arm">Oui (${it.nb_poteaux_armes})</span>`
              : `<span style="color:#94a3b8; font-size:9px;">Non</span>`
            }
          </td>
          <td style="text-align: center;"><span class="status-ok">${it.statut || 'Clôturé'}</span></td>
        </tr>
      `).join('')}
    </tbody>
  </table>

  <div class="signatures">
    <div class="sign-box">
      <strong>Visa & Certification Superviseur Terrain :</strong><br><br><br>
      Signature & Cachet : _______________________
    </div>
    <div class="sign-box" style="text-align: right;">
      <strong>Direction Technique & Contrôle d'Exploitation :</strong><br><br><br>
      Date & Approbation : _______________________
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;
  }

  async function telechargerPointExcel() {
    setExportExcelEnCours(true);
    try {
      const params = new URLSearchParams();
      // Uniquement les dossiers terminés / clôturés pour le point d'activité
      params.set('statut', 'termine');
      if (exportEquipeId && exportEquipeId !== 'all') params.set('equipe_id', exportEquipeId);
      if (exportPeriode && exportPeriode !== 'cumulatif') params.set('mois', exportPeriode);

      const nomEquipe = exportEquipeId !== 'all'
        ? (listeEquipes.find(e => String(e.id) === String(exportEquipeId))?.nom?.replace(/\s+/g, '_') || exportEquipeId)
        : 'Global';

      await api.telecharger(`/interventions/export-celtiis?${params.toString()}`, `Point_Activite_${nomEquipe}_${exportPeriode}.csv`);
    } catch (err) {
      alert(err.message || "Erreur lors du téléchargement de l'export Excel.");
    } finally {
      setExportExcelEnCours(false);
    }
  }

  async function telechargerRapportPdf() {
    setExportPdfEnCours(true);
    try {
      const params = new URLSearchParams();
      params.set('format', 'json');
      // Uniquement les dossiers terminés / clôturés pour le point d'activité
      params.set('statut', 'termine');
      if (exportEquipeId && exportEquipeId !== 'all') params.set('equipe_id', exportEquipeId);
      if (exportPeriode && exportPeriode !== 'cumulatif') params.set('mois', exportPeriode);

      const data = await api.get(`/interventions/export-celtiis?${params.toString()}`);
      // Filtrage strict : seuls les dossiers effectivement terminés/clôturés
      const rawList = data?.donnees ?? [];
      const list = rawList.filter(i => {
        const st = (i.statut || '').toLowerCase();
        return st.includes('termine') || st.includes('cloture') || st.includes('valide');
      });

      const nomEquipe = exportEquipeId !== 'all'
        ? (listeEquipes.find(e => String(e.id) === String(exportEquipeId))?.nom || `Équipe #${exportEquipeId}`)
        : 'Toutes les équipes (Consolidé)';
      const periodeLabel = exportPeriode === 'cumulatif' ? 'Point Cumulé' : `Période ${exportPeriode}`;

      const totalInterventions = list.length;
      const totalMetrage = list.reduce((acc, i) => acc + (Number(i.lineaire_m) || 0), 0);
      const totalImplantes = list.reduce((acc, i) => acc + (Number(i.nb_poteaux_implantes) || 0), 0);
      const totalArmes = list.reduce((acc, i) => acc + (Number(i.nb_poteaux_armes) || 0), 0);
      const cloturees = list.filter(i => (i.statut || '').toLowerCase().includes('termine') || (i.statut || '').toLowerCase().includes('cloture') || (i.statut || '').toLowerCase().includes('valide')).length;

      const reportInfo = {
        nomEquipe,
        periodeLabel,
        totalInterventions,
        totalMetrage,
        totalImplantes,
        totalArmes,
        cloturees,
        list,
      };

      // Tenter d'ouvrir dans un nouvel onglet imprimable
      let popupOuvert = false;
      try {
        const printWindow = window.open('', '_blank');
        if (printWindow && !printWindow.closed) {
          const htmlContent = construireHtmlRapport(reportInfo);
          printWindow.document.open();
          printWindow.document.write(htmlContent);
          printWindow.document.close();
          popupOuvert = true;
        }
      } catch (e) {
        popupOuvert = false;
      }

      // Si le navigateur bloque la fenêtre pop-up, afficher le modal d'aperçu direct dans la page
      if (!popupOuvert) {
        setModalPdfData(reportInfo);
      }
    } catch (err) {
      alert(err.message || "Impossible de charger les données du rapport PDF.");
    } finally {
      setExportPdfEnCours(false);
    }
  }
  const listeAlertes = Array.isArray(alertesStock.data) ? alertesStock.data : (alertesStock.data?.data ?? []);

  // Métriques du jour
  const totalDossiers = listeDossiers.length;
  const dossiersTermines = listeDossiers.filter((d) => d.statut === 'termine').length;
  const dossiersEnCours = listeDossiers.filter((d) => d.statut === 'en_cours').length;
  const dossiersNonTraites = listeDossiers.filter((d) => d.statut_distribution === 'non_traite').length;
  const dossiersADispatcher = listeDossiers.filter((d) => d.statut_distribution === 'a_dispatcher').length;

  const tauxCompletion = totalDossiers > 0 ? Math.round((dossiersTermines / totalDossiers) * 100) : 0;

  // Calcul du statut par équipe
  const equipesOps = listeEquipes.map((eq) => {
    const epi = listeEpi.find((e) => e.equipe_id === eq.id);
    const dossiersEquipe = listeDossiers.filter((d) => d.equipe_id === eq.id);
    const termines = dossiersEquipe.filter((d) => d.statut === 'termine').length;
    const enCours = dossiersEquipe.find((d) => d.statut === 'en_cours');

    const lignesEq = (poteaux.data?.lignes ?? []).filter((l) => l.equipe_id === eq.id);
    const poteauxImp = lignesEq.reduce((s, l) => s + (l.implantes || 0), 0);
    const poteauxArm = lignesEq.reduce((s, l) => s + (l.armes || 0), 0);
    const poteauxTrav = lignesEq.reduce((s, l) => s + (l.traverses || 0), 0);

    return {
      ...eq,
      epiStatut: epi ? epi.statut : 'non_envoye',
      epiPhotoUrl: epi?.photo_url,
      totalDossiers: dossiersEquipe.length,
      dossiersTermines: termines,
      dossierActif: enCours,
      poteauxCount: {
        implantes: poteauxImp,
        armes: poteauxArm,
        traverses: poteauxTrav,
        total: poteauxImp + poteauxArm + poteauxTrav,
      },
    };
  });

  return (
    <div className="space-y-6">
      {/* En-tête sobre */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Supervision</h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-slate-400 font-mono">
            Actualisé à {derniereMaj.toLocaleTimeString()}
          </span>
          <Bouton
            variante="primaire"
            disabled={briefingChargement}
            onClick={genererBriefingDirectionIa}
          >
            {briefingChargement ? 'Génération IA...' : 'Briefing 18h30 & Blocages IA'}
          </Bouton>
          <Bouton variante="neutre" onClick={forcerRafraichissement}>
            Actualiser
          </Bouton>
        </div>
      </div>

      {briefingIa && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-4 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Briefing Exécutif Direction Chap IA ({briefingIa.date} à {briefingIa.heure})
              </h3>
              <p className="text-xs text-slate-600">{briefingIa.synthese_direction}</p>
            </div>
            <div className="flex items-center gap-2">
              <Bouton
                onClick={() => {
                  navigator.clipboard?.writeText(briefingIa.message_whatsapp_pret || '');
                  setCopieBriefingOk(true);
                  setTimeout(() => setCopieBriefingOk(false), 2500);
                }}
              >
                {copieBriefingOk ? 'Copié pour WhatsApp !' : 'Copier Briefing WhatsApp'}
              </Bouton>
              <button
                type="button"
                onClick={() => setBriefingIa(null)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600"
              >
                Fermer
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5">
              <p className="font-extrabold uppercase tracking-wider text-slate-700">3 Recommandations pour demain</p>
              <ol className="list-decimal pl-4 space-y-1 text-slate-700">
                {(briefingIa.recommandations || []).map((r, ri) => (
                  <li key={ri}>{r}</li>
                ))}
              </ol>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <p className="font-extrabold uppercase tracking-wider text-slate-700">
                Détecteur de blocages terrain ({briefingIa.blocages_terrain?.length || 0})
              </p>
              {(!briefingIa.blocages_terrain || briefingIa.blocages_terrain.length === 0) ? (
                <p className="text-emerald-700 font-medium">Aucune équipe bloquée sur place depuis plus de 90 minutes.</p>
              ) : (
                <ul className="space-y-1.5">
                  {briefingIa.blocages_terrain.map((bl, bi) => (
                    <li key={bi} className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5">
                      <div>
                        <span className="font-bold text-amber-950">{bl.equipe}</span>{' '}
                        <span className="text-amber-900">sur {bl.client} ({bl.minutes} min)</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => relancerEquipeBlocageIa(bl)}
                        className="shrink-0 rounded bg-[#0284C7] px-2 py-1 text-[11px] font-bold text-white hover:bg-sky-700"
                      >
                        Relancer ChatTech
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Barre d'Export Rapports & Données */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Rapports d'activité
          </span>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={exportEquipeId}
              onChange={(e) => setExportEquipeId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs outline-none focus:border-sky-500"
            >
              <option value="all">Toutes les équipes</option>
              {listeEquipes.map((eq) => (
                <option key={eq.id} value={eq.id}>Équipe : {eq.nom}</option>
              ))}
            </select>

            <select
              value={exportPeriode}
              onChange={(e) => setExportPeriode(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs outline-none focus:border-sky-500"
            >
              <option value="cumulatif">Point Cumulé (114 clôturés)</option>
              <option value="2026-11">Novembre 2026</option>
              <option value="2026-10">Octobre 2026</option>
              <option value="2026-09">Septembre 2026</option>
            </select>

            <Bouton
              variante="neutre"
              onClick={telechargerRapportPdf}
              disabled={exportPdfEnCours}
            >
              {exportPdfEnCours ? 'Génération…' : 'Exporter PDF'}
            </Bouton>

            <Bouton
              variante="neutre"
              onClick={telechargerPointExcel}
              disabled={exportExcelEnCours}
            >
              {exportExcelEnCours ? 'Génération…' : 'Exporter Excel'}
            </Bouton>
          </div>
        </div>
      </div>

      {/* Cartes KPI épurées (StatCard) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <StatCard
          titre="Équipes"
          valeur={listeEquipes.length}
          statut="neutre"
        />
        <StatCard
          titre="Dossiers total"
          valeur={totalDossiers}
          statut="neutre"
          badge={dossiersADispatcher > 0 ? `${dossiersADispatcher} à dispatcher` : undefined}
        />
        <StatCard
          titre="En cours"
          valeur={dossiersEnCours}
          statut={dossiersEnCours > 0 ? "info" : "neutre"}
        />
        <StatCard
          titre="Terminés"
          valeur={dossiersTermines}
          statut="succes"
          badge={`${tauxCompletion}%`}
        />
        <StatCard
          titre="Non traités"
          valeur={dossiersNonTraites}
          statut={dossiersNonTraites > 0 ? "danger" : "succes"}
          badge={dossiersNonTraites > 0 ? "À relancer" : "0"}
        />
        <StatCard
          titre="Alertes stock"
          valeur={listeAlertes.length}
          statut={listeAlertes.length > 0 ? "alerte" : "succes"}
          badge={listeAlertes.length > 0 ? "≤ 5 unités" : "Optimal"}
        />
      </div>

      {/* Notification dossier non traité */}
      {dossiersNonTraites > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-rose-900">
              {dossiersNonTraites} dossier{dossiersNonTraites > 1 ? 's' : ''} non traité{dossiersNonTraites > 1 ? 's' : ''}
            </span>
            <div className="flex items-center gap-2">
              <Link to="/dossiers" className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500">
                Voir dossiers
              </Link>
              <Link to="/messagerie" className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-50">
                ChatTech
              </Link>
            </div>
          </div>
          <ul className="mt-2.5 divide-y divide-rose-200/60 text-xs text-rose-900">
            {listeDossiers.filter((d) => d.statut_distribution === 'non_traite' || d.statut === 'non_traite').slice(0, 5).map((d) => (
              <li key={d.id} className="py-1.5 flex items-center justify-between">
                <span>
                  <strong className="font-semibold text-slate-900">{d.equipe?.nom || d.chef_nom || 'Équipe'}</strong> · {getNomClient(d)}
                </span>
                <span className="font-medium text-rose-800 bg-white/80 px-2 py-0.5 rounded border border-rose-200 text-[11px]">
                  {d.motif_non_traite || 'Cause non précisée'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Widget Conformité & Suivi Poteaux */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Conformité & Poteaux
              </span>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">
                Synchronisé
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-3 sm:gap-4 text-xs text-slate-600">
              <span>Implantés: <strong className="font-bold text-slate-900">{poteaux.chargement && !poteaux.data ? '…' : totauxPoteaux.implantes}</strong></span>
              <span className="text-slate-300">|</span>
              <span>Armés: <strong className="font-bold text-slate-900">{poteaux.chargement && !poteaux.data ? '…' : totauxPoteaux.armes}</strong></span>
              <span className="text-slate-300">|</span>
              <span>Traversés: <strong className="font-bold text-slate-900">{poteaux.chargement && !poteaux.data ? '…' : totauxPoteaux.traverses}</strong></span>
              <span className="text-slate-300">|</span>
              <span>Fiches: <strong className="font-bold text-slate-900">{poteaux.chargement && !poteaux.data ? '…' : totauxPoteaux.totalFiches}</strong></span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/conformite"
              className="rounded-lg bg-[#142D4E] hover:bg-[#0F223C] text-white px-3 py-1.5 text-xs font-bold shadow-2xs transition-colors"
            >
              Tableau conformité
            </Link>
            <Link
              to="/epi"
              className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-3 py-1.5 text-xs font-semibold shadow-2xs transition-colors"
            >
              Contrôles EPI
            </Link>
          </div>
        </div>
      </div>

      {/* Barre de progression globale */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-2">
          <span>Progression journalière</span>
          <span className="font-bold text-slate-900">{tauxCompletion}% ({dossiersTermines} / {totalDossiers})</span>
        </div>
        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full bg-sky-600 transition-all duration-500 rounded-full"
            style={{ width: `${tauxCompletion}%` }}
          />
        </div>
      </div>

      {/* Grille opérationnelle des équipes */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            État Opérationnel par Équipe
          </h2>
          <div className="flex items-center gap-2">
            <Bouton variante="secondaire" onClick={() => navigate('/dispatching')}>
              Aller au Dispatching
            </Bouton>
            <Bouton variante="neutre" onClick={() => navigate('/messagerie')}>
              ChatTech
            </Bouton>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {equipesOps.map((eq) => {
            const v = listeVilles.find((x) => x.id === eq.ville_id);
            const ratio = eq.totalDossiers > 0 ? Math.round((eq.dossiersTermines / eq.totalDossiers) * 100) : 0;

            let badgeEpi = { texte: 'Non envoyé', style: 'bg-rose-50 text-rose-700 border-rose-200' };
            if (eq.epiStatut === 'valide') badgeEpi = { texte: 'EPI Conforme', style: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
            else if (eq.epiStatut === 'en_attente') badgeEpi = { texte: 'EPI En attente', style: 'bg-amber-50 text-amber-700 border-amber-200' };

            return (
              <div
                key={eq.id}
                onClick={() => setEquipeApercu(eq)}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 hover:border-sky-300 hover:shadow-md transition-all cursor-pointer group"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="font-bold text-slate-900 text-base group-hover:text-sky-700 transition-colors">{eq.nom}</h3>
                    <p className="text-xs text-slate-500">
                      Chef : <span className="font-semibold text-slate-700">{eq.chef?.nom ?? 'Non assigné'}</span>
                      {v && <span> · Ville : <span className="text-sky-700 font-medium">{v.nom}</span></span>}
                    </p>
                  </div>
                  <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeEpi.style}`}>
                    {badgeEpi.texte}
                  </span>
                </div>

                {/* Charge et Avancement */}
                <div className="space-y-1.5 border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span className="text-slate-500">Charge aujourd'hui :</span>
                    <span className="font-bold text-slate-900">
                      {eq.dossiersTermines} / {eq.totalDossiers} terminé(s)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all rounded-full"
                      style={{ width: `${ratio}%` }}
                    />
                  </div>
                </div>

                {/* Intervention en cours */}
                <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 text-xs space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Intervention en cours
                  </span>
                  {eq.dossierActif ? (
                    <div>
                      <div className="font-semibold text-slate-900 truncate">
                        {eq.dossierActif.client_nom || 'Client sans nom'}
                      </div>
                      <div className="text-slate-500 truncate text-[11px]">
                        {eq.dossierActif.adresse || 'Adresse non spécifiée'}
                      </div>
                      <div className="mt-1 flex items-center justify-between">
                        <span className="text-[10px] text-sky-700 font-medium">
                          Ref: {eq.dossierActif.fat_ref || 'FAT en attente'}
                        </span>
                        <span className="inline-flex rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                          Sur chantier
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-slate-400 italic">
                      {eq.totalDossiers > 0 && eq.dossiersTermines === eq.totalDossiers
                        ? 'Tous les dossiers assignés sont terminés'
                        : 'Aucune intervention active pour le moment'}
                    </div>
                  )}
                </div>

                {/* Suivi Conformité Poteaux de l'équipe */}
                <div className="flex items-center justify-between text-xs py-1 border-t border-slate-100">
                  <span className="text-slate-500 font-medium">Poteaux conformité :</span>
                  <Link
                    to={`/conformite?equipe=${eq.id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 font-semibold text-sky-700 hover:text-sky-900 hover:underline"
                    title="Voir les poteaux de cette équipe dans le tableau de conformité"
                  >
                    <span>{eq.poteauxCount?.implantes ?? 0} imp · {eq.poteauxCount?.armes ?? 0} arm · {eq.poteauxCount?.traverses ?? 0} trav</span>
                    &rarr;
                  </Link>
                </div>

                {/* Actions d'équipe */}
                <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEquipeApercu(eq);
                    }}
                    className="text-xs font-bold text-sky-700 hover:text-sky-800"
                  >
                    Aperçu & Détails &rarr;
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate('/messagerie');
                    }}
                    className="text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    ChatTech
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal Aperçu Complet de l'Équipe & Travail en cours */}
      {equipeApercu && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <span>Aperçu Opérationnel : {equipeApercu.nom}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Chef : <strong className="text-slate-800">{equipeApercu.chef?.nom ?? 'Non assigné'}</strong> · Ville : <strong className="text-sky-700">{listeVilles.find(v => v.id === equipeApercu.ville_id)?.nom ?? 'Toutes'}</strong>
                </p>
              </div>
              <button
                onClick={() => setEquipeApercu(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              {/* Carte Travail Actuel */}
              <div className="rounded-xl border border-sky-100 bg-sky-50/50 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sky-900 uppercase tracking-wider text-[11px]">
                    Intervention en cours d'exécution
                  </span>
                  {equipeApercu.dossierActif && (
                    <span className="rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                      Sur chantier
                    </span>
                  )}
                </div>

                {equipeApercu.dossierActif ? (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-sm font-bold text-slate-900">
                      {getNomClient(equipeApercu.dossierActif)}
                    </div>
                    <div className="text-slate-600">
                      <strong>Adresse :</strong> {equipeApercu.dossierActif.adresse || '-'}
                    </div>
                    <div className="text-slate-600">
                      <strong>Contact client :</strong> {equipeApercu.dossierActif.client_tel || equipeApercu.dossierActif.mobile || '-'}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                      <span className="rounded bg-white px-2 py-0.5 border border-slate-200 font-mono">
                        FAT: {equipeApercu.dossierActif.fat_ref || 'Non renseigné'}
                      </span>
                      {equipeApercu.dossierActif.type_intervention === 'sav' && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 border border-amber-300 font-bold text-amber-800">
                          SAV : {equipeApercu.dossierActif.motif_sav}
                        </span>
                      )}
                    </div>
                    <div className="pt-2 flex flex-wrap items-center gap-2">
                      <Bouton
                        variante="secondaire"
                        onClick={() => setDossierConsultation(equipeApercu.dossierActif)}
                      >
                        Consulter la fiche &rarr;
                      </Bouton>
                      {peutGerer && (
                        <>
                          <Bouton
                            variante="primaire"
                            onClick={() => { setModalReassigner(equipeApercu.dossierActif); setNouvelleEquipeId(''); }}
                          >
                            Réaffecter
                          </Bouton>
                          <Bouton
                            variante="neutre"
                            onClick={() => retirerAffectationDirect(equipeApercu.dossierActif)}
                          >
                            Retirer
                          </Bouton>
                          {!equipeApercu.dossierActif.geofence_derogation && (
                            <Bouton
                              variante="neutre"
                              onClick={() => accorderDerogationGps(equipeApercu.dossierActif)}
                            >
                              Dérogation GPS
                            </Bouton>
                          )}
                          <Bouton
                            variante="danger"
                            onClick={() => supprimerDossierDirect(equipeApercu.dossierActif)}
                          >
                            Supprimer
                          </Bouton>
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-500 italic py-1">
                    Aucune intervention en cours d'exécution. L'équipe est actuellement disponible pour de nouvelles affectations.
                  </p>
                )}
              </div>

              {/* Tournée du jour de l'équipe */}
              <div>
                <h4 className="font-bold text-slate-900 mb-2">
                  Tournée de l'équipe ({listeDossiers.filter(d => d.equipe_id === equipeApercu.id).length} dossiers assignés)
                </h4>
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden">
                  {listeDossiers.filter(d => d.equipe_id === equipeApercu.id).map((d) => (
                    <div key={d.id} className="p-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 hover:bg-slate-50">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-slate-900 truncate">{getNomClient(d)}</div>
                        <div className="text-[11px] text-slate-500 truncate">{d.adresse || 'Adresse non spécifiée'} · {d.fat_ref || 'FAT -'}</div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        {d.type_intervention === 'sav' && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-200">
                            SAV
                          </span>
                        )}
                        <Badge valeur={d.statut === 'termine' ? 'termine' : (d.statut === 'en_cours' ? 'en_cours' : (d.statut === 'a_corriger' ? 'a_corriger' : 'a_dispatcher'))} />
                        <EtapeTerrainBadge intervention={d} />
                        <button
                          type="button"
                          onClick={() => setDossierConsultation(d)}
                          className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          Détails &rarr;
                        </button>
                        {peutGerer && (
                          <>
                            <button
                              type="button"
                              onClick={() => { setModalReassigner(d); setNouvelleEquipeId(''); }}
                              className="px-2 py-1 rounded bg-sky-50 hover:bg-sky-100 text-xs font-semibold text-sky-700 border border-sky-200 cursor-pointer"
                              title="Réaffecter à une autre équipe"
                            >
                              Réaffecter
                            </button>
                            {!d.geofence_derogation && (
                              <button
                                type="button"
                                onClick={() => accorderDerogationGps(d)}
                                className="px-2 py-1 rounded bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-800 border border-amber-200 cursor-pointer"
                                title="Autoriser démarrage/clôture hors rayon GPS"
                              >
                                Dérogation GPS
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => supprimerDossierDirect(d)}
                              className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700 border border-rose-200 cursor-pointer"
                              title="Supprimer définitivement"
                            >
                              Supprimer
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                  {listeDossiers.filter(d => d.equipe_id === equipeApercu.id).length === 0 && (
                    <div className="p-4 text-center text-slate-400 italic">
                      Aucun dossier assigné à cette équipe aujourd'hui.
                    </div>
                  )}
                </div>
              </div>

              {/* Bilan de Conformité EPI du Matin */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 flex items-center justify-between">
                <div>
                  <span className="font-semibold text-slate-700">Statut EPI du matin :</span>
                  <span className="ml-2 font-bold text-slate-900 capitalize">
                    {equipeApercu.epiStatut === 'valide' ? 'Conforme / Validé' : (equipeApercu.epiStatut === 'en_attente' ? 'Photo en attente de décision' : 'Non envoyée')}
                  </span>
                </div>
                <Bouton variante="neutre" onClick={() => navigate('/epi')}>
                  Gestion EPI &rarr;
                </Bouton>
              </div>

              {/* Bilan de Conformité Poteaux de l'équipe */}
              <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3 flex items-center justify-between">
                <div>
                  <span className="font-semibold text-slate-700">Poteaux & Réseau :</span>
                  <span className="ml-2 font-bold text-sky-900">
                    {equipeApercu.poteauxCount?.implantes ?? 0} implanté(s) · {equipeApercu.poteauxCount?.armes ?? 0} armé(s) · {equipeApercu.poteauxCount?.traverses ?? 0} traversé(s)
                  </span>
                </div>
                <Bouton variante="neutre" onClick={() => navigate(`/conformite?equipe=${equipeApercu.id}`)}>
                  Tableau Conformité &rarr;
                </Bouton>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3">
              <Bouton
                variante="primaire"
                onClick={() => navigate('/messagerie')}
              >
                Ouvrir discussion ChatTech
              </Bouton>
              <Bouton
                variante="neutre"
                onClick={() => setEquipeApercu(null)}
              >
                Fermer
              </Bouton>
            </div>
          </div>
        </div>
      )}

      {/* Modale de réaffectation rapide */}
      {modalReassigner && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h4 className="font-bold text-slate-900 text-sm">
                Réaffecter le dossier : {getNomClient(modalReassigner)}
              </h4>
              <button
                type="button"
                onClick={() => setModalReassigner(null)}
                className="text-slate-400 hover:text-slate-600 text-lg leading-none cursor-pointer"
              >
                &times;
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Choisissez l'équipe destinataire pour cette intervention :
            </p>
            <select
              value={nouvelleEquipeId}
              onChange={(e) => setNouvelleEquipeId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs font-semibold text-slate-800 outline-none focus:border-sky-500 focus:bg-white"
            >
              <option value="">Sélectionner une équipe</option>
              {listeEquipes.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.nom} ({eq.chef?.nom ?? 'Chef non assigné'})
                </option>
              ))}
            </select>
            <div className="flex items-center justify-end gap-2 pt-2">
              <Bouton variante="neutre" onClick={() => setModalReassigner(null)}>
                Annuler
              </Bouton>
              <Bouton
                variante="primaire"
                disabled={!nouvelleEquipeId}
                onClick={executerReassignation}
              >
                Confirmer la réaffectation
              </Bouton>
            </div>
          </div>
        </div>
      )}

      {/* Modale de consultation détaillée du dossier (Lecture seule & Demande de correction) */}
      {dossierConsultation && (
        <FicheDossierModal
          dossierId={dossierConsultation.id}
          initialDossier={dossierConsultation}
          onClose={() => setDossierConsultation(null)}
          onDossierUpdated={(maj) => {
            dossiers.recharger();
            setDossierConsultation(maj);
          }}
        />
      )}

      {/* Modale de secours Rapport PDF (si les pop-ups sont bloquées dans le navigateur) */}
      {modalPdfData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="flex h-[90vh] w-full max-w-5xl flex-col rounded-2xl bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-sky-900 px-6 py-4 text-white">
              <div>
                <h3 className="text-lg font-bold">Aperçu du Rapport d'Activité</h3>
                <p className="text-xs text-sky-200">{modalPdfData.nomEquipe} · {modalPdfData.periodeLabel}</p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const w = window.open('', '_blank');
                    if (w) {
                      w.document.write(construireHtmlRapport(modalPdfData));
                      w.document.close();
                    } else {
                      window.print();
                    }
                  }}
                  className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-600 shadow"
                >
                  Imprimer / Enregistrer PDF
                </button>
                <button
                  type="button"
                  onClick={() => setModalPdfData(null)}
                  className="rounded-lg bg-sky-800 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                >
                  Fermer
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-4 bg-slate-100">
              <iframe
                title="Rapport PDF Preview"
                srcDoc={construireHtmlRapport(modalPdfData)}
                className="h-full w-full rounded-xl border border-slate-300 bg-white shadow"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
