import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useCharge } from '../components/ui.jsx';

const ROLE_LABELS = {
  super_admin: 'Super Admin',
  admin: 'Administrateur',
  coordonnateur: 'Coordonnateur',
  superviseur: 'Superviseur',
  conformite: 'Conformité',
  gestionnaire: 'Gestionnaire Stock',
  chef: "Chef d'équipe",
  technicien: 'Technicien',
};

const ETAT_STYLES = {
  actif: 'bg-[#E6F4EA] text-[#137333] border-[#CEEAD6]',
  essai: 'bg-[#E0F2FE] text-[#0369A1] border-[#BAE6FD]',
  lecture_seule: 'bg-[#FEF7E0] text-[#B06000] border-[#FEEFC3]',
  suspendu: 'bg-[#FCE8E6] text-[#C5221F] border-[#FAD2CF]',
};

export default function SuperAdminDashboard() {
  const navigate = useNavigate();
  const { compte, impersonateEntreprise } = useAuth();

  const [onglet, setOnglet] = useState('organisations'); // 'organisations' | 'annuaire' | 'securite' | 'infra'
  const [rechercheGlobale, setRechercheGlobale] = useState('');
  const [filtreRoleAnnuaire, setFiltreRoleAnnuaire] = useState('');

  const [scanEnCours, setScanEnCours] = useState(false);
  const [resultatScan, setResultatScan] = useState(null);
  const [toast, setToast] = useState(null);

  // Modales Organisation (Création / Édition)
  const [modulesOverrides, setModulesOverrides] = useState({});
  const [modalCreation, setModalCreation] = useState(false);
  const [creationForm, setCreationForm] = useState({
    nom: '',
    etat_abonnement: 'actif',
    limite_equipes: 10,
    admin_identifiant: '',
    admin_nom: '',
    admin_password: '',
    modules_actifs: { raccordement: true, reseau_ftth: false, rh: false, comptabilite: false },
  });
  const [creationEnvoi, setCreationEnvoi] = useState(false);

  const [modalEditEnt, setModalEditEnt] = useState(null);
  const [editEntForm, setEditEntForm] = useState({
    nom: '',
    etat_abonnement: 'actif',
    fin_abonnement: '',
    limite_equipes: 5,
    epi_obligatoire: false,
    admin_password: '',
    modules_actifs: { raccordement: true, reseau_ftth: false, rh: false, comptabilite: false },
  });
  const [editEntEnvoi, setEditEntEnvoi] = useState(false);

  // Sécurité Mot de passe Super Admin
  const [nouveauMdpSa, setNouveauMdpSa] = useState('');
  const [mdpSaEnvoi, setMdpSaEnvoi] = useState(false);

  // Sentinelle IA (questions libres du Super Admin sur la plateforme)
  const [sentQuestion, setSentQuestion] = useState('');
  const [sentChargement, setSentChargement] = useState(false);
  const [sentEchanges, setSentEchanges] = useState([]);

  // Gestion Version APK Mobile Android
  const [apkForm, setApkForm] = useState(null);
  const [apkEnvoi, setApkEnvoi] = useState(false);

  async function publierVersionApk(e) {
    e.preventDefault();
    if (!apkForm) return;
    setApkEnvoi(true);
    try {
      const res = await api.post('/superadmin/app-version', {
        version: apkForm.version,
        build_number: Number(apkForm.build_number),
        obligatoire: Boolean(apkForm.obligatoire),
        url_telechargement: apkForm.url_telechargement,
        notes: apkForm.notes || '',
      });
      notifier(res.message || 'Version APK publiée.');
      sante.recharger();
    } catch (err) {
      alert(err?.message || 'Erreur lors de la publication de la version APK.');
    } finally {
      setApkEnvoi(false);
    }
  }

  async function poserQuestionSentinelle(texteForce) {
    const q = (texteForce ?? sentQuestion).trim();
    if (!q || sentChargement) return;
    setSentQuestion('');
    setSentChargement(true);
    setSentEchanges((prev) => [...prev, { role: 'user', texte: q }]);
    try {
      const res = await api.post('/superadmin/sentinelle/ask', { question: q });
      setSentEchanges((prev) => [...prev, { role: 'ia', texte: res.reponse }]);
    } catch (err) {
      setSentEchanges((prev) => [...prev, { role: 'ia', texte: err?.message || 'Sentinelle indisponible pour le moment.', erreur: true }]);
    } finally {
      setSentChargement(false);
    }
  }

  const sante = useCharge(() => api.get('/superadmin/system-health'));
  const entreprises = useCharge(() => api.get('/entreprises'));

  useEffect(() => {
    const timer = setInterval(() => {
      sante.recharger();
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  function notifier(msg) {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }

  async function lancerScanIa() {
    setScanEnCours(true);
    setResultatScan(null);
    try {
      const res = await api.post('/superadmin/system-health/scan-ia', {});
      setResultatScan(res);
      setOnglet('infra');
      sante.recharger();
    } catch (err) {
      alert('Échec du diagnostic : ' + (err.message || 'Erreur serveur'));
    } finally {
      setScanEnCours(false);
    }
  }

  async function marquerResolu(erreurId) {
    try {
      await api.post(`/superadmin/system-health/resoudre-erreur/${erreurId}`, {});
      sante.recharger();
      notifier('Incident clôturé.');
    } catch {
      alert('Impossible de clôturer cet incident.');
    }
  }

  async function resoudreTout() {
    try {
      const res = await api.post('/superadmin/system-health/resoudre-tout', {});
      sante.recharger();
      notifier(res.message || 'Tous les incidents ont été résolus.');
    } catch {
      alert('Erreur lors de la clôture globale.');
    }
  }

  async function revoquerSession(tokenId) {
    if (!confirm('Déconnecter cet utilisateur immédiatement ?')) return;
    try {
      await api.post(`/superadmin/sessions/${tokenId}/revoquer`, {});
      sante.recharger();
      notifier('Session révoquée immédiatement.');
    } catch (err) {
      alert(err?.message || 'Impossible de révoquer la session.');
    }
  }

  function getModulesEnt(ent) {
    const base = ent?.modules_actifs || {};
    const ov = modulesOverrides[ent?.id] || {};
    const merged = { ...base, ...ov };
    return {
      raccordement: merged.raccordement !== false,
      reseau_ftth: Boolean(merged.reseau_ftth),
      rh: Boolean(merged.rh),
      comptabilite: Boolean(merged.comptabilite),
    };
  }

  async function ouvrirConsoleEntreprise(ent) {
    try {
      const impCompte = await impersonateEntreprise(ent.id);
      const mods = impCompte?.modules_actifs || getModulesEnt(ent);
      const cible = (mods.raccordement === false && mods.reseau_ftth) ? '/reseau-ftth' : '/supervision';
      navigate(cible, { replace: true });
    } catch (err) {
      alert(err?.corps?.error || err?.message || 'Impossible d\'ouvrir la console de cette organisation.');
    }
  }

  async function soumettreCreationOrg(e) {
    e.preventDefault();
    setCreationEnvoi(true);
    try {
      const modulesActifs = creationForm.modules_actifs || { raccordement: true, reseau_ftth: false, rh: false, comptabilite: false };
      await api.post('/entreprises', {
        ...creationForm,
        limite_equipes: Number(creationForm.limite_equipes),
        modules_actifs: modulesActifs,
      });
      setModalCreation(false);
      setCreationForm({
        nom: '',
        etat_abonnement: 'actif',
        limite_equipes: 10,
        admin_identifiant: '',
        admin_nom: '',
        admin_password: '',
        modules_actifs: { raccordement: true, reseau_ftth: false, rh: false, comptabilite: false },
      });
      entreprises.recharger();
      sante.recharger();
      notifier('Organisation et compte administrateur créés.');
    } catch (err) {
      alert(err?.corps?.errors ? Object.values(err.corps.errors).flat().join(' ') : (err?.message || 'Création impossible.'));
    } finally {
      setCreationEnvoi(false);
    }
  }

  function ouvrirEditEnt(ent) {
    setEditEntForm({
      nom: ent.nom || '',
      etat_abonnement: ent.etat_abonnement || 'actif',
      fin_abonnement: ent.fin_abonnement ? String(ent.fin_abonnement).slice(0, 10) : '',
      limite_equipes: Number(ent.limite_equipes || 5),
      epi_obligatoire: Boolean(ent.epi_obligatoire),
      admin_password: '',
      modules_actifs: getModulesEnt(ent),
    });
    setModalEditEnt(ent);
  }

  async function soumettreEditEnt(e) {
    e.preventDefault();
    if (!modalEditEnt) return;
    setEditEntEnvoi(true);
    try {
      const payload = {
        nom: editEntForm.nom.trim(),
        etat_abonnement: editEntForm.etat_abonnement,
        fin_abonnement: editEntForm.fin_abonnement || null,
        limite_equipes: Number(editEntForm.limite_equipes),
        epi_obligatoire: editEntForm.epi_obligatoire,
        modules_actifs: editEntForm.modules_actifs,
      };
      if (editEntForm.admin_password.trim()) {
        payload.admin_password = editEntForm.admin_password.trim();
      }
      await api.put(`/entreprises/${modalEditEnt.id}`, payload);
      setModulesOverrides((prev) => ({ ...prev, [modalEditEnt.id]: editEntForm.modules_actifs }));
      setModalEditEnt(null);
      entreprises.recharger();
      sante.recharger();
      notifier('Paramètres et modules de l\'organisation mis à jour.');
    } catch (err) {
      alert(err?.corps?.errors ? Object.values(err.corps.errors).flat().join(' ') : (err?.message || 'Modification impossible.'));
    } finally {
      setEditEntEnvoi(false);
    }
  }

  async function changerMotDePasseSa(e) {
    e.preventDefault();
    if (nouveauMdpSa.trim().length < 6) {
      alert('Le mot de passe maître doit contenir au moins 6 caractères.');
      return;
    }
    setMdpSaEnvoi(true);
    try {
      const res = await api.post('/superadmin/securite/password', {
        nouveau_password: nouveauMdpSa.trim(),
      });
      setNouveauMdpSa('');
      notifier(res.message || 'Mot de passe Super Admin mis à jour.');
      sante.recharger();
    } catch (err) {
      alert(err?.message || 'Erreur lors de la mise à jour du mot de passe.');
    } finally {
      setMdpSaEnvoi(false);
    }
  }

  const data = sante.data || {};
  const stats = data.statistiques || {};
  const score = data.score_sante ?? 100;
  const statut = data.statut_global ?? 'optimal';
  const apkCourant = apkForm || data.apk_release || {
    version: '1.0.1',
    build_number: 2,
    obligatoire: false,
    url_telechargement: 'https://pub-8c555da9874f4206b65cc46074293531.r2.dev/apk/chaptech-latest.apk',
    notes: '',
  };

  async function toggleModuleEnt(ent, modKey) {
    const currentMods = getModulesEnt(ent);
    const nextVal = !currentMods[modKey];
    const nextMods = { ...currentMods, [modKey]: nextVal };
    setModulesOverrides((prev) => ({ ...prev, [ent.id]: nextMods }));
    try {
      const res = await api.patch(`/entreprises/${ent.id}/modules`, {
        modules_actifs: nextMods,
      });
      if (res?.entreprise?.modules_actifs) {
        setModulesOverrides((prev) => ({ ...prev, [ent.id]: res.entreprise.modules_actifs }));
      }
      entreprises.recharger();
      notifier(`Module mis à jour pour ${ent.nom}.`);
    } catch (err) {
      setModulesOverrides((prev) => ({ ...prev, [ent.id]: currentMods }));
      alert(err?.message || 'Impossible de modifier ce module.');
    }
  }

  const listeEntreprises = useMemo(() => {
    const raw = Array.isArray(entreprises.data)
      ? entreprises.data
      : (Array.isArray(entreprises.data?.data) ? entreprises.data.data : []);
    const q = rechercheGlobale.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((e) =>
      (e.nom || '').toLowerCase().includes(q) ||
      (e.etat_abonnement || '').toLowerCase().includes(q)
    );
  }, [entreprises.data, rechercheGlobale]);

  const annuaireFiltre = useMemo(() => {
    const list = Array.isArray(data.annuaire_utilisateurs) ? data.annuaire_utilisateurs : [];
    const q = rechercheGlobale.trim().toLowerCase();
    return list.filter((u) => {
      if (filtreRoleAnnuaire && u.role !== filtreRoleAnnuaire) return false;
      if (!q) return true;
      return (u.nom || '').toLowerCase().includes(q) ||
        (u.identifiant || '').toLowerCase().includes(q) ||
        (u.entreprise_nom || '').toLowerCase().includes(q) ||
        (u.role || '').toLowerCase().includes(q);
    });
  }, [data.annuaire_utilisateurs, rechercheGlobale, filtreRoleAnnuaire]);

  const sessionsList = useMemo(() => {
    const list = Array.isArray(data.sessions_actives_liste) ? data.sessions_actives_liste : [];
    const q = rechercheGlobale.trim().toLowerCase();
    if (!q) return list;
    return list.filter((s) =>
      (s.compte_nom || '').toLowerCase().includes(q) ||
      (s.identifiant || '').toLowerCase().includes(q) ||
      (s.entreprise_nom || '').toLowerCase().includes(q)
    );
  }, [data.sessions_actives_liste, rechercheGlobale]);

  const auditList = Array.isArray(data.audit_global) ? data.audit_global : [];

  return (
    <div className="space-y-6 text-[#202124]">
      {/* Toast Google-style */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[9999] rounded-xl bg-[#202124] px-5 py-3 text-xs font-medium text-white shadow-xl">
          {toast}
        </div>
      )}

      {/* En-tête compact aux couleurs ChapTech */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <img src="/images/logo_chaptech.png" alt="" className="h-10 w-10 rounded-xl object-contain" />
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-[#142D4E]">Administration plateforme</h1>
            <p className="text-xs text-slate-500">{compte?.nom || 'Super Administrateur'}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold ${
            statut === 'optimal'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : statut === 'attention'
                ? 'border-amber-200 bg-amber-50 text-amber-700'
                : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}>
            <span className={`h-2 w-2 rounded-full ${statut === 'optimal' ? 'bg-emerald-500' : statut === 'attention' ? 'bg-amber-500' : 'bg-rose-500'}`} />
            Santé {score}%
          </span>
          <button
            type="button"
            onClick={() => { sante.recharger(); entreprises.recharger(); }}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Actualiser
          </button>
          <button
            type="button"
            onClick={() => setModalCreation(true)}
            className="rounded-xl bg-[#142D4E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0F223C] cursor-pointer"
          >
            + Organisation
          </button>
        </div>
      </div>

      {/* 4 indicateurs essentiels */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { cle: 'organisations', label: 'Organisations', valeur: stats.entreprises_total ?? listeEntreprises.length, ton: 'text-[#142D4E]' },
          { cle: 'annuaire', label: 'Utilisateurs', valeur: stats.comptes_total ?? 0, ton: 'text-[#0284C7]' },
          { cle: 'securite', label: 'Sessions actives', valeur: stats.sessions_actives ?? 0, ton: 'text-emerald-600' },
          { cle: 'infra', label: 'Incidents', valeur: data.erreurs?.non_resolues_count ?? 0, ton: (data.erreurs?.non_resolues_count ?? 0) > 0 ? 'text-rose-600' : 'text-emerald-600' },
        ].map((k) => (
          <button
            key={k.cle}
            type="button"
            onClick={() => setOnglet(k.cle)}
            className={`rounded-2xl border bg-white p-4 text-left transition cursor-pointer ${onglet === k.cle ? 'border-[#0284C7] ring-2 ring-[#0284C7]/15' : 'border-slate-200 hover:border-slate-300'}`}
          >
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{k.label}</p>
            <p className={`mt-1 text-3xl font-black ${k.ton}`}>{k.valeur}</p>
          </button>
        ))}
      </div>

      {/* Alertes (uniquement s'il y en a) */}
      {Array.isArray(data.anomalies) && data.anomalies.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p className="text-xs font-bold text-amber-800">{data.anomalies.length} alerte(s) à surveiller</p>
          <ul className="mt-1 space-y-0.5 text-xs text-amber-900">
            {data.anomalies.slice(0, 4).map((ano, idx) => (
              <li key={idx}>- {ano.message}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Barre d'onglets + recherche */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200">
        <div className="flex flex-wrap items-center">
          {[
            { cle: 'organisations', label: 'Organisations' },
            { cle: 'annuaire', label: 'Utilisateurs' },
            { cle: 'securite', label: 'Sécurité' },
            { cle: 'infra', label: 'Infrastructure' },
            { cle: 'sentinelle', label: 'Sentinelle IA' },
          ].map((t) => (
            <button
              key={t.cle}
              type="button"
              onClick={() => setOnglet(t.cle)}
              className={`-mb-px border-b-2 px-4 py-2.5 text-xs font-bold transition cursor-pointer ${onglet === t.cle ? 'border-[#0284C7] text-[#0284C7]' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
            >
              {t.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => navigate('/abonnements')}
            className="-mb-px border-b-2 border-transparent px-4 py-2.5 text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            Facturation
          </button>
        </div>
        {onglet !== 'sentinelle' && onglet !== 'infra' && (
          <div className="relative mb-2 w-full sm:w-72">
            <input
              type="text"
              value={rechercheGlobale}
              onChange={(e) => setRechercheGlobale(e.target.value)}
              placeholder="Rechercher..."
              className="w-full rounded-full border border-slate-200 bg-slate-50 px-4 py-1.5 text-xs outline-none focus:border-[#0284C7] focus:bg-white"
            />
          </div>
        )}
      </div>

      {/* Sentinelle IA */}
      {onglet === 'sentinelle' && (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between bg-gradient-to-r from-[#142D4E] to-[#0284C7] px-5 py-3 text-white">
            <div>
              <p className="text-sm font-extrabold">Sentinelle IA</p>
              <p className="text-[11px] text-sky-100">Demandez, elle vérifie la plateforme et répond.</p>
            </div>
            {sentEchanges.length > 0 && (
              <button type="button" onClick={() => setSentEchanges([])} className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-bold hover:bg-white/25 cursor-pointer">
                Effacer
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2.5">
            {[
              'Y a-t-il une menace de sécurité ?',
              'Quelles organisations expirent bientôt ?',
              'Quels sont les incidents actifs ?',
              'Résume la santé de la plateforme',
            ].map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => poserQuestionSentinelle(ex)}
                className="rounded-full border border-sky-200 bg-white px-3 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-50 cursor-pointer"
              >
                {ex}
              </button>
            ))}
          </div>
          <div className="max-h-[420px] min-h-[160px] space-y-3 overflow-y-auto bg-slate-50/50 p-4">
            {sentEchanges.length === 0 && !sentChargement && (
              <p className="py-6 text-center text-xs text-slate-400">Posez votre première question à la Sentinelle.</p>
            )}
            {sentEchanges.map((m, i) =>
              m.role === 'user' ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white">{m.texte}</div>
                </div>
              ) : (
                <div key={i} className="max-w-[92%] rounded-2xl rounded-bl-sm border border-slate-200 bg-white p-3.5">
                  <ListeSentinelle texte={m.texte} erreur={m.erreur} />
                </div>
              )
            )}
            {sentChargement && (
              <div className="w-fit animate-pulse rounded-2xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-sky-700">
                La Sentinelle analyse...
              </div>
            )}
          </div>
          <form
            onSubmit={(e) => { e.preventDefault(); poserQuestionSentinelle(); }}
            className="flex items-center gap-2 border-t border-slate-200 bg-white p-3"
          >
            <input
              value={sentQuestion}
              onChange={(e) => setSentQuestion(e.target.value)}
              placeholder="Ex : Quelle organisation a des connexions refusées ?"
              className="flex-1 rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-xs outline-none focus:border-[#0284C7] focus:bg-white"
            />
            <button
              type="submit"
              disabled={sentChargement || !sentQuestion.trim()}
              className="rounded-full bg-[#142D4E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0F223C] disabled:opacity-40 cursor-pointer"
            >
              Envoyer
            </button>
          </form>
        </div>
      )}

      {/* ONGLET 1 : ORGANISATIONS (TENANTS) */}
      {onglet === 'organisations' && (
        <div className="rounded-2xl border border-[#DADCE0] bg-white shadow-2xs overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8EAED] px-5 py-4">
            <div>
              <h2 className="text-base font-bold text-[#202124]">Organisations enregistrées ({listeEntreprises.length})</h2>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8F9FA] text-[#5F6368] uppercase text-[10.5px] font-bold border-b border-[#E8EAED]">
                <tr>
                  <th className="px-5 py-3">Organisation</th>
                  <th className="px-4 py-3">Statut</th>
                  <th className="px-4 py-3">Quota Équipes</th>
                  <th className="px-4 py-3">Utilisateurs</th>
                  <th className="px-4 py-3">Échéance</th>
                  <th className="px-5 py-3 text-right">Actions Super Admin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F3F4]">
                {listeEntreprises.map((ent) => {
                  const eqCount = Number(ent.equipes_count ?? 0);
                  const quota = Math.max(1, Number(ent.limite_equipes ?? 5));
                  const pct = Math.min(100, Math.round((eqCount / quota) * 100));
                  return (
                    <tr key={ent.id} className="hover:bg-[#F8F9FA] transition-colors">
                      <td className="px-5 py-3.5">
                        <p className="font-bold text-sm text-[#202124]">{ent.nom}</p>
                        <p className="text-[11px] text-[#5F6368]">ID Organisation : #{ent.id}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {[
                            { k: 'raccordement', label: 'Raccordement' },
                            { k: 'reseau_ftth', label: 'GFO Réseau' },
                            { k: 'rh', label: 'RH' },
                            { k: 'comptabilite', label: 'Compta' },
                          ].map((m) => {
                            const mods = getModulesEnt(ent);
                            const actif = Boolean(mods[m.k]);
                            return (
                              <button
                                key={m.k}
                                type="button"
                                onClick={() => toggleModuleEnt(ent, m.k)}
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold border transition-colors cursor-pointer ${
                                  actif
                                    ? 'bg-[#142D4E] text-white border-[#142D4E]'
                                    : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
                                }`}
                                title={`Cliquer pour ${actif ? 'désactiver' : 'activer'} ${m.label}`}
                              >
                                {m.label} {actif ? 'ON' : 'OFF'}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${ETAT_STYLES[ent.etat_abonnement] || 'bg-slate-100 text-slate-700 border-slate-200'}`}>
                          {ent.etat_abonnement}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 min-w-[150px]">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-[#3C4043] mb-1">
                          <span>{eqCount} / {ent.limite_equipes ?? '∞'}</span>
                          <span>{pct}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#E8EAED] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${pct >= 90 ? 'bg-[#D93025]' : 'bg-[#0284C7]'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-[#3C4043]">
                        {ent.comptes_count ?? 0} compte(s)
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[#5F6368]">
                        {ent.fin_abonnement ? String(ent.fin_abonnement).slice(0, 10) : 'Non définie'}
                      </td>
                      <td className="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => ouvrirEditEnt(ent)}
                          className="rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 text-xs font-semibold text-[#3C4043] hover:bg-[#F1F3F4] cursor-pointer"
                        >
                          Gérer / Code Admin
                        </button>
                        <button
                          type="button"
                          onClick={() => ouvrirConsoleEntreprise(ent)}
                          className="rounded-lg bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] cursor-pointer"
                        >
                          Ouvrir Console
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {listeEntreprises.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-xs text-[#5F6368]">
                      Aucune organisation ne correspond à cette recherche.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ONGLET 2 : ANNUAIRE GLOBAL UTILISATEURS */}
      {onglet === 'annuaire' && (
        <div className="rounded-2xl border border-[#DADCE0] bg-white shadow-2xs overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E8EAED] px-5 py-4">
            <div>
              <h2 className="text-base font-bold text-[#202124]">Annuaire global des comptes ({annuaireFiltre.length})</h2>
            </div>
            <select
              value={filtreRoleAnnuaire}
              onChange={(e) => setFiltreRoleAnnuaire(e.target.value)}
              className="rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 text-xs font-semibold text-[#3C4043] outline-none focus:border-[#0284C7]"
            >
              <option value="">Tous les rôles</option>
              {Object.entries(ROLE_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>{lbl}</option>
              ))}
            </select>
          </div>
          <div className="overflow-x-auto max-h-[540px]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#F8F9FA] text-[#5F6368] uppercase text-[10.5px] font-bold border-b border-[#E8EAED]">
                <tr>
                  <th className="px-5 py-3">Utilisateur</th>
                  <th className="px-4 py-3">Identifiant</th>
                  <th className="px-4 py-3">Rôle</th>
                  <th className="px-4 py-3">Organisation</th>
                  <th className="px-4 py-3">Équipe</th>
                  <th className="px-5 py-3 text-right">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F3F4]">
                {annuaireFiltre.map((u) => (
                  <tr key={u.id} className="hover:bg-[#F8F9FA]">
                    <td className="px-5 py-3 font-semibold text-[#202124]">{u.nom}</td>
                    <td className="px-4 py-3 font-mono text-[#0369A1]">{u.identifiant}</td>
                    <td className="px-4 py-3">
                      <span className="rounded-md bg-[#E0F2FE] px-2 py-0.5 text-[11px] font-semibold text-[#0369A1]">
                        {ROLE_LABELS[u.role] || u.role}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#3C4043]">{u.entreprise_nom}</td>
                    <td className="px-4 py-3 text-[#5F6368]">{u.equipe_nom || '-'}</td>
                    <td className="px-5 py-3 text-right">
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${u.actif ? 'bg-[#E6F4EA] text-[#137333]' : 'bg-[#F1F3F4] text-[#5F6368]'}`}>
                        {u.actif ? 'Actif' : 'Désactivé'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ONGLET 3 : SÉCURITÉ, SESSIONS ACTIVES & AUDIT */}
      {onglet === 'securite' && (
        <div className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-3">
            {/* Sessions actives avec révocation 1-clic */}
            <div className="lg:col-span-2 rounded-2xl border border-[#DADCE0] bg-white shadow-2xs overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#E8EAED] px-5 py-4">
                <div>
                  <h2 className="text-base font-bold text-[#202124]">Sessions & Appareils connectés ({sessionsList.length})</h2>
                </div>
              </div>
              <div className="divide-y divide-[#F1F3F4] max-h-[380px] overflow-y-auto">
                {sessionsList.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs hover:bg-[#F8F9FA]">
                    <div className="min-w-0">
                      <p className="font-bold text-[#202124]">
                        {s.compte_nom} <span className="font-mono text-[#0369A1]">({s.identifiant})</span>
                      </p>
                      <p className="text-[11px] text-[#5F6368] truncate">
                        {ROLE_LABELS[s.role] || s.role} · {s.entreprise_nom} · {s.appareil}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => revoquerSession(s.id)}
                      className="shrink-0 rounded-lg border border-[#FAD2CF] bg-[#FCE8E6] px-2.5 py-1 text-[11px] font-semibold text-[#C5221F] hover:bg-[#FAD2CF] cursor-pointer"
                    >
                      Déconnecter
                    </button>
                  </div>
                ))}
                {sessionsList.length === 0 && (
                  <p className="p-6 text-center text-xs text-[#5F6368]">Aucune session active.</p>
                )}
              </div>
            </div>

            {/* Mot de passe Maître Super Admin */}
            <form onSubmit={changerMotDePasseSa} className="rounded-2xl border border-[#DADCE0] bg-white p-5 shadow-2xs space-y-4">
              <div>
                <h2 className="text-base font-bold text-[#202124]">Sécurité Super Admin</h2>
                <p className="text-xs text-[#5F6368] mt-0.5">
                  Renouvelez votre mot de passe maître plateforme ({compte?.identifiant}).
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C4043] mb-1">Nouveau mot de passe maître</label>
                <input
                  type="password"
                  minLength={6}
                  required
                  value={nouveauMdpSa}
                  onChange={(e) => setNouveauMdpSa(e.target.value)}
                  placeholder="Minimum 6 caractères"
                  className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]"
                />
              </div>
              <button
                type="submit"
                disabled={mdpSaEnvoi}
                className="w-full rounded-xl bg-[#0284C7] py-2.5 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                {mdpSaEnvoi ? 'Mise à jour...' : 'Enregistrer le mot de passe'}
              </button>
            </form>
          </div>

          {/* Journal d'Audit Cross-Tenant */}
          <div className="rounded-2xl border border-[#DADCE0] bg-white shadow-2xs overflow-hidden">
            <div className="border-b border-[#E8EAED] px-5 py-3.5">
              <h2 className="text-sm font-bold text-[#202124]">Journal d&apos;audit global (30 derniers événements)</h2>
            </div>
            <div className="overflow-x-auto max-h-[320px]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#F8F9FA] text-[#5F6368] uppercase text-[10px] font-bold border-b border-[#E8EAED]">
                  <tr>
                    <th className="px-5 py-2.5">Date</th>
                    <th className="px-4 py-2.5">Action</th>
                    <th className="px-4 py-2.5">Acteur</th>
                    <th className="px-4 py-2.5">Organisation</th>
                    <th className="px-5 py-2.5">Cible / IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F3F4]">
                  {auditList.map((a) => (
                    <tr key={a.id} className="hover:bg-[#F8F9FA]">
                      <td className="px-5 py-2 font-mono text-[11px] text-[#5F6368]">{a.created_at ? new Date(a.created_at).toLocaleString('fr-FR') : '-'}</td>
                      <td className="px-4 py-2 font-semibold text-[#0369A1]">{a.action}</td>
                      <td className="px-4 py-2 text-[#202124]">{a.acteur}</td>
                      <td className="px-4 py-2 text-[#3C4043]">{a.entreprise}</td>
                      <td className="px-5 py-2 font-mono text-[11px] text-[#5F6368]">{a.cible} {a.ip ? `(${a.ip})` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ONGLET 4 : INFRASTRUCTURE & SENTINELLE IA */}
      {onglet === 'infra' && (
        <div className="space-y-5">
          {resultatScan && (
            <div className="rounded-2xl border border-[#BAE6FD] bg-[#E0F2FE]/60 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-[#0369A1]">
                  Rapport Diagnostic Sentinelle · Latence {resultatScan.latence_db_ms} ms
                </span>
                <button type="button" onClick={() => setResultatScan(null)} className="text-xs font-semibold text-[#0369A1] hover:underline">
                  Fermer
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {resultatScan.rapport?.map((r, i) => (
                  <div key={i} className="rounded-xl border border-[#BAE6FD] bg-white p-3.5">
                    <p className="text-[11px] font-bold text-[#5F6368]">{r.titre}</p>
                    <p className="text-base font-bold text-[#202124] mt-0.5">{r.valeur}</p>
                    <p className="text-xs text-[#5F6368] mt-1">{r.detail}</p>
                  </div>
                ))}
              </div>
              <p className="text-xs text-[#0369A1]">
                <strong>Recommandations :</strong> {resultatScan.recommandations?.join(' · ')}
              </p>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-[#DADCE0] bg-white p-4">
              <p className="text-[11px] font-bold uppercase text-[#5F6368]">Stockage Données</p>
              <p className="mt-1 text-2xl font-bold text-[#202124]">{data.base?.taille_formatee ?? '0 Mo'}</p>
              <p className="text-xs text-[#137333] mt-1 font-medium">Intégrité : {data.integrite_base ?? 'Conforme'}</p>
            </div>
            <div className="rounded-2xl border border-[#DADCE0] bg-white p-4">
              <p className="text-[11px] font-bold uppercase text-[#5F6368]">Médias & Vocaux</p>
              <p className="mt-1 text-2xl font-bold text-[#202124]">{data.stockage_medias?.taille_formatee ?? '0 Mo'}</p>
              <p className="text-xs text-[#5F6368] mt-1">Photos chantiers & notes audio</p>
            </div>
            <div className="rounded-2xl border border-[#DADCE0] bg-white p-4">
              <p className="text-[11px] font-bold uppercase text-[#5F6368]">Disque Serveur Libre</p>
              <p className="mt-1 text-2xl font-bold text-[#202124]">
                {data.serveur?.disque_libre_go != null ? `${data.serveur.disque_libre_go} Go` : 'OK'}
              </p>
              <p className="text-xs text-[#5F6368] mt-1">Moteur PHP {data.serveur?.php_version || '8.4'}</p>
            </div>
            <div className="rounded-2xl border border-[#DADCE0] bg-white p-4">
              <p className="text-[11px] font-bold uppercase text-[#5F6368]">Incidents Applicatifs</p>
              <p className={`mt-1 text-2xl font-bold ${data.erreurs?.non_resolues_count > 0 ? 'text-[#C5221F]' : 'text-[#137333]'}`}>
                {data.erreurs?.non_resolues_count ?? 0}
              </p>
              <p className="text-xs text-[#5F6368] mt-1">{data.erreurs?.occurrences_totales ?? 0} occurrence(s)</p>
            </div>
          </div>

          {/* Gestion des versions et mises à jour de l'APK Mobile Android */}
          <form onSubmit={publierVersionApk} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-extrabold text-[#142D4E]">Application Mobile Android (APK)</h2>
                <p className="text-xs text-slate-500">Version active et notification de mise à jour APK.</p>
              </div>
              <span className="rounded-full bg-sky-50 border border-sky-200 px-3 py-1 text-[11px] font-bold text-[#0284C7]">
                Actuelle : v{data.apk_release?.version || '1.0.1'} (build {data.apk_release?.build_number || 2})
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Version</label>
                <input
                  required
                  value={apkCourant.version}
                  onChange={(e) => setApkForm({ ...apkCourant, version: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#0284C7]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Build Number</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={apkCourant.build_number}
                  onChange={(e) => setApkForm({ ...apkCourant, build_number: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#0284C7]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Lien APK (Cloudflare R2 / CDN)</label>
                <input
                  type="url"
                  required
                  value={apkCourant.url_telechargement}
                  onChange={(e) => setApkForm({ ...apkCourant, url_telechargement: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#0284C7]"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block font-semibold text-slate-700 mb-1">Notes de mise à jour</label>
                <input
                  value={apkCourant.notes || ''}
                  onChange={(e) => setApkForm({ ...apkCourant, notes: e.target.value })}
                  placeholder="Ex : Correction GPS, optimisation photos..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#0284C7]"
                />
              </div>
              <div className="flex items-center gap-2 pt-5">
                <input
                  id="apk_obl"
                  type="checkbox"
                  checked={Boolean(apkCourant.obligatoire)}
                  onChange={(e) => setApkForm({ ...apkCourant, obligatoire: e.target.checked })}
                />
                <label htmlFor="apk_obl" className="font-semibold text-slate-700">Mise à jour obligatoire</label>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={apkEnvoi}
                className="rounded-xl bg-[#142D4E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0F223C] disabled:opacity-50 cursor-pointer"
              >
                {apkEnvoi ? 'Publication...' : 'Publier cette version APK'}
              </button>
            </div>
          </form>

          <div className="rounded-2xl border border-[#DADCE0] bg-white shadow-2xs overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#E8EAED] px-5 py-3.5">
              <div>
                <h2 className="text-sm font-bold text-[#202124]">Télémétrie & Journal d&apos;incidents Mobile/Web</h2>
                <p className="text-xs text-[#5F6368]">Erreurs remontées automatiquement par les terminaux.</p>
              </div>
              {(data.erreurs?.non_resolues_count ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={resoudreTout}
                  className="rounded-lg bg-[#E6F4EA] border border-[#CEEAD6] px-3 py-1.5 text-xs font-semibold text-[#137333] hover:bg-[#CEEAD6] cursor-pointer"
                >
                  Tout marquer résolu
                </button>
              )}
            </div>
            <div className="divide-y divide-[#F1F3F4] max-h-[340px] overflow-y-auto">
              {(!data.erreurs?.liste || data.erreurs.liste.length === 0) ? (
                <p className="p-8 text-center text-xs font-medium text-[#137333]">
                  Aucun incident actif · toutes les applications fonctionnent nominalement.
                </p>
              ) : (
                data.erreurs.liste.map((err) => (
                  <div key={err.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-[#202124] truncate">
                        <span className="rounded bg-[#202124] px-1.5 py-0.5 text-[10px] font-mono text-white mr-2">{err.source}</span>
                        {err.message}
                      </p>
                      <p className="text-[11px] text-[#5F6368] mt-0.5 font-mono">
                        {err.occurrences} occurrence(s) · {new Date(err.derniere_fois).toLocaleString('fr-FR')} {err.route ? `· ${err.route}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => marquerResolu(err.id)}
                      className="shrink-0 rounded-lg border border-[#DADCE0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#3C4043] hover:border-[#137333] hover:text-[#137333] cursor-pointer"
                    >
                      Résolu
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL CRÉATION ORGANISATION */}
      {modalCreation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={soumettreCreationOrg} className="w-full max-w-lg rounded-2xl border border-[#DADCE0] bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#E8EAED] pb-3">
              <h3 className="text-base font-bold text-[#202124]">Nouvelle organisation client</h3>
              <button type="button" onClick={() => setModalCreation(false)} className="text-[#5F6368] hover:text-[#202124] font-bold text-lg">&times;</button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#3C4043] mb-1">Nom de l&apos;organisation *</label>
                <input required value={creationForm.nom} onChange={(e) => setCreationForm({ ...creationForm, nom: e.target.value })} className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]" />
              </div>
              <div>
                <label className="block font-semibold text-[#3C4043] mb-1">Statut *</label>
                <select value={creationForm.etat_abonnement} onChange={(e) => setCreationForm({ ...creationForm, etat_abonnement: e.target.value })} className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]">
                  <option value="actif">Actif</option>
                  <option value="essai">Essai</option>
                  <option value="lecture_seule">Lecture seule</option>
                  <option value="suspendu">Suspendu</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#3C4043] mb-1">Limite équipes *</label>
                <input type="number" min={1} required value={creationForm.limite_equipes} onChange={(e) => setCreationForm({ ...creationForm, limite_equipes: e.target.value })} className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]" />
              </div>
              <div>
                <label className="block font-semibold text-[#3C4043] mb-1">Admin · Identifiant *</label>
                <input required value={creationForm.admin_identifiant} onChange={(e) => setCreationForm({ ...creationForm, admin_identifiant: e.target.value })} className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]" />
              </div>
              <div>
                <label className="block font-semibold text-[#3C4043] mb-1">Admin · Nom complet *</label>
                <input required value={creationForm.admin_nom} onChange={(e) => setCreationForm({ ...creationForm, admin_nom: e.target.value })} className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#3C4043] mb-1.5">Modules activés pour cette organisation *</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    { k: 'raccordement', titre: 'Raccordement FTTH', desc: 'Dossiers, Dispatching, FAT, EPI, Stock' },
                    { k: 'reseau_ftth', titre: 'GFO Maintenance Réseau', desc: 'Carte SIG, SPC/PBO, Poteaux, Câbles, Joints' },
                    { k: 'rh', titre: 'Ressources Humaines', desc: 'Contrats, Congés, Paie' },
                    { k: 'comptabilite', titre: 'Comptabilité & Finance', desc: 'Factures, Projets, Impôts, CNSS' },
                  ].map((m) => {
                    const checked = Boolean(creationForm.modules_actifs?.[m.k]);
                    return (
                      <label
                        key={m.k}
                        className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer transition ${
                          checked ? 'border-[#0284C7] bg-sky-50/70' : 'border-[#DADCE0] bg-white hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 accent-[#0284C7]"
                          checked={checked}
                          onChange={(e) =>
                            setCreationForm({
                              ...creationForm,
                              modules_actifs: { ...(creationForm.modules_actifs || {}), [m.k]: e.target.checked },
                            })
                          }
                        />
                        <div>
                          <div className="font-bold text-xs text-[#202124]">{m.titre}</div>
                          <div className="text-[11px] text-[#5F6368]">{m.desc}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#3C4043] mb-1">Admin · Mot de passe initial *</label>
                <input type="text" required minLength={4} value={creationForm.admin_password} onChange={(e) => setCreationForm({ ...creationForm, admin_password: e.target.value })} className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]" placeholder="Minimum 4 caractères" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalCreation(false)} className="rounded-lg border border-[#DADCE0] px-4 py-2 text-xs font-semibold text-[#3C4043]">Annuler</button>
              <button type="submit" disabled={creationEnvoi} className="rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50">
                {creationEnvoi ? 'Création...' : 'Créer l\'organisation'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL ÉDITION ORGANISATION + RÉINIT CODE ADMIN */}
      {modalEditEnt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={soumettreEditEnt} className="w-full max-w-lg rounded-2xl border border-[#DADCE0] bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#E8EAED] pb-3">
              <h3 className="text-base font-bold text-[#202124]">Paramètres · {modalEditEnt.nom}</h3>
              <button type="button" onClick={() => setModalEditEnt(null)} className="text-[#5F6368] hover:text-[#202124] font-bold text-lg">&times;</button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#3C4043] mb-1">Nom de l&apos;organisation</label>
                <input required value={editEntForm.nom} onChange={(e) => setEditEntForm({ ...editEntForm, nom: e.target.value })} className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]" />
              </div>
              <div>
                <label className="block font-semibold text-[#3C4043] mb-1">Statut abonnement</label>
                <select value={editEntForm.etat_abonnement} onChange={(e) => setEditEntForm({ ...editEntForm, etat_abonnement: e.target.value })} className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]">
                  <option value="actif">Actif</option>
                  <option value="essai">Essai</option>
                  <option value="lecture_seule">Lecture seule</option>
                  <option value="suspendu">Suspendu</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#3C4043] mb-1">Échéance</label>
                <input type="date" value={editEntForm.fin_abonnement} onChange={(e) => setEditEntForm({ ...editEntForm, fin_abonnement: e.target.value })} className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]" />
              </div>
              <div>
                <label className="block font-semibold text-[#3C4043] mb-1">Quota équipes max</label>
                <input type="number" min={1} required value={editEntForm.limite_equipes} onChange={(e) => setEditEntForm({ ...editEntForm, limite_equipes: e.target.value })} className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]" />
              </div>
              <div className="flex items-center gap-2 pt-5">
                <input id="epi_ob" type="checkbox" checked={editEntForm.epi_obligatoire} onChange={(e) => setEditEntForm({ ...editEntForm, epi_obligatoire: e.target.checked })} />
                <label htmlFor="epi_ob" className="font-semibold text-[#3C4043]">EPI matin obligatoire</label>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#3C4043] mb-1.5">Modules activés pour cette organisation</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    { k: 'raccordement', titre: 'Raccordement FTTH', desc: 'Dossiers, Dispatching, FAT, EPI, Stock' },
                    { k: 'reseau_ftth', titre: 'GFO Maintenance Réseau', desc: 'Carte SIG, SPC/PBO, Poteaux, Câbles, Joints' },
                    { k: 'rh', titre: 'Ressources Humaines', desc: 'Contrats, Congés, Paie' },
                    { k: 'comptabilite', titre: 'Comptabilité & Finance', desc: 'Factures, Projets, Impôts, CNSS' },
                  ].map((m) => {
                    const checked = Boolean(editEntForm.modules_actifs?.[m.k]);
                    return (
                      <label
                        key={m.k}
                        className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer transition ${
                          checked ? 'border-[#0284C7] bg-sky-50/70' : 'border-[#DADCE0] bg-white hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 accent-[#0284C7]"
                          checked={checked}
                          onChange={(e) =>
                            setEditEntForm({
                              ...editEntForm,
                              modules_actifs: { ...(editEntForm.modules_actifs || {}), [m.k]: e.target.checked },
                            })
                          }
                        />
                        <div>
                          <div className="font-bold text-xs text-[#202124]">{m.titre}</div>
                          <div className="text-[11px] text-[#5F6368]">{m.desc}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#3C4043] mb-1">Nouveau code / mot de passe Administrateur (optionnel)</label>
                <input type="text" value={editEntForm.admin_password} onChange={(e) => setEditEntForm({ ...editEntForm, admin_password: e.target.value })} placeholder="Laisser vide pour ne pas modifier" className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm outline-none focus:border-[#0284C7]" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalEditEnt(null)} className="rounded-lg border border-[#DADCE0] px-4 py-2 text-xs font-semibold text-[#3C4043]">Annuler</button>
              <button type="submit" disabled={editEntEnvoi} className="rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50">
                {editEntEnvoi ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}


function ListeSentinelle({ texte, erreur }) {
  const brut = String(texte || '')
    .replace(/\*\*/g, '')
    .replace(/([.:;!?)])\s+(?=\d{1,2}[.)]\s+\S)/g, '$1\n')
    .replace(/:\s+(?=-\s+\S)/g, ':\n');
  const blocs = [];
  let cur = null;
  brut.split('\n').forEach((ligne) => {
    const l = ligne.trim();
    if (!l) { cur = null; return; }
    const num = l.match(/^(\d{1,2})[.)]\s+(.*)$/);
    const puce = l.match(/^[-\u2022*]\s+(.*)$/);
    if (num || puce) {
      const type = num ? 'ol' : 'ul';
      if (!cur || cur.type !== type) { cur = { type, items: [] }; blocs.push(cur); }
      cur.items.push({ n: num ? num[1] : null, t: num ? num[2] : puce[1] });
    } else {
      cur = null;
      blocs.push({ type: 'p', t: l });
    }
  });
  return (
    <div className={`space-y-2 text-xs leading-relaxed ${erreur ? 'font-semibold text-rose-700' : 'text-slate-800'}`}>
      {blocs.map((b, i) =>
        b.type === 'p' ? (
          <p key={i}>{b.t}</p>
        ) : (
          <ul key={i} className="space-y-1.5">
            {b.items.map((it, j) => (
              <li key={j} className="flex gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5">
                <span className={`shrink-0 font-extrabold ${b.type === 'ol' ? 'text-[#0284C7]' : 'text-[#142D4E]'}`}>
                  {b.type === 'ol' ? `${it.n}.` : '\u2022'}
                </span>
                <span className="min-w-0 break-words">{it.t}</span>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
