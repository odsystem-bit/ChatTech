import { useState, useEffect, useRef } from 'react';
import { NavLink, Outlet, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { api, authStore } from '../api.js';
import ChapIaCopilot from './ChapIaCopilot.jsx';

let sharedAudioCtx = null;
let lastBeepAt = 0;

function jouerBipNotification() {
  try {
    const nowMs = Date.now();
    if (nowMs - lastBeepAt < 2000) return;
    lastBeepAt = nowMs;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
    if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume().catch(() => {});
    const t0 = sharedAudioCtx.currentTime;
    // Double carillon clair et audible pour les messages et alertes
    const notes = [
      { freq: 784, start: 0, dur: 0.14 },
      { freq: 1046.5, start: 0.15, dur: 0.22 },
    ];
    notes.forEach(({ freq, start, dur }) => {
      const osc = sharedAudioCtx.createOscillator();
      const gain = sharedAudioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0 + start);
      gain.gain.setValueAtTime(0.22, t0 + start);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + start + dur);
      osc.connect(gain);
      gain.connect(sharedAudioCtx.destination);
      osc.start(t0 + start);
      osc.stop(t0 + start + dur + 0.02);
    });
  } catch {}
}

if (typeof window !== 'undefined') {
  const unlockAudioOnce = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx && !sharedAudioCtx) sharedAudioCtx = new AudioCtx();
      if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
        sharedAudioCtx.resume().catch(() => {});
      }
    } catch {}
  };
  window.addEventListener('click', unlockAudioOnce, { passive: true });
  window.addEventListener('keydown', unlockAudioOnce, { passive: true });
}

const NAV_SUPER_ADMIN = [
  { vers: '/superadmin', label: 'Tableau de bord' },
  { vers: '/entreprises', label: 'Organisations' },
  { vers: '/abonnements', label: 'Facturation' },
  { vers: '/audit', label: 'Journal d\'audit' },
];

