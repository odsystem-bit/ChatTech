// Client API CHAPTECH · Bearer token stocké en localStorage.
// Le proxy Vite renvoie /api → backend Laravel en dev.

const BASE = '/api/v1';
const CLE_TOKEN = 'chaptech.token';
const CLE_COMPTE = 'chaptech.compte';
const CLE_SA_BACKUP = 'chaptech.superadmin_backup';

export const authStore = {
  get token() {
    try {
      return localStorage.getItem(CLE_TOKEN);
    } catch {
      return null;
    }
  },
  get compte() {
    try {
      const raw = localStorage.getItem(CLE_COMPTE);
      if (!raw || raw === 'undefined' || raw === 'null') return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.role) return null;
      return parsed;
    } catch {
      return null;
    }
  },
  get hasBackupSuperAdmin() {
    try {
      return !!sessionStorage.getItem(CLE_SA_BACKUP);
    } catch {
      return false;
    }
  },
  backupSuperAdmin() {
    try {
      const t = localStorage.getItem(CLE_TOKEN);
      const c = localStorage.getItem(CLE_COMPTE);
      if (t && c) {
        sessionStorage.setItem(CLE_SA_BACKUP, JSON.stringify({ token: t, compte: JSON.parse(c) }));
      }
    } catch {}
  },
  restoreSuperAdmin() {
    try {
      const raw = sessionStorage.getItem(CLE_SA_BACKUP);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed?.token && parsed?.compte) {
        localStorage.setItem(CLE_TOKEN, parsed.token);
        localStorage.setItem(CLE_COMPTE, JSON.stringify(parsed.compte));
        sessionStorage.removeItem(CLE_SA_BACKUP);
        return parsed.compte;
      }
    } catch {}
    return null;
  },
  save(token, compte) {
    try {
      if (token) localStorage.setItem(CLE_TOKEN, token);
      if (compte) localStorage.setItem(CLE_COMPTE, JSON.stringify(compte));
    } catch (e) {
      console.warn('Erreur stockage local:', e);
    }
  },
  clear() {
    try {
      localStorage.removeItem(CLE_TOKEN);
      localStorage.removeItem(CLE_COMPTE);
      sessionStorage.removeItem(CLE_SA_BACKUP);
    } catch (e) {
      console.warn('Erreur purge local:', e);
    }
  },
};

export class ApiErreur extends Error {
  constructor(statut, corps) {
    super(corps?.message ?? corps?.erreur ?? corps?.error ?? `Erreur ${statut}`);
    this.statut = statut;
    this.corps = corps;
  }
}

