import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../auth.jsx';

const NAV_SUPER_ADMIN = [
  { vers: '/superadmin', label: 'Tour de Contrôle Globale' },
  { vers: '/entreprises', label: 'Entreprises Clientes (Tenants)' },
  { vers: '/abonnements', label: 'Abonnements & Moneroo' },
  { vers: '/audit', label: 'Télémétrie & Audit Global' },
];

const NAV_EXPLOITATION = [
  { vers: '/supervision', label: 'Supervision', roles: ['admin', 'coordonnateur', 'superviseur', 'super_admin'] },
  { vers: '/dossiers', label: 'Dossiers du jour', roles: ['admin', 'coordonnateur', 'superviseur', 'super_admin'] },
  { vers: '/cartographie', label: 'Cartographie SIG', roles: ['admin', 'coordonnateur', 'superviseur', 'super_admin'] },
  { vers: '/dispatching', label: 'Dispatching', roles: ['admin', 'superviseur', 'coordonnateur', 'super_admin'] },
  { vers: '/messagerie', label: 'ChatTech', roles: ['admin', 'coordonnateur', 'superviseur', 'gestionnaire', 'conformite', 'chef', 'technicien', 'super_admin'] },
  { vers: '/interventions', label: 'Interventions', roles: ['admin', 'gestionnaire', 'conformite', 'coordonnateur', 'superviseur', 'super_admin'] },
  { vers: '/conformite', label: 'Poteaux & Conformité', roles: ['admin', 'conformite', 'super_admin'] },
  { vers: '/epi', label: 'EPI du jour', roles: ['admin', 'conformite', 'super_admin'] },
  { vers: '/stock', label: 'Stock', roles: ['admin', 'gestionnaire', 'super_admin'] },
  { vers: '/articles', label: 'Articles', roles: ['admin', 'gestionnaire', 'super_admin'] },
  { vers: '/villes', label: 'Villes', roles: ['admin', 'super_admin'] },
  { vers: '/equipes', label: 'Équipes', roles: ['admin', 'super_admin'] },
  { vers: '/comptes', label: 'Comptes', roles: ['admin', 'super_admin'] },
  { vers: '/audit', label: 'Audit & Sécurité', roles: ['admin'] },
];

export default function Layout() {
  const { compte, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const estPleinEcran = location.pathname === '/cartographie';

  if (!compte || !compte.role) {
    return <Navigate to="/login" replace />;
  }

  const isSuperAdmin = compte.role === 'super_admin';
  const liensExploitation = NAV_EXPLOITATION.filter((l) => Array.isArray(l.roles) && l.roles.includes(compte.role));

  async function seDeconnecter() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <aside className="flex w-64 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4 bg-slate-50/50">
          <p className="font-black text-slate-900 tracking-tight text-base flex items-center gap-2">
            <span>CHAPTECH</span>
            {isSuperAdmin && (
              <span className="text-[10px] bg-indigo-100 text-indigo-800 font-extrabold px-1.5 py-0.5 rounded">
                Super Admin
              </span>
            )}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 font-medium truncate">
            {compte.nom} · <span className="capitalize text-sky-600 font-semibold">{compte.role}</span>
          </p>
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
              <div className="my-3 border-t border-slate-200" />
              <p className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Vue Chantiers Clients
              </p>
            </div>
          )}

          {/* Section Exploitation */}
          {liensExploitation.map((l) => (
            <NavLink
              key={l.vers}
              to={l.vers}
              className={({ isActive }) =>
                `block rounded-lg px-3.5 py-2 text-sm transition-colors ${
                  isActive
                    ? 'bg-sky-50 text-sky-700 font-semibold border-l-4 border-sky-600'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                }`
              }
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="p-3 border-t border-slate-100">
          <button
            onClick={seDeconnecter}
            className="w-full rounded-lg border border-slate-200 bg-white py-2 text-sm text-slate-600 hover:bg-slate-50 hover:text-red-600 hover:border-red-200 font-medium transition-colors"
          >
            Déconnexion
          </button>
        </div>
      </aside>
      <main className={`flex-1 overflow-y-auto ${estPleinEcran ? 'p-0 overflow-hidden' : 'p-8 bg-slate-50'}`}>
        <Outlet />
      </main>
    </div>
  );
}