const NAV_SECTIONS = [
  {
    titre: 'Centre de Contrôle GFO',
    items: [
      { vers: '/reseau-ftth?tab=carte', label: 'Carte SIG & 3D', roles: ['admin', 'gfo', 'prestataire', 'logistique', 'coordonnateur', 'superviseur', 'super_admin'], module: 'reseau_ftth' },
      { vers: '/reseau-ftth?tab=plan', label: 'Boîtiers & Soudures', roles: ['admin', 'gfo', 'coordonnateur', 'superviseur', 'super_admin'], module: 'reseau_ftth' },
      { vers: '/reseau-ftth?tab=tickets', label: 'Tickets Maintenance', roles: ['admin', 'gfo', 'prestataire', 'logistique', 'coordonnateur', 'superviseur', 'super_admin'], module: 'reseau_ftth' },
      { vers: '/reseau-ftth?tab=stock', label: 'Stock Tampon', roles: ['admin', 'gfo', 'prestataire', 'logistique', 'super_admin'], module: 'reseau_ftth' },
      { vers: '/reseau-ftth?tab=direction', label: 'Direction & SLA', roles: ['admin', 'gfo', 'super_admin'], module: 'reseau_ftth' },
      { vers: '/reseau-ftth?tab=alertes', label: 'Alertes & Import QGIS', roles: ['admin', 'gfo', 'logistique', 'super_admin'], module: 'reseau_ftth' },
    ],
  },
  {
    titre: 'Opérations Raccordement',
    items: [
      { vers: '/supervision', label: 'Supervision', roles: ['admin', 'coordonnateur', 'superviseur', 'conformite', 'super_admin'], module: 'raccordement' },
      { vers: '/dossiers', label: 'Dossiers du jour', roles: ['admin', 'coordonnateur', 'superviseur', 'conformite', 'super_admin'], module: 'raccordement' },
      { vers: '/dispatching', label: 'Dispatching', roles: ['admin', 'superviseur', 'coordonnateur', 'super_admin'], module: 'raccordement' },
      { vers: '/interventions', label: 'Interventions', roles: ['admin', 'gestionnaire', 'conformite', 'coordonnateur', 'superviseur', 'super_admin'], module: 'raccordement' },
      { vers: '/sav-abonne', label: 'SAV Abonnés', roles: ['admin', 'coordonnateur', 'superviseur', 'moona', 'super_admin'], module: 'raccordement' },
    ],
  },
  {
    titre: 'Communication',
    items: [
      { vers: '/messagerie', label: 'ChatTech', roles: ['admin', 'coordonnateur', 'superviseur', 'gestionnaire', 'conformite', 'rh', 'comptable', 'gfo', 'prestataire', 'logistique', 'moona', 'chef', 'technicien', 'super_admin'] },
    ],
  },
  {
    titre: 'Terrain Raccordement',
    items: [
      { vers: '/cartographie', label: 'Cartographie SIG', roles: ['admin', 'coordonnateur', 'superviseur', 'conformite', 'super_admin'], module: 'raccordement' },
      { vers: '/fats', label: 'Référentiel FAT', roles: ['admin', 'coordonnateur', 'superviseur', 'conformite', 'super_admin'], module: 'raccordement' },
      { vers: '/conformite', label: 'Poteaux & Conformité', roles: ['admin', 'conformite', 'coordonnateur', 'superviseur', 'super_admin'], module: 'raccordement' },
      { vers: '/epi', label: 'Contrôle EPI', roles: ['admin', 'conformite', 'coordonnateur', 'superviseur', 'super_admin'], module: 'raccordement' },
      { vers: '/fiches', label: 'Fiches techniques', roles: ['admin', 'coordonnateur', 'super_admin'], module: 'raccordement' },
    ],
  },
  {
    titre: 'Logistique & Matériel',
    items: [
      { vers: '/stock', label: 'Stock & Équipes', roles: ['admin', 'gestionnaire', 'super_admin'], module: 'raccordement' },
      { vers: '/articles', label: 'Catalogue Articles', roles: ['admin', 'gestionnaire', 'super_admin'], module: 'raccordement' },
    ],
  },
  {
    titre: 'Gestion Entreprise',
    items: [
      { vers: '/rh', label: 'Ressources Humaines', roles: ['admin', 'rh', 'super_admin'], module: 'rh' },
      { vers: '/comptabilite', label: 'Comptabilité & Finance', roles: ['admin', 'comptable', 'super_admin'], module: 'comptabilite' },
    ],
  },
  {
    titre: 'Administration',
    items: [
      { vers: '/equipes', label: 'Équipes', roles: ['admin', 'coordonnateur', 'chef', 'super_admin'], module: 'raccordement' },
      { vers: '/villes', label: 'Villes & Dépôts', roles: ['admin', 'coordonnateur', 'super_admin'], module: 'raccordement' },
      { vers: '/comptes', label: 'Comptes d\'accès', roles: ['admin', 'gfo', 'coordonnateur', 'chef', 'super_admin'] },
      { vers: '/audit', label: 'Journal système', roles: ['admin'] },
    ],
  },
];

