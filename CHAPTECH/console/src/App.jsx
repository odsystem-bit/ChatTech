import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import PortailAbonne from './pages/PortailAbonne.jsx';

const Abonnements = lazy(() => import('./pages/Abonnements.jsx'));
const Articles = lazy(() => import('./pages/Articles.jsx'));
const Audit = lazy(() => import('./pages/Audit.jsx'));
const Cartographie = lazy(() => import('./pages/Cartographie.jsx'));
const Comptes = lazy(() => import('./pages/Comptes.jsx'));
const Dispatching = lazy(() => import('./pages/Dispatching.jsx'));
const Dossiers = lazy(() => import('./pages/Dossiers.jsx'));
const Entreprises = lazy(() => import('./pages/Entreprises.jsx'));
const Epi = lazy(() => import('./pages/Epi.jsx'));
const Equipes = lazy(() => import('./pages/Equipes.jsx'));
const Interventions = lazy(() => import('./pages/Interventions.jsx'));
const LocalisationClient = lazy(() => import('./pages/LocalisationClient.jsx'));
const Fats = lazy(() => import('./pages/Fats.jsx'));
const Fiches = lazy(() => import('./pages/Fiches.jsx'));
const Messagerie = lazy(() => import('./pages/Messagerie.jsx'));
const PlateformeLogin = lazy(() => import('./pages/PlateformeLogin.jsx'));
const Poteaux = lazy(() => import('./pages/Poteaux.jsx'));
const ReseauFtth = lazy(() => import('./pages/ReseauFtth.jsx'));
const Rh = lazy(() => import('./pages/Rh.jsx'));
const SavAbonne = lazy(() => import('./pages/SavAbonne.jsx'));
const Comptabilite = lazy(() => import('./pages/Comptabilite.jsx'));
const Stock = lazy(() => import('./pages/Stock.jsx'));
const SuperAdminDashboard = lazy(() => import('./pages/SuperAdminDashboard.jsx'));
const Supervision = lazy(() => import('./pages/Supervision.jsx'));
const Villes = lazy(() => import('./pages/Villes.jsx'));

function Protege({ roles, moduleRequis, children }) {
  const { connecte, compte } = useAuth();
  const location = useLocation();

  if (!connecte || !compte?.role) {
    return <Navigate to="/login" replace state={{ depuis: location.pathname }} />;
  }
  if (roles && !roles.includes(compte.role)) {
    return <Navigate to="/" replace />;
  }
  if (moduleRequis && compte.role !== 'super_admin') {
    const mods = compte.modules_actifs || compte.entreprise?.modules_actifs || {};
    if (moduleRequis === 'raccordement' && mods.raccordement === false) {
      return <Navigate to={mods.reseau_ftth ? '/reseau-ftth' : '/messagerie'} replace />;
    }
    if (moduleRequis !== 'raccordement' && !mods[moduleRequis]) {
      return <Navigate to="/" replace />;
    }
  }
  return children;
}

const ACCUEIL = {
  super_admin: '/superadmin',
  conformite: '/conformite',
  coordonnateur: '/supervision',
  superviseur: '/supervision',
  admin: '/supervision',
  gestionnaire: '/stock',
  rh: '/rh',
  comptable: '/comptabilite',
  gfo: '/reseau-ftth',
  prestataire: '/reseau-ftth',
  logistique: '/reseau-ftth',
  moona: '/sav-abonne',
  chef: '/messagerie',
  technicien: '/messagerie',
};

