import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { ApiErreur } from '../api.js';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ identifiant: '', password: '' });
  const [erreur, setErreur] = useState(null);
  const [chargement, setChargement] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function connecter(identifiant, password) {
    setErreur(null);
    setChargement(true);
    try {
      await login(identifiant.trim(), password.trim());
      const cible = location.state?.depuis ?? '/';
      navigate(cible, { replace: true });
    } catch (err) {
      setErreur(
        err instanceof ApiErreur && err.statut === 401
          ? 'Identifiants incorrects ou compte suspendu.'
          : (err?.message || 'Erreur de communication avec le serveur.')
      );
    } finally {
      setChargement(false);
    }
  }

  async function soumettre(e) {
    e.preventDefault();
    await connecter(form.identifiant, form.password);
  }

  return (
    <div className="relative min-h-screen w-full flex items-center justify-center p-4 md:p-8 overflow-hidden select-none">
      {/* Background Image avec Parallax / Cover & Dark Overlay Cinematic */}
      <div 
        className="absolute inset-0 bg-cover bg-center bg-no-repeat transform scale-105 transition-transform duration-1000 ease-out"
        style={{ backgroundImage: `url('/images/chaptech_team_hero.jpg')` }}
      />
      {/* Multi-layered Cinematic Gradient & Blur Overlay */}
      <div className="absolute inset-0 bg-gradient-to-br from-slate-950/85 via-slate-900/60 to-sky-950/70 backdrop-blur-[2px]" />
      
      {/* Subtle animated ambient glow */}
      <div className="absolute -top-32 -left-32 w-96 h-96 bg-sky-500/20 rounded-full blur-3xl pointer-events-none animate-pulse" />
      <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-cyan-400/15 rounded-full blur-3xl pointer-events-none" />

      {/* Main Glassmorphism Container */}
      <div className="relative z-10 w-full max-w-[430px]">
        {/* Card Header Pill */}
        <div className="flex justify-center mb-4">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-900/70 border border-white/15 backdrop-blur-md text-xs font-medium text-slate-200 shadow-lg">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            <span className="w-2 h-2 rounded-full bg-emerald-400 -ml-4" />
            <span>Infrastructure Fibre & Réseaux Télécoms</span>
          </div>
        </div>

        {/* Glass Card */}
        <div 
          className="rounded-3xl border border-white/40 p-7 md:p-9 shadow-2xl shadow-slate-950/60 transition-all duration-300"
          style={{ backgroundColor: 'rgba(255, 255, 255, 0.94)', backdropFilter: 'blur(24px)' }}
        >
          {/* Logo & Header */}
          <div className="text-center mb-7">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-tr from-sky-600 to-cyan-500 text-white mb-3.5 shadow-lg shadow-sky-500/30 ring-4 ring-sky-100">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
                <path d="M2 12h20" />
              </svg>
            </div>
            <h1 className="text-2xl font-black tracking-tight text-slate-900">CHAPTECH</h1>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-sky-600">
              Console de Supervision & Dispatching
            </p>
          </div>

          {/* Form */}
          <form onSubmit={soumettre} className="space-y-4">
            <div>
              <label className="block mb-1.5 text-xs font-bold text-slate-700 uppercase tracking-wider">
                Identifiant professionnel
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                </span>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="superviseur, coordonnateur..."
                  value={form.identifiant}
                  onChange={(e) => setForm({ ...form, identifiant: e.target.value })}
                  className="w-full rounded-xl border border-slate-300/80 bg-white/95 pl-10 pr-3.5 py-2.5 text-slate-900 placeholder-slate-400 text-sm font-medium outline-none transition focus:border-sky-600 focus:ring-4 focus:ring-sky-500/15 shadow-xs"
                />
              </div>
            </div>

            <div>
              <label className="block mb-1.5 text-xs font-bold text-slate-700 uppercase tracking-wider">
                Mot de passe
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                </span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  placeholder="••••••••"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full rounded-xl border border-slate-300/80 bg-white/95 pl-10 pr-10 py-2.5 text-slate-900 placeholder-slate-400 text-sm font-medium outline-none transition focus:border-sky-600 focus:ring-4 focus:ring-sky-500/15 shadow-xs"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 transition"
                >
                  {showPassword ? (
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            {erreur && (
              <div className="flex items-center gap-2 p-3 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200/80 rounded-xl">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="flex-shrink-0">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span>{erreur}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={chargement}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-600 to-cyan-600 hover:from-sky-500 hover:to-cyan-500 py-3 font-bold text-white transition-all shadow-md shadow-sky-600/30 hover:shadow-lg hover:shadow-sky-600/40 disabled:opacity-50 text-sm cursor-pointer mt-2"
            >
              {chargement ? (
                <>
                  <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  <span>Connexion en cours…</span>
                </>
              ) : (
                <>
                  <span>Accéder à la console</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="5" y1="12" x2="19" y2="12" />
                    <polyline points="12 5 19 12 12 19" />
                  </svg>
                </>
              )}
            </button>
          </form>

          {/* Security & Assurance Footer (NO SUPER ADMIN LINK) */}
          <div className="mt-6 pt-5 border-t border-slate-200/70 flex items-center justify-between text-[11px] text-slate-500 font-medium">
            <span className="flex items-center gap-1.5">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-emerald-600">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              <span>Chiffrement AES-256</span>
            </span>
            <span>Version 2.4.0 Entreprise</span>
          </div>
        </div>

        {/* Global Copyright Bottom */}
        <p className="mt-4 text-center text-xs font-medium text-slate-300 drop-shadow-md">
          &copy; {new Date().getFullYear()} CHAPTECH. Tous droits réservés.
        </p>
      </div>
    </div>
  );
}
