import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { ApiErreur } from '../api.js';

export default function PlateformeLogin() {
  const { loginPlateforme } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ identifiant: '', password: '' });
  const [erreur, setErreur] = useState(null);
  const [chargement, setChargement] = useState(false);

  async function connecter(identifiant, password) {
    setErreur(null);
    setChargement(true);
    try {
      await loginPlateforme(identifiant.trim(), password.trim());
      navigate('/entreprises', { replace: true });
    } catch (err) {
      setErreur(err instanceof ApiErreur && err.statut === 401
        ? 'Accès refusé : privilèges super-administrateur requis.'
        : (err?.message || 'Erreur de liaison avec le serveur maître.'));
    } finally {
      setChargement(false);
    }
  }

  async function soumettre(e) {
    e.preventDefault();
    await connecter(form.identifiant, form.password);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-8 text-slate-100 selection:bg-indigo-500 selection:text-white">
      {/* Background glow effects */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[600px] h-[400px] bg-gradient-to-b from-indigo-600/20 via-purple-600/10 to-transparent blur-3xl opacity-60"></div>
      </div>

      <div className="relative w-full max-w-md space-y-6">
        <form
          onSubmit={soumettre}
          className="rounded-2xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl backdrop-blur-xl space-y-5"
        >
          <div className="text-center mb-6">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-indigo-500/10 text-indigo-400 mb-3.5 border border-indigo-500/20 shadow-inner">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="2" width="20" height="8" rx="2" ry="2"/>
                <rect x="2" y="14" width="20" height="8" rx="2" ry="2"/>
                <line x1="6" y1="6" x2="6.01" y2="6"/>
                <line x1="6" y1="18" x2="6.01" y2="18"/>
              </svg>
            </div>
            <div className="inline-block px-2.5 py-0.5 mb-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 text-[11px] font-bold tracking-wider uppercase text-indigo-300">
              Console Maître Multi-Tenant
            </div>
            <h1 className="text-2xl font-black tracking-tight text-white">CHAPTECH SaaS</h1>
            <p className="mt-1 text-xs text-slate-400 font-medium">Administration Centrale & Gestion des Tenants</p>
          </div>

          <div>
            <label className="block mb-1.5 text-xs font-semibold text-slate-300 uppercase tracking-wider">
              Identifiant Super-Admin
            </label>
            <input
              type="text"
              required
              autoFocus
              placeholder="Identifiant administrateur plateforme"
              value={form.identifiant}
              onChange={(e) => setForm({ ...form, identifiant: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2.5 text-white placeholder-slate-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 shadow-inner text-sm"
            />
          </div>

          <div>
            <label className="block mb-1.5 text-xs font-semibold text-slate-300 uppercase tracking-wider">
              Mot de passe maître
            </label>
            <input
              type="password"
              required
              placeholder="••••••••••••"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2.5 text-white placeholder-slate-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 shadow-inner text-sm"
            />
          </div>

          {erreur && (
            <div className="text-xs font-medium text-rose-300 bg-rose-950/60 border border-rose-800/80 rounded-lg p-3 text-center">
              {erreur}
            </div>
          )}

          <button
            type="submit"
            disabled={chargement}
            className="w-full rounded-lg bg-gradient-to-r from-indigo-600 to-indigo-500 py-2.5 font-semibold text-white hover:from-indigo-500 hover:to-indigo-400 transition shadow-lg shadow-indigo-600/25 disabled:opacity-50 text-sm cursor-pointer"
          >
            {chargement ? 'Authentification en cours…' : 'Connexion à la Plateforme'}
          </button>

          <div className="pt-4 border-t border-slate-800 text-center">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-200 transition"
            >
              <span>&larr;</span>
              <span>Retour à la console Entreprise</span>
            </Link>
          </div>
        </form>

        <p className="text-center text-[11px] text-slate-500">
          Système sécurisé à étanchéité multi-tenant strict (§1 PLAN.md)
        </p>
      </div>
    </div>
  );
}