function Accueil() {
  const { compte } = useAuth();
  const role = compte?.role;
  const mods = compte?.modules_actifs || {};
  if (role === 'admin' && mods.raccordement === false && mods.reseau_ftth) {
    return <Navigate to="/reseau-ftth" replace />;
  }
  const cible = (role && ACCUEIL[role]) ? ACCUEIL[role] : '/login';
  return <Navigate to={cible} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-sm text-slate-500">Chargement...</div>}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/abonne" element={<PortailAbonne />} />
        <Route path="/localisation/:token" element={<LocalisationClient />} />
        <Route path="/plateforme" element={<PlateformeLogin />} />
        <Route path="/plateforme/login" element={<PlateformeLogin />} />
        <Route path="/superadmin/login" element={<PlateformeLogin />} />
        <Route element={<Protege><Layout /></Protege>}>
          <Route path="/" element={<Accueil />} />
          <Route path="/supervision" element={
            <Protege roles={['admin', 'coordonnateur', 'superviseur', 'conformite', 'super_admin']} moduleRequis="raccordement"><Supervision /></Protege>
          } />
          <Route path="/dossiers" element={
            <Protege roles={['admin', 'coordonnateur', 'superviseur', 'conformite', 'super_admin']}><Dossiers /></Protege>
          } />
          <Route path="/cartographie" element={
            <Protege roles={['admin', 'coordonnateur', 'superviseur', 'conformite', 'super_admin']}><Cartographie /></Protege>
          } />
          <Route path="/fats" element={
            <Protege roles={['admin', 'coordonnateur', 'superviseur', 'conformite', 'super_admin']}><Fats /></Protege>
          } />
          <Route path="/fiches" element={
            <Protege roles={['admin', 'coordonnateur', 'super_admin']}><Fiches /></Protege>
          } />
          <Route path="/dispatching" element={
            <Protege roles={['admin', 'superviseur', 'coordonnateur', 'super_admin']}><Dispatching /></Protege>
          } />
          <Route path="/messagerie" element={
            <Protege roles={['admin', 'coordonnateur', 'superviseur', 'gestionnaire', 'conformite', 'rh', 'comptable', 'gfo', 'prestataire', 'logistique', 'moona', 'chef', 'technicien', 'super_admin']}><Messagerie /></Protege>
          } />
          <Route path="/reseau-ftth" element={
            <Protege roles={['admin', 'gfo', 'prestataire', 'logistique', 'coordonnateur', 'superviseur', 'super_admin']}><ReseauFtth /></Protege>
          } />
          <Route path="/sav-abonne" element={
            <Protege roles={['admin', 'coordonnateur', 'superviseur', 'moona', 'super_admin']}><SavAbonne /></Protege>
          } />
          <Route path="/rh" element={
            <Protege roles={['admin', 'rh', 'super_admin']}><Rh /></Protege>
          } />
          <Route path="/comptabilite" element={
            <Protege roles={['admin', 'comptable', 'super_admin']}><Comptabilite /></Protege>
          } />
          <Route path="/interventions" element={
            <Protege roles={['admin', 'gestionnaire', 'conformite', 'coordonnateur', 'superviseur', 'super_admin']}><Interventions /></Protege>
          } />
          <Route path="/conformite" element={
            <Protege roles={['admin', 'conformite', 'coordonnateur', 'superviseur', 'super_admin']}><Poteaux /></Protege>
          } />
          <Route path="/epi" element={
            <Protege roles={['admin', 'conformite', 'coordonnateur', 'superviseur', 'super_admin']}><Epi /></Protege>
          } />
          <Route path="/villes" element={
            <Protege roles={['admin', 'coordonnateur', 'super_admin']}><Villes /></Protege>
          } />
          <Route path="/comptes" element={
            <Protege roles={['admin', 'gfo', 'coordonnateur', 'chef', 'super_admin']}><Comptes /></Protege>
          } />
          <Route path="/equipes" element={
            <Protege roles={['admin', 'coordonnateur', 'chef', 'super_admin']}><Equipes /></Protege>
          } />
          <Route path="/articles" element={
            <Protege roles={['admin', 'gestionnaire', 'super_admin']}><Articles /></Protege>
          } />
          <Route path="/stock" element={
            <Protege roles={['admin', 'gestionnaire', 'super_admin']}><Stock /></Protege>
          } />
          <Route path="/audit" element={
            <Protege roles={['admin', 'super_admin']}><Audit /></Protege>
          } />
          <Route path="/superadmin" element={
            <Protege roles={['super_admin']}><SuperAdminDashboard /></Protege>
          } />
          <Route path="/entreprises" element={
            <Protege roles={['super_admin']}><Entreprises /></Protege>
          } />
          <Route path="/abonnements" element={
            <Protege roles={['super_admin']}><Abonnements /></Protege>
          } />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      </Suspense>
    </AuthProvider>
  );
}
