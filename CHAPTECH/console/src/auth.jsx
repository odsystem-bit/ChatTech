import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, authStore } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [compte, setCompte] = useState(authStore.compte);

  // Synchronise automatiquement les modules_actifs et le profil depuis /auth/me au chargement
  useEffect(() => {
    let actif = true;
    if (!authStore.token || !compte || compte.role === 'super_admin') return;
    api.get('/auth/me')
      .then((fresh) => {
        if (!actif || !fresh || !fresh.role) return;
        const merged = { ...compte, ...fresh };
        authStore.save(authStore.token, merged);
        setCompte(merged);
      })
      .catch(() => {});
    return () => { actif = false; };
  }, [compte?.id]);

  const valeur = useMemo(() => ({
    compte,
    connecte: !!compte,
    async login(identifiant, password) {
      const data = await api.login(identifiant, password);
      authStore.save(data.token, data.compte);
      setCompte(data.compte);
      return data.compte;
    },
    async loginPlateforme(identifiant, password) {
      const data = await api.loginPlateforme(identifiant, password);
      authStore.save(data.token, data.compte);
      setCompte(data.compte);
      return data.compte;
    },
    async impersonateEntreprise(entrepriseId) {
      authStore.backupSuperAdmin();
      const data = await api.post(`/superadmin/entreprises/${entrepriseId}/impersonate`, {});
      authStore.save(data.token, data.compte);
      setCompte(data.compte);
      return data.compte;
    },
    retourSuperAdmin() {
      const sa = authStore.restoreSuperAdmin();
      if (sa) {
        setCompte(sa);
      }
      return sa;
    },
    async logout() {
      try { await api.logout(); } catch { /* jeton déjà mort : pas grave */ }
      authStore.clear();
      setCompte(null);
    },
  }), [compte]);

  return <AuthContext.Provider value={valeur}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