export default function Layout() {
  const { compte, logout, retourSuperAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const enInspectionSuperAdmin = authStore.hasBackupSuperAdmin;
  const [menuOuvert, setMenuOuvert] = useState(false);
  const [unreadChat, setUnreadChat] = useState(0);
  const [pendingStockCount, setPendingStockCount] = useState(0);
  const [toastNotif, setToastNotif] = useState(null);
  const lastUnreadRef = useRef(null);
  const lastConvMaxMsgRef = useRef({});
  const lastNonTraiteRef = useRef(null);
  const lastTermineRef = useRef(null);
  const lastStockSoumiseRef = useRef(null);
  const lastStockContesteeRef = useRef(null);
  const isPollingRef = useRef(false);
  const estPleinEcran = location.pathname === '/cartographie';

  useEffect(() => {
    setMenuOuvert(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!toastNotif) return;
    const t = setTimeout(() => setToastNotif(null), 8000);
    return () => clearTimeout(t);
  }, [toastNotif]);

  useEffect(() => {
    if (!compte || !compte.role) return;
    // Le Super Admin sur sa console plateforme ne doit jamais poller les endpoints tenant (évite les 401/403)
    if (compte.role === 'super_admin' && !enInspectionSuperAdmin) return;
    let actif = true;
    const aRaccordement = compte.modules_actifs?.raccordement !== false && !location.pathname.startsWith('/reseau-ftth');
    const estSupervision = aRaccordement && ['admin', 'coordonnateur', 'superviseur', 'super_admin'].includes(compte.role);
    const estLogistique = aRaccordement && ['admin', 'gestionnaire', 'super_admin'].includes(compte.role);

    async function verifierAlertes() {
      if (isPollingRef.current) return;
      isPollingRef.current = true;
      try {
        try {
          const convs = await api.get('/messagerie/conversations');
          if (!actif) return;
          const convList = Array.isArray(convs) ? convs : [];
          const total = convList.reduce((s, c) => s + (Number(c.non_lus_count) || 0), 0);
          setUnreadChat(total);

          // Détecter précisément tout nouveau message entrant dans n'importe quel canal ou discussion privée
          let nouvelleConvAlerte = null;
          const dejaInitialise = Object.keys(lastConvMaxMsgRef.current).length > 0 || lastUnreadRef.current !== null;
          for (const c of convList) {
            const msgId = Number(c.dernier_message_id) || 0;
            const prevId = lastConvMaxMsgRef.current[c.id] ?? msgId;
            if (dejaInitialise && msgId > prevId && (Number(c.non_lus_count) || 0) > 0) {
              nouvelleConvAlerte = c;
            }
            lastConvMaxMsgRef.current[c.id] = msgId;
          }

          const surAutrePageOuOngletCache = location.pathname !== '/messagerie' || document.hidden;
          if (nouvelleConvAlerte || (lastUnreadRef.current !== null && total > lastUnreadRef.current && surAutrePageOuOngletCache)) {
            const cibleConv = nouvelleConvAlerte || convList.find((c) => (Number(c.non_lus_count) || 0) > 0);
            const titreCanal = cibleConv?.titre || 'ChatTech';
            const apercu = cibleConv?.dernier_message_contenu || 'Nouveau message reçu dans la messagerie.';
            jouerBipNotification();
            if (location.pathname !== '/messagerie' || nouvelleConvAlerte) {
              setToastNotif({
                titre: titreCanal,
                corps: apercu,
                lien: '/messagerie',
                ton: 'chat',
              });
            }
            if ('Notification' in window && Notification.permission === 'granted') {
              try {
                new Notification(`ChapTech : ${titreCanal}`, { body: apercu });
              } catch {}
            }
          }
          lastUnreadRef.current = total;
        } catch {}

        if (estSupervision) {
          try {
            const res = await api.get('/dossiers/du-jour');
            if (!actif) return;
            const liste = Array.isArray(res?.dossiers) ? res.dossiers : (Array.isArray(res) ? res : []);
            const nonTraites = liste.filter((d) => d.statut_distribution === 'non_traite' || d.statut === 'non_traite');
            const termines = liste.filter((d) => d.statut === 'termine' || d.statut_distribution === 'termine');

            if (lastNonTraiteRef.current !== null && nonTraites.length > lastNonTraiteRef.current) {
              const dernier = nonTraites[0];
              jouerBipNotification();
              setToastNotif({
                titre: 'Dossier non traité signalé',
                corps: dernier
                  ? `${dernier.equipe?.nom || dernier.chef_nom || 'Une équipe'} (${dernier.client_nom || 'Client'}) : ${dernier.motif_non_traite || 'Cause signalée'}`
                  : 'Un technicien a signalé un dossier non traité.',
                lien: '/messagerie',
                ton: 'alerte',
              });
              if ('Notification' in window && Notification.permission === 'granted') {
                new Notification('Dossier non traité', { body: dernier?.motif_non_traite || 'Signalement terrain reçu.' });
              }
            } else if (lastTermineRef.current !== null && termines.length > lastTermineRef.current) {
              const diffTerm = termines.length - lastTermineRef.current;
              const dernierT = termines[0];
              jouerBipNotification();
              setToastNotif({
                titre: diffTerm > 1 ? `${diffTerm} dossiers clôturés` : 'Dossier clôturé',
                corps: diffTerm === 1 && dernierT
                  ? `${dernierT.equipe?.nom || dernierT.chef_nom || 'Une équipe'} a terminé le dossier ${dernierT.client_nom || ''}.`
                  : `${diffTerm} intervention(s) viennent d'être clôturées sur le terrain.`,
                lien: '/interventions',
                ton: 'succes',
              });
              if ('Notification' in window && Notification.permission === 'granted') {
                new Notification('ChapTech : Dossier clôturé', { body: dernierT ? `${dernierT.client_nom || 'Client'} terminé.` : 'Intervention clôturée.' });
              }
            }
            lastNonTraiteRef.current = nonTraites.length;
            lastTermineRef.current = termines.length;
          } catch {}
        }

        if (estLogistique) {
          try {
            const stockDem = await api.get('/stock/demandes');
            if (!actif) return;
            const cpt = stockDem?.compteurs || {};
            const nbSoumises = Number(cpt.soumise) || 0;
            const nbContestees = Number(cpt.contestee) || 0;
            setPendingStockCount(nbSoumises + nbContestees);

            if (lastStockContesteeRef.current !== null && nbContestees > lastStockContesteeRef.current) {
              const derniereC = (stockDem?.demandes || []).find((d) => d.statut === 'contestee');
              jouerBipNotification();
              setToastNotif({
                titre: 'Écart de stock contesté par un Chef',
                corps: derniereC
                  ? `${derniereC.reference} (${derniereC.equipe?.nom || 'Équipe'}) : ${derniereC.motif_contestation || 'Écart constaté'}`
                  : 'Un Chef d\'équipe a refusé de signer un bordereau de dotation.',
                lien: '/stock',
                ton: 'alerte',
              });
            } else if (lastStockSoumiseRef.current !== null && nbSoumises > lastStockSoumiseRef.current) {
              const derniereS = (stockDem?.demandes || []).find((d) => d.statut === 'soumise');
              jouerBipNotification();
              setToastNotif({
                titre: 'Nouvelle demande de dotation',
                corps: derniereS
                  ? `${derniereS.equipe?.nom || 'Équipe'} (${derniereS.demandeur?.nom || 'Chef'}) : Réf ${derniereS.reference}`
                  : 'Une équipe vient de demander une dotation de matériel.',
                lien: '/stock',
                ton: 'chat',
              });
            }
            lastStockSoumiseRef.current = nbSoumises;
            lastStockContesteeRef.current = nbContestees;
          } catch {}
        }
      } finally {
        isPollingRef.current = false;
      }
    }

    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    verifierAlertes();
    const timer = setInterval(verifierAlertes, 6000);
    return () => { actif = false; clearInterval(timer); };
  }, [compte?.id, compte?.role, location.pathname]);

  if (!compte || !compte.role) {
    return <Navigate to="/login" replace />;
  }

  const isSuperAdmin = compte.role === 'super_admin';
  // Le Super Admin ne voit JAMAIS les pages terrain des clients : il passe par "Ouvrir Console" (mode inspection)
  const sectionsFiltrees = isSuperAdmin
    ? []
    : NAV_SECTIONS.map((sec) => ({
        ...sec,
        items: sec.items.filter((item) => {
          if (!Array.isArray(item.roles) || !item.roles.includes(compte.role)) return false;
          const mods = compte.modules_actifs || compte.entreprise?.modules_actifs || {};
          if (item.module === 'raccordement') {
            if (mods.raccordement === false) return false;
          } else if (item.module) {
            if (!mods[item.module]) return false;
          }
          return true;
        }),
      })).filter((sec) => sec.items.length > 0);

  async function seDeconnecter() {
    const etaitSa = isSuperAdmin;
    await logout();
    navigate(etaitSa ? '/superadmin/login' : '/login', { replace: true });
  }

  return (
    <div className="flex flex-col lg:flex-row min-h-screen lg:h-screen lg:overflow-hidden bg-slate-50 text-slate-900">
      {/* 1. Header Mobile & Tablette (< lg) */}
      <header className="lg:hidden flex items-center justify-between bg-slate-900 text-white px-4 py-3 sticky top-0 z-30 shadow-md">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMenuOuvert(!menuOuvert)}
            aria-label="Ouvrir le menu"
            className="p-2 -ml-1 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {menuOuvert ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 6h16M4 12h16M4 18h16" />
              )}
            </svg>
          </button>
          <div className="flex items-center gap-2">
            <img src="/images/logo_chaptech.png" alt="CHAPTECH" className="w-7 h-7 rounded-md object-contain" />
            <span className="font-black tracking-wider text-base">
              CHAP<span className="text-sky-400">TECH</span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs bg-slate-800 text-sky-400 font-bold px-2 py-1 rounded-full uppercase border border-slate-700">
            {compte.role}
          </span>
          <button
            onClick={seDeconnecter}
            title="Déconnexion"
            className="p-1.5 text-slate-400 hover:text-red-400 rounded-md transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
          </button>
        </div>
      </header>

      {/* 2. Backdrop sombre sur Mobile/Tablette quand le menu est ouvert */}
      {menuOuvert && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/60 backdrop-blur-xs lg:hidden transition-opacity"
          onClick={() => setMenuOuvert(false)}
        />
      )}

      {/* 3. Sidebar Responsive (Fixe sur Desktop, Drawer tactile sur Mobile/Tablette) */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 flex w-72 lg:w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-300 ease-in-out shadow-xl lg:shadow-none ${
          menuOuvert ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="border-b border-slate-200 px-5 py-4 bg-slate-50/50 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img src="/images/logo_chaptech.png" alt="Logo" className="w-8 h-8 rounded-lg object-contain shadow-sm" />
            <div>
              <p className="font-black text-slate-900 tracking-tight text-base flex items-center gap-1.5">
                <span>CHAP<span className="text-sky-600">TECH</span></span>
                {isSuperAdmin && (
                  <span className="text-[10px] bg-indigo-100 text-indigo-800 font-extrabold px-1.5 py-0.5 rounded">
                    Admin
                  </span>
                )}
              </p>
              <p className="text-[11px] text-slate-500 font-medium truncate max-w-[140px]">
                {compte.nom}
              </p>
            </div>
          </div>

          {/* Bouton fermer le drawer (mobile) */}
          <button
            onClick={() => setMenuOuvert(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <nav className="flex-1 space-y-1 p-3 overflow-y-auto">
          {/* Section Super Admin Exclusif */}
          {isSuperAdmin && (
            <div className="mb-4">
              <p className="px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-indigo-600">
                Administration Système
              </p>
              {NAV_SUPER_ADMIN.map((l) => (
                <NavLink
                  key={l.vers}
                  to={l.vers}
                  className={({ isActive }) =>
                    `block rounded-lg px-3 py-2 text-sm transition-colors ${
                      isActive
                        ? 'bg-indigo-50 text-indigo-700 font-bold border-l-4 border-indigo-600'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                    }`
                  }
                >
                  {l.label}
                </NavLink>
              ))}
            </div>
          )}

          {/* Sections Métier Structurées */}
          {sectionsFiltrees.map((sec, idx) => (
            <div key={idx} className="space-y-0.5">
              <p className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {sec.titre}
              </p>
              {sec.items.map((l) => (
                <NavLink
                  key={l.vers}
                  to={l.vers}
                  className={({ isActive }) => {
                    const actif = l.vers.includes('?')
                      ? (location.pathname + (location.search || '?tab=carte')) === l.vers
                      : isActive;
                    return `flex items-center justify-between rounded-lg px-3 py-2 text-xs transition-all ${
                      actif
                        ? 'bg-[#142D4E] text-white font-bold shadow-2xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                    }`;
                  }}
                >
                  <span className="truncate">{l.label}</span>
                  {l.vers === '/messagerie' && unreadChat > 0 && (
                    <span className="text-[10px] bg-rose-500 text-white font-bold px-1.5 py-0.2 rounded-full">
                      {unreadChat}
                    </span>
                  )}
                  {l.vers === '/stock' && pendingStockCount > 0 && (
                    <span className="text-[10px] bg-amber-500 text-white font-bold px-1.5 py-0.2 rounded-full">
                      {pendingStockCount}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-100 space-y-2">
          {['admin', 'coordonnateur', 'superviseur', 'conformite', 'gestionnaire'].includes(compte?.role) && (
            <button
              type="button"
              onClick={() => {
                setMenuOuvert(false);
                window.dispatchEvent(new CustomEvent('chap-ia:toggle'));
              }}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#142D4E] to-[#0284C7] py-2 text-xs font-extrabold text-white shadow-xs hover:opacity-95 transition-opacity cursor-pointer"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
              <span>Copilote Chap IA</span>
            </button>
          )}
          <button
            onClick={seDeconnecter}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white py-2 text-sm text-slate-600 hover:bg-red-50 hover:text-red-600 hover:border-red-200 font-medium transition-colors"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            <span>Déconnexion</span>
          </button>
        </div>
      </aside>

      {/* 4. Contenu Principal avec paddings adaptatifs */}
      <main className={`flex-1 min-h-0 overflow-y-auto ${estPleinEcran ? 'p-0 overflow-hidden' : location.pathname === '/reseau-ftth' ? 'p-2 sm:p-2.5 bg-slate-100' : location.pathname === '/messagerie' ? 'p-2 sm:p-4 lg:p-5 overflow-hidden bg-slate-50' : 'p-3 sm:p-5 lg:p-8 bg-slate-50'}`}>
        {enInspectionSuperAdmin && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D2E3FC] bg-[#E8F0FE] px-4 py-2.5 text-xs text-[#1967D2]">
            <span>
              <strong>Mode Inspection Super Admin</strong> · Vous consultez actuellement la console de <strong>{compte?.entreprise?.nom || compte?.nom}</strong>.
            </span>
            <button
              type="button"
              onClick={() => {
                retourSuperAdmin();
                navigate('/superadmin', { replace: true });
              }}
              className="rounded-lg bg-[#1A73E8] px-3 py-1 font-semibold text-white hover:bg-[#1765CC] cursor-pointer"
            >
              ← Retour Super Admin Console
            </button>
          </div>
        )}
        <Outlet />
      </main>

      {/* Copilote Chap IA : jamais pour le Super Admin (aucune donnée terrain de client) */}
      {!isSuperAdmin && <ChapIaCopilot />}

      {toastNotif && (
        <div
          onClick={() => {
            const target = toastNotif.lien || '/messagerie';
            setToastNotif(null);
            navigate(target);
          }}
          className={`fixed bottom-5 right-5 z-[9999] max-w-sm cursor-pointer rounded-xl border p-4 shadow-2xl transition-all ${
            toastNotif.ton === 'alerte'
              ? 'border-rose-300 bg-rose-50 text-rose-950'
              : toastNotif.ton === 'succes'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                : 'border-sky-300 bg-white text-slate-900'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold">{toastNotif.titre}</p>
              <p className="mt-1 text-xs opacity-90">{toastNotif.corps}</p>
              <p className="mt-1.5 text-[11px] font-semibold text-sky-700">Cliquer pour ouvrir →</p>
            </div>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setToastNotif(null); }}
              className="text-xs font-bold opacity-50 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
