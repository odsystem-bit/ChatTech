import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { ApiErreur } from '../api.js';

export default function PlateformeLogin() {
  const { loginPlateforme } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ identifiant: '', password: '' });
  const [showPwd, setShowPwd] = useState(false);
  const [erreur, setErreur] = useState(null);
  const [chargement, setChargement] = useState(false);

  async function connecter(identifiant, password) {
    setErreur(null);
    setChargement(true);
    try {
      await loginPlateforme(identifiant.trim(), password.trim());
      navigate('/superadmin', { replace: true });
    } catch (err) {
      setErreur(err instanceof ApiErreur && err.statut === 401
        ? 'Accès refusé : identifiant ou mot de passe Super Administrateur invalide.'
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
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F8F9FA] px-4 py-8 text-[#202124]">
      <div className="w-full max-w-[440px]">
        <form
          onSubmit={soumettre}
          className="rounded-2xl border border-[#DADCE0] bg-white px-8 py-9 shadow-sm space-y-6"
        >
          <div className="text-center space-y-2">
            <div className="inline-flex items-center justify-center gap-2 rounded-full border border-[#D2E3FC] bg-[#E8F0FE] px-3 py-1 text-[11px] font-bold tracking-wide text-[#1967D2]">
              <span className="h-2 w-2 rounded-full bg-[#1A73E8]" />
              ChapTech Admin Console
            </div>

            <div className="flex items-center justify-center gap-2.5 pt-2">
              <img
                src="/images/logo_chaptech.png"
                alt="ChapTech"
                className="h-9 w-9 rounded-lg object-contain border border-slate-200"
              />
              <h1 className="text-2xl font-bold tracking-tight text-[#202124]">
                Super <span className="text-[#1A73E8]">Admin</span>
              </h1>
            </div>

            <p className="text-xs text-[#5F6368]">
              Connectez-vous avec votre compte administrateur plateforme pour gérer les organisations, utilisateurs et sécurité.
            </p>
          </div>

          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#3C4043]">
                Identifiant Super Administrateur
              </label>
              <input
                type="text"
                required
                autoFocus
                placeholder="ex. superadmin"
                value={form.identifiant}
                onChange={(e) => setForm({ ...form, identifiant: e.target.value })}
                className="w-full rounded-lg border border-[#DADCE0] bg-white px-3.5 py-2.5 text-sm text-[#202124] placeholder-[#80868B] outline-none transition focus:border-[#1A73E8] focus:ring-2 focus:ring-[#1A73E8]/20"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#3C4043]">
                Mot de passe maître
              </label>
              <div className="flex items-center rounded-lg border border-[#DADCE0] bg-white px-3.5 focus-within:border-[#1A73E8] focus-within:ring-2 focus-within:ring-[#1A73E8]/20 transition">
                <input
                  type={showPwd ? 'text' : 'password'}
                  required
                  placeholder="••••••••••••"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full bg-transparent py-2.5 text-sm text-[#202124] placeholder-[#80868B] outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="ml-2 text-xs font-semibold text-[#1A73E8] hover:underline shrink-0 cursor-pointer"
                >
                  {showPwd ? 'Masquer' : 'Afficher'}
                </button>
              </div>
            </div>
          </div>

          {erreur && (
            <div className="rounded-lg border border-[#F6AEA9] bg-[#FCE8E6] px-3.5 py-2.5 text-xs font-medium text-[#C5221F]">
              {erreur}
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <Link
              to="/login"
              className="text-xs font-semibold text-[#1A73E8] hover:underline"
            >
              Console Entreprise &rarr;
            </Link>

            <button
              type="submit"
              disabled={chargement}
              className="rounded-lg bg-[#1A73E8] px-6 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1765CC] disabled:opacity-50 cursor-pointer"
            >
              {chargement ? 'Connexion…' : 'Connexion'}
            </button>
          </div>
        </form>

        <p className="mt-5 text-center text-[11px] text-[#5F6368]">
          ChapTech SaaS Infrastructure · Administration Centrale Multi-Organisations
        </p>
      </div>
    </div>
  );
}