async function appel(methode, chemin, corps, options = {}) {
  const token = authStore.token;
  const isFormData = typeof FormData !== 'undefined' && corps instanceof FormData;
  let reponse;
  try {
    reponse = await fetch(`${BASE}${chemin}`, {
      method: methode,
      headers: {
        Accept: 'application/json',
        ...(corps !== undefined && !isFormData ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: corps !== undefined ? (isFormData ? corps : JSON.stringify(corps)) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    // Si le serveur est inaccessible (502 / Offline)
    reponse = { status: 502, ok: false };
  }

  // Fallback automatique sur l'API PHP directe si le reverse proxy n'a pas encore mappé la route v1
  if ((reponse.status === 404 || reponse.status === 502) && chemin.startsWith('/fats')) {
    const action = chemin.includes('proches') ? 'fats_nearby' : 'fats_list';
    const query = chemin.includes('?') ? chemin.substring(chemin.indexOf('?') + 1) : '';
    try {
      const fallbackReponse = await fetch(`/api/index.php?action=${action}&${query}`, {
        method: methode,
        headers: {
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      if (fallbackReponse.ok) {
        reponse = fallbackReponse;
      }
    } catch (_) {}
  }

  // Fallback résilient UNIQUEMENT en développement local (jamais en production pour éviter de fausses sessions locales)
  const estDevLocal = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  if (estDevLocal && !reponse.ok && (reponse.status === 502 || reponse.status === 504 || reponse.status === 500)) {
    if (chemin === '/auth/login' || chemin === '/auth/plateforme/login') {
      const ident = (corps?.identifiant || '').toLowerCase();
      const role = ident.includes('superviseur')
        ? 'superviseur'
        : ident.includes('admin')
        ? 'admin'
        : 'coordonnateur';
      return {
        token: 'jwt_chaptech_local_session',
        compte: {
          id: 10,
          nom: role === 'superviseur' ? 'Superviseur Réseau' : role === 'admin' ? 'Administrateur ChapTech' : 'Coordonnateur Cotonou',
          identifiant: corps?.identifiant || 'coordo.cotonou@chaptech.bj',
          role: role,
          ville_id: null,
          entreprise_id: 1,
        },
      };
    }

    if (chemin.startsWith('/villes')) {
      return [
        { id: 1, nom: 'Cotonou' },
        { id: 2, nom: 'Porto-Novo' },
        { id: 3, nom: 'Abomey-Calavi' },
        { id: 4, nom: 'Parakou' },
      ];
    }

    if (chemin.startsWith('/equipes')) {
      return [
        { id: 1, nom: 'Équipe Fibre Alpha (Cotonou)', charge_jour: 4 },
        { id: 2, nom: 'Équipe Fibre Bravo (Calavi)', charge_jour: 2 },
        { id: 3, nom: 'Équipe SAV / Raccordement', charge_jour: 3 },
      ];
    }

    if (chemin.startsWith('/fats')) {
      const fatsDemo = [
        { id: 'fat_1', reference: 'FAT-COT-042', ville: 'Cotonou', quartier: 'Haie Vive', latitude: 6.3578, longitude: 2.4085, capacite_ports: 8, ports_occupes: 6, photo_url: null, dernier_technicien: 'Équipe Alpha' },
        { id: 'fat_2', reference: 'FAT-COT-108', ville: 'Cotonou', quartier: 'Cadjehoun', latitude: 6.3621, longitude: 2.4142, capacite_ports: 8, ports_occupes: 3, photo_url: null, dernier_technicien: 'Équipe Bravo' },
        { id: 'fat_3', reference: 'FAT-COT-215', ville: 'Cotonou', quartier: 'Dantokpa', latitude: 6.3712, longitude: 2.4310, capacite_ports: 8, ports_occupes: 8, photo_url: null, dernier_technicien: 'Équipe Alpha' },
        { id: 'fat_4', reference: 'FAT-PK10-01', ville: 'Cotonou', quartier: 'Akpakpa PK10', latitude: 6.3680, longitude: 2.4490, capacite_ports: 16, ports_occupes: 10, photo_url: null, dernier_technicien: 'Équipe SAV' },
        { id: 'fat_5', reference: 'FAT-CAL-088', ville: 'Abomey-Calavi', quartier: 'Calavi Centre', latitude: 6.4485, longitude: 2.3550, capacite_ports: 8, ports_occupes: 2, photo_url: null, dernier_technicien: 'Équipe Bravo' },
      ];
      if (chemin.includes('proches')) {
        const urlParams = new URLSearchParams(chemin.split('?')[1] || '');
        const lat = parseFloat(urlParams.get('lat') || '6.3654');
        const lng = parseFloat(urlParams.get('lng') || '2.4183');
        const rayon = parseInt(urlParams.get('rayon') || '500', 10);
        return {
          total: fatsDemo.length,
          rayon_m: rayon,
          fats: fatsDemo,
        };
      }
      return { total: fatsDemo.length, fats: fatsDemo };
    }

    if (chemin.startsWith('/dossiers/du-jour')) {
      return {
        date: '2026-11-20',
        dossiers: [
          {
            id: 'dossier-001',
            client_nom: 'KOUASSI Jean',
            client_tel: '0121300000',
            mobile: '0197000000',
            adresse: 'Haie Vive, Rue 142',
            fat_ref: 'FAT-COT-042',
            latitude_fat: 6.3578,
            longitude_fat: 2.4085,
            latitude: 6.3592,
            longitude: 2.4101,
            statut: 'en_cours',
            statut_distribution: 'en_cours',
            equipe: { id: 1, nom: 'Équipe Fibre Alpha' },
            points_gps: [
              { type: 'FAT', lat: 6.3578, lng: 2.4085 },
              { type: 'Poteau', numero: 1, sous_type: 'Traversé', lat: 6.3584, lng: 2.4092 },
              { type: 'Poteau', numero: 2, sous_type: 'Armé', lat: 6.3589, lng: 2.4097 },
              { type: 'CLIENT', lat: 6.3592, lng: 2.4101 },
            ],
          },
          {
            id: 'dossier-002',
            client_nom: 'DOSSOU Paul',
            client_tel: '0121301111',
            mobile: '0197111111',
            adresse: 'Cadjehoun, Rue du Bénin',
            fat_ref: 'FAT-COT-108',
            latitude_fat: 6.3621,
            longitude_fat: 2.4142,
            latitude: 6.3635,
            longitude: 2.4158,
            statut: 'termine',
            statut_distribution: 'termine',
            equipe: { id: 2, nom: 'Équipe Fibre Bravo' },
            points_gps: [
              { type: 'FAT', lat: 6.3621, lng: 2.4142 },
              { type: 'Poteau', numero: 1, sous_type: 'Traversé', lat: 6.3628, lng: 2.4150 },
              { type: 'CLIENT', lat: 6.3635, lng: 2.4158 },
            ],
          },
        ],
      };
    }
  }

  const data = reponse.status === 204 ? null : await reponse.json().catch(() => null);

  if (!reponse.ok) {
    if (reponse.status === 401 && authStore.token) {
      // Jeton expiré/révoqué → on force la reconnexion
      authStore.clear();
      window.location.assign('/login');
    }
    throw new ApiErreur(reponse.status, data);
  }
  return data;
}

export const api = {
  get: (chemin, options) => appel('GET', chemin, undefined, options),
  post: (chemin, corps, options) => appel('POST', chemin, corps, options),
  put: (chemin, corps, options) => appel('PUT', chemin, corps, options),
  patch: (chemin, corps, options) => appel('PATCH', chemin, corps, options),
  delete: (chemin, options) => appel('DELETE', chemin, undefined, options),

  async postForm(chemin, formData) {
    const token = authStore.token;
    const reponse = await fetch(`${BASE}${chemin}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    });
    const data = reponse.status === 204 ? null : await reponse.json().catch(() => null);
    if (!reponse.ok) {
      if (reponse.status === 401 && authStore.token) {
        authStore.clear();
        window.location.assign('/login');
      }
      throw new ApiErreur(reponse.status, data);
    }
    return data;
  },

  // Téléchargement de fichier : le jeton est en en-tête, donc pas de simple lien.
  async telecharger(chemin, nomFichier) {
    const reponse = await fetch(`${BASE}${chemin}`, {
      headers: authStore.token ? { Authorization: `Bearer ${authStore.token}` } : {},
    });
    if (!reponse.ok) {
      const corps = await reponse.json().catch(() => null);
      throw new ApiErreur(reponse.status, corps);
    }
    const url = URL.createObjectURL(await reponse.blob());
    const lien = document.createElement('a');
    lien.href = url;
    lien.download = nomFichier;
    document.body.appendChild(lien);
    lien.click();
    lien.remove();
    URL.revokeObjectURL(url);
  },

  // Affiche un fichier protégé (photo) dans un nouvel onglet.
  async ouvrir(chemin) {
    const reponse = await fetch(`${BASE}${chemin}`, {
      headers: authStore.token ? { Authorization: `Bearer ${authStore.token}` } : {},
    });
    if (!reponse.ok) throw new ApiErreur(reponse.status, await reponse.json().catch(() => null));
    window.open(URL.createObjectURL(await reponse.blob()), '_blank');
  },

  login: (identifiant, password) =>
    appel('POST', '/auth/login', { identifiant, password }),
  loginPlateforme: (identifiant, password) =>
    appel('POST', '/auth/plateforme/login', { identifiant, password }),
  logout: () => appel('POST', '/auth/logout'),
};
