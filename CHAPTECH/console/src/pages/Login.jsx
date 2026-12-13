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
    <div className="relative min-h-screen w-full flex items-center justify-center p-4 md:p-8 overflow-hidden select-none bg-[#08182B]">
      {/* Background Image raccordement terrain */}
      <div 
        className="absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: `url('/images/login_bg.jpg')` }}
      />
      {/* Dark overlay cinématique */}
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/40 via-[#08182B]/80 to-[#08182B]/95" />

      {/* Main Container */}
      <div className="relative z-10 w-full max-w-[400px]">
        {/* Logo CHAPTECH Officiel */}
        <div className="text-center mb-6">
          <div className="inline-block w-20 h-20 rounded-2xl overflow-hidden shadow-2xl shadow-cyan-500/30 mb-3 ring-2 ring-white/10">
            <img 
              src="/images/logo_chaptech.png" 
              alt="CHAPTECH" 
              className="w-full h-full object-cover"
            />
          </div>
          <h1 className="text-3xl font-black tracking-wider flex items-center justify-center gap-1">
            <span className="text-white">CHAP</span>
            <span className="text-[#00B4FF]">TECH</span>
          </h1>
        </div>

        {/* Card Pro (Style PayPal / Facebook / Gmail) */}
        <div className="rounded-2xl bg-white p-7 shadow-2xl shadow-slate-950/60 border border-slate-100">
          {erreur && (
            <div className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">
              {erreur}
            </div>
          )}

          <form onSubmit={soumettre} className="space-y-4">
            <div>
              <div className="flex items-center h-12 rounded-xl border border-slate-300 bg-slate-50 px-3.5 focus-within:border-[#0072CE] focus-within:ring-2 focus-within:ring-[#0072CE]/20 transition-all">
                <svg className="w-5 h-5 text-slate-400 mr-2.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
                <input
                  type="text"
                  required
                  placeholder="Identifiant"
                  value={form.identifiant}
                  onChange={(e) => setForm({ ...form, identifiant: e.target.value })}
                  className="w-full bg-transparent text-sm font-medium text-slate-900 outline-none placeholder:text-slate-400"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center h-12 rounded-xl border border-slate-300 bg-slate-50 px-3.5 focus-within:border-[#0072CE] focus-within:ring-2 focus-within:ring-[#0072CE]/20 transition-all">
                <svg className="w-5 h-5 text-slate-400 mr-2.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                </svg>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  placeholder="Mot de passe"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full bg-transparent text-sm font-medium text-slate-900 outline-none placeholder:text-slate-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors ml-2"
                >
                  {showPassword ? 'Masquer' : 'Afficher'}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={chargement}
              className="w-full h-12 rounded-xl bg-[#0072CE] hover:bg-[#005fb0] active:scale-[0.99] text-white text-sm font-semibold shadow-lg shadow-[#0072CE]/25 transition-all flex items-center justify-center disabled:opacity-50"
            >
              {chargement ? (
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                'Se connecter'
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
