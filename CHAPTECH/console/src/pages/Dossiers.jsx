import { useState, useMemo } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, EtapeTerrainBadge, Bouton, Champ, Select, Tableau, useCharge } from '../components/ui.jsx';
import { parseTourneeListing, parseClientInfo } from '../lib/parsers.js';
import FicheDossierModal from '../components/FicheDossierModal.jsx';

function getNomClient(d) {
  if (!d) return 'Client sans nom';
  let val = d.client_nom ?? d.nom_client;
  if (!val) return 'Client sans nom';
  if (typeof val === 'object') {
    val = val.nom || val.nom_client || val.client_nom || val.valeur || val.name || '';
  }
  val = String(val).trim();
  return (val && val !== '[object Object]') ? val : 'Client sans nom';
}

export default function Dossiers() {
  const { compte } = useAuth();
  const peutSupprimerDossier = ['admin', 'super_admin', 'coordonnateur', 'superviseur'].includes(compte?.role);
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [toutesDates, setToutesDates] = useState(false);
  const [equipeFiltre, setEquipeFiltre] = useState('tous');
  const [villeId, setVilleId] = useState(compte.ville_id ? String(compte.ville_id) : '');
  const [modalReassigner, setModalReassigner] = useState(null);
  const [lienGpsModal, setLienGpsModal] = useState(null);
  const [lienCopie, setLienCopie] = useState(false);

  async function ouvrirLienGps(d) {
    try {
      const res = await api.post(`/dossiers/${d.id}/lien-gps`);
      setLienCopie(false);
      setLienGpsModal(res);
    } catch (err) {
      alert(err?.message || 'Impossible de générer le lien GPS.');
    }
  }
  const [nouvelleEquipeId, setNouvelleEquipeId] = useState('');

  // Villes, FATs, équipes et dossiers du jour
  const villes = useCharge(() => api.get('/villes'));
  const fatsCharge = useCharge(() => api.get('/fats').catch(() => ({ fats: [] })));
  const equipesCharge = useCharge(() => api.get('/equipes'));
  const dossiers = useCharge(
    () => api.get(`/dossiers/du-jour?date=${toutesDates ? 'tous' : date}${villeId ? `&ville_id=${villeId}` : ''}${equipeFiltre !== 'tous' ? `&equipe_id=${equipeFiltre}` : ''}`),
    [date, villeId, toutesDates, equipeFiltre]
  );

  const listeFats = useMemo(() => {
    return fatsCharge.data?.fats || (Array.isArray(fatsCharge.data) ? fatsCharge.data : []);
  }, [fatsCharge.data]);

  // Vue : 'cartes' (grille fluide moderne) | 'tableau' (liste détaillée)
  const [vueMode, setVueMode] = useState('cartes');

  // Filtre actif par statut : 'tous' | 'a_dispatcher' | 'dispatche' | 'en_cours' | 'termine' | 'non_traite'
  const [filtreStatut, setFiltreStatut] = useState('tous');

  // Recherche textuelle instantanée (client, tel, FAT, MSAN, adresse, équipe)
  const [recherche, setRecherche] = useState('');

  // Dossier actuellement ouvert en consultation détaillée (lecture seule)
  const [dossierEnConsultation, setDossierEnConsultation] = useState(null);

  // Modale / Tiroir d'ajout & injection de dossiers (pour ne pas encombrer la vue principale)
  const [tiroirAjoutOuvert, setTiroirAjoutOuvert] = useState(false);
  const [modeSaisie, setModeSaisie] = useState('listing'); // 'listing' | 'unitaire'

  // État du mode Listing Brut
  const [texteListing, setTexteListing] = useState('');
  const [dossiersParses, setDossiersParses] = useState([]);

  // État du mode Unitaire
  const [texteColleUnitaire, setTexteColleUnitaire] = useState('');
  const [form, setForm] = useState({
    client_nom: '',
    client_tel: '',
    mobile: '',
    adresse: '',
    fat_ref: '',
    msan: '',
    offre_souscrite: 'FTTH',
    ville_id: compte.ville_id ? String(compte.ville_id) : '',
    notes: '',
  });

  const [erreur, setErreur] = useState(null);
  const [succes, setSucces] = useState(null);
  const [envoi, setEnvoi] = useState(false);

  const listeVilles = Array.isArray(villes.data) ? villes.data : (villes.data?.data ?? []);
  const listeEquipes = Array.isArray(equipesCharge.data) ? equipesCharge.data : (equipesCharge.data?.data ?? []);
  const listeBrute = Array.isArray(dossiers.data?.dossiers)
    ? dossiers.data.dossiers
    : (Array.isArray(dossiers.data) ? dossiers.data : []);

  const stats = dossiers.data?.stats ?? {
    total: listeBrute.length,
    a_dispatcher: listeBrute.filter((d) => d.statut_distribution === 'a_dispatcher').length,
    dispatche: listeBrute.filter((d) => d.statut_distribution === 'dispatche').length,
    en_cours: listeBrute.filter((d) => d.statut_distribution === 'en_cours').length,
    termine: listeBrute.filter((d) => d.statut_distribution === 'termine' || d.statut === 'termine').length,
    non_traite: listeBrute.filter((d) => d.statut_distribution === 'non_traite').length,
  };

  // Navigation dans les dates
  function changerJour(delta) {
    const d = new Date(date);
    d.setDate(d.getDate() + delta);
    setDate(d.toISOString().slice(0, 10));
  }

  // Filtrage combiné : statut + recherche
  const dossiersFiltres = useMemo(() => {
    return listeBrute.filter((d) => {
      // 1. Filtre statut
      if (filtreStatut !== 'tous') {
        if (filtreStatut === 'termine') {
          if (d.statut_distribution !== 'termine' && d.statut !== 'termine') return false;
        } else if (d.statut_distribution !== filtreStatut) {
          return false;
        }
      }

      // 2. Filtre recherche textuelle
      if (recherche.trim()) {
        const q = recherche.toLowerCase().trim();
        const client = String(d.client_nom || d.nom_client || '').toLowerCase();
        const tel = String(d.client_tel || d.mobile || '').toLowerCase();
        const fat = String(d.fat_ref || '').toLowerCase();
        const msan = String(d.msan || '').toLowerCase();
        const adresse = String(d.adresse || '').toLowerCase();
        const equipeNom = String(d.equipe?.nom || '').toLowerCase();

        return (
          client.includes(q) ||
          tel.includes(q) ||
          fat.includes(q) ||
          msan.includes(q) ||
          adresse.includes(q) ||
          equipeNom.includes(q)
        );
      }

      return true;
    });
  }, [listeBrute, filtreStatut, recherche]);

  // Traitement du listing brut en temps réel
  function handleChangementListing(texte) {
    setTexteListing(texte);
    const resultats = parseTourneeListing(texte);
    setDossiersParses(resultats);
  }

  // Traitement du collage d'un message unitaire
  function handleCollerMessageUnitaire(texte) {
    setTexteColleUnitaire(texte);
    const parsed = parseClientInfo(texte);
    if (parsed.success) {
      setForm((f) => ({
        ...f,
        client_nom: parsed.data.client_nom || f.client_nom,
        client_tel: parsed.data.client_tel || f.client_tel,
        mobile: parsed.data.mobile || f.mobile,
        fat_ref: parsed.data.fat_ref || f.fat_ref,
        msan: parsed.data.msan || f.msan,
        adresse: parsed.data.adresse || f.adresse,
        notes: parsed.data.notes || f.notes,
      }));
    }
  }

  // Injection du listing brut
  async function injecterListing(e) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);

    const vId = compte.ville_id || Number(form.ville_id);
    if (!vId) {
      setErreur('Veuillez sélectionner une ville pour ce lot de dossiers.');
      return;
    }

    if (dossiersParses.length === 0) {
      setErreur('Aucun dossier valide détecté dans le listing collé.');
      return;
    }

    setEnvoi(true);
    try {
      await api.post('/dossiers', {
        dossiers: dossiersParses.map((d) => {
          const matchingFat = listeFats.find(
            (f) => f.reference && d.fat_ref && f.reference.toUpperCase().trim() === d.fat_ref.toUpperCase().trim()
          );
          return {
            client_nom: d.client_nom,
            client_tel: d.client_tel || null,
            mobile: d.mobile || null,
            adresse: d.adresse || null,
            fat_ref: d.fat_ref || null,
            latitude_fat: matchingFat ? matchingFat.latitude : null,
            longitude_fat: matchingFat ? matchingFat.longitude : null,
            fat_photo_url: matchingFat ? matchingFat.photo_url : null,
            msan: d.msan || null,
            offre_souscrite: d.offre_souscrite || 'FTTH',
            ville_id: vId,
            date_dossier: date,
            notes: d.notes || null,
          };
        }),
      });

      setSucces(`${dossiersParses.length} dossier(s) injecté(s) avec succès pour le ${date} !`);
      setTexteListing('');
      setDossiersParses([]);
      dossiers.recharger();
      setTimeout(() => setTiroirAjoutOuvert(false), 1500);
    } catch (err) {
      setErreur(err.corps?.message ?? err.message ?? "Erreur lors de l'injection des dossiers.");
    } finally {
      setEnvoi(false);
    }
  }

  // Injection d'un dossier unitaire
  async function injecterUnitaire(e) {
    e.preventDefault();
    setErreur(null);
    setSucces(null);

    const vId = compte.ville_id || Number(form.ville_id);
    if (!vId) {
      setErreur('Veuillez sélectionner une ville pour ce dossier.');
      return;
    }

    if (!form.client_nom.trim()) {
      setErreur('Le nom du client est obligatoire.');
      return;
    }

    setEnvoi(true);
    try {
      const matchingFat = listeFats.find(
        (f) => f.reference && form.fat_ref && f.reference.toUpperCase().trim() === form.fat_ref.toUpperCase().trim()
      );

      await api.post('/dossiers', {
        ...form,
        latitude_fat: matchingFat ? matchingFat.latitude : (form.latitude_fat || null),
        longitude_fat: matchingFat ? matchingFat.longitude : (form.longitude_fat || null),
        fat_photo_url: matchingFat ? matchingFat.photo_url : null,
        ville_id: vId,
        date_dossier: date,
      });

      setSucces(`Dossier "${form.client_nom}" ajouté avec succès pour le ${date} !`);
      setForm({
        client_nom: '',
        client_tel: '',
        mobile: '',
        adresse: '',
        fat_ref: '',
        msan: '',
        offre_souscrite: 'FTTH',
        ville_id: compte.ville_id ? String(compte.ville_id) : '',
        notes: '',
      });
      setTexteColleUnitaire('');
      dossiers.recharger();
      setTimeout(() => setTiroirAjoutOuvert(false), 1200);
    } catch (err) {
      setErreur(err.corps?.message ?? err.message ?? "Erreur lors de l'enregistrement du dossier.");
    } finally {
      setEnvoi(false);
    }
  }

  // Supprimer un dossier (définitif avec synchro FibreTrack)
  async function supprimerDossier(d) {
    if (!confirm(`Supprimer définitivement le dossier de "${d.client_nom || d.nom_client}" ?\nCette action supprimera également le dossier dans FibreTrack.`)) return;
    try {
      await api.delete(`/dossiers/${d.id}`);
      dossiers.recharger();
    } catch (err) {
      alert(err.corps?.message ?? err.message ?? 'Impossible de supprimer ce dossier.');
    }
  }

  async function executerReassignation() {
    if (!modalReassigner || !nouvelleEquipeId) return;
    try {
      await api.post(`/dispatching/${modalReassigner.id}/reassigner`, {
        equipe_id: Number(nouvelleEquipeId),
        reprogrammer_aujourdhui: true,
      });
      setModalReassigner(null);
      setNouvelleEquipeId('');
      dossiers.recharger();
    } catch (err) {
      alert(err.corps?.message ?? err.message ?? 'Erreur lors de la réaffectation.');
    }
  }

  return (
    <div className="space-y-6">
      {/* ========================================================================= */}
      {/* 1. EN-TÊTE PRINCIPAL                                                      */}
      {/* ========================================================================= */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 pb-4">
        <div className="flex items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Dossiers du jour
          </h1>
          {date === today && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
              Aujourd'hui
            </span>
          )}
        </div>

        {/* Bouton d'action principal */}
        <div className="flex items-center gap-2.5">
          <Bouton
            variante="primaire"
            onClick={() => { setTiroirAjoutOuvert(true); setErreur(null); setSucces(null); }}
          >
            + Importer des dossiers
          </Bouton>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. BARRE DE NAVIGATION TEMPORELLE & VILLE                                 */}
      {/* ========================================================================= */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs">
        {/* Navigation Date */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => { setToutesDates(false); changerJour(-1); }}
            disabled={toutesDates}
            className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 text-xs font-bold transition cursor-pointer disabled:opacity-40"
            title="Jour précédent"
          >
            &larr; Précédent
          </button>

          <input
            type="date"
            value={date}
            disabled={toutesDates}
            onChange={(e) => { setToutesDates(false); setDate(e.target.value); }}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-inner outline-none focus:border-sky-500 focus:bg-white transition disabled:opacity-40"
          />

          <button
            type="button"
            onClick={() => { setToutesDates(false); changerJour(1); }}
            disabled={toutesDates}
            className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 text-xs font-bold transition cursor-pointer disabled:opacity-40"
            title="Jour suivant"
          >
            Suivant &rarr;
          </button>

          {date !== today && !toutesDates && (
            <button
              type="button"
              onClick={() => { setToutesDates(false); setDate(today); }}
              className="ml-1 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium transition cursor-pointer"
            >
              Aujourd'hui
            </button>
          )}

          <button
            type="button"
            onClick={() => setToutesDates(!toutesDates)}
            className={`ml-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition border cursor-pointer ${
              toutesDates
                ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
            title="Afficher tous les dossiers de l'historique sans restriction de date"
          >
            {toutesDates ? '📅 Toutes dates : Activé' : '📅 Toutes dates'}
          </button>
        </div>

        {/* Sélecteur Équipe, Ville & Vue */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-500 font-medium">Équipe :</span>
            <select
              value={equipeFiltre}
              onChange={(e) => setEquipeFiltre(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-sky-500"
            >
              <option value="tous">Toutes les équipes</option>
              {listeEquipes.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.nom}
                </option>
              ))}
            </select>
          </div>

          {!compte.ville_id && listeVilles.length > 0 && (
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-slate-500 font-medium">Ville :</span>
              <select
                value={villeId}
                onChange={(e) => {
                  setVilleId(e.target.value);
                  setForm((f) => ({ ...f, ville_id: e.target.value }));
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-sky-500"
              >
                <option value="">Toutes les villes</option>
                {listeVilles.map((v) => (
                  <option key={v.id} value={v.id}>{v.nom}</option>
                ))}
              </select>
            </div>
          )}

          {/* Sélecteur de mode d'affichage (Cartes / Tableau) */}
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setVueMode('cartes')}
              className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                vueMode === 'cartes' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Vue Cartes
            </button>
            <button
              type="button"
              onClick={() => setVueMode('tableau')}
              className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                vueMode === 'tableau' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Vue Tableau
            </button>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 3. CARTES KPI INTERACTIVES (CLIC = FILTRER)                               */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <button
          type="button"
          onClick={() => setFiltreStatut('tous')}
          className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
            filtreStatut === 'tous'
              ? 'bg-[#142D4E] text-white border-[#142D4E] shadow-2xs'
              : 'bg-white text-slate-800 border-slate-200 hover:border-slate-300 shadow-2xs'
          }`}
        >
          <p className={`text-[11px] font-semibold uppercase tracking-wider ${filtreStatut === 'tous' ? 'text-slate-300' : 'text-slate-500'}`}>
            Total dossiers
          </p>
          <p className="mt-1 text-2xl font-bold">{stats.total}</p>
        </button>

        <button
          type="button"
          onClick={() => setFiltreStatut('a_dispatcher')}
          className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
            filtreStatut === 'a_dispatcher'
              ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
              : 'bg-amber-50/50 text-amber-900 border-amber-200 hover:border-amber-300 shadow-2xs'
          }`}
        >
          <p className={`text-[11px] font-semibold uppercase tracking-wider ${filtreStatut === 'a_dispatcher' ? 'text-amber-100' : 'text-amber-700'}`}>
            À dispatcher
          </p>
          <p className="mt-1 text-2xl font-bold">{stats.a_dispatcher}</p>
        </button>

        <button
          type="button"
          onClick={() => setFiltreStatut('dispatche')}
          className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
            filtreStatut === 'dispatche'
              ? 'bg-sky-600 text-white border-sky-600 shadow-2xs'
              : 'bg-sky-50/50 text-sky-900 border-sky-200 hover:border-sky-300 shadow-2xs'
          }`}
        >
          <p className={`text-[11px] font-semibold uppercase tracking-wider ${filtreStatut === 'dispatche' ? 'text-sky-100' : 'text-sky-700'}`}>
            Dispatchés
          </p>
          <p className="mt-1 text-2xl font-bold">{stats.dispatche}</p>
        </button>

        <button
          type="button"
          onClick={() => setFiltreStatut('en_cours')}
          className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
            filtreStatut === 'en_cours'
              ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
              : 'bg-blue-50/50 text-blue-900 border-blue-200 hover:border-blue-300 shadow-2xs'
          }`}
        >
          <p className={`text-[11px] font-semibold uppercase tracking-wider ${filtreStatut === 'en_cours' ? 'text-blue-100' : 'text-blue-700'}`}>
            En cours
          </p>
          <p className="mt-1 text-2xl font-bold">{stats.en_cours}</p>
        </button>

        <button
          type="button"
          onClick={() => setFiltreStatut('termine')}
          className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
            filtreStatut === 'termine'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
              : 'bg-emerald-50/50 text-emerald-900 border-emerald-200 hover:border-emerald-300 shadow-2xs'
          }`}
        >
          <p className={`text-[11px] font-semibold uppercase tracking-wider ${filtreStatut === 'termine' ? 'text-emerald-100' : 'text-emerald-700'}`}>
            Terminés
          </p>
          <p className="mt-1 text-2xl font-bold">{stats.termine}</p>
        </button>

        <button
          type="button"
          onClick={() => setFiltreStatut('non_traite')}
          className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
            filtreStatut === 'non_traite'
              ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
              : 'bg-rose-50/50 text-rose-900 border-rose-200 hover:border-rose-300 shadow-2xs'
          }`}
        >
          <p className={`text-[11px] font-semibold uppercase tracking-wider ${filtreStatut === 'non_traite' ? 'text-rose-100' : 'text-rose-700'}`}>
            Non traités
          </p>
          <p className="mt-1 text-2xl font-bold">{stats.non_traite}</p>
        </button>
      </div>

      {stats.non_traite > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-3.5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-rose-900">
              {stats.non_traite} dossier{stats.non_traite > 1 ? 's' : ''} non traité{stats.non_traite > 1 ? 's' : ''} signalé{stats.non_traite > 1 ? 's' : ''}
            </span>
            <button
              type="button"
              onClick={() => setFiltreStatut('non_traite')}
              className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-500 transition-colors"
            >
              Filtrer les non traités
            </button>
          </div>
          <ul className="mt-2.5 divide-y divide-rose-200/60 text-xs text-rose-900">
            {listeBrute.filter((d) => d.statut_distribution === 'non_traite' || d.statut === 'non_traite').slice(0, 5).map((d) => (
              <li key={d.id} className="py-1 flex items-center justify-between">
                <span>
                  <strong className="font-semibold text-slate-900">{d.equipe?.nom || d.chef_nom || 'Équipe'}</strong> · {d.client_nom || 'Client'}
                </span>
                <span className="font-medium text-rose-800 bg-white/80 px-2 py-0.5 rounded border border-rose-200 text-[11px]">
                  {d.motif_non_traite || 'Cause non précisée'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. BARRE DE RECHERCHE ET PILULES DE FILTRES RAPIDES                       */}
      {/* ========================================================================= */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs">
        <div className="w-full md:w-80 lg:w-96 relative flex-shrink-0">
          <input
            type="text"
            placeholder="Rechercher par client, téléphone, boîtier FAT, MSAN, adresse, équipe..."
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-8 py-2 text-xs text-slate-800 outline-none focus:border-sky-500 focus:bg-white transition"
          />
          <span className="absolute left-3 top-2.5 text-slate-400 text-xs">🔍</span>
          {recherche && (
            <button
              type="button"
              onClick={() => setRecherche('')}
              className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 text-xs font-bold p-0.5 cursor-pointer"
            >
              &times;
            </button>
          )}
        </div>

        {/* Pilules de filtres */}
        <div className="flex items-center gap-1.5 flex-wrap text-xs font-semibold">
          {[
            { id: 'tous', label: 'Tous', count: stats.total },
            { id: 'a_dispatcher', label: 'À dispatcher', count: stats.a_dispatcher },
            { id: 'dispatche', label: 'Dispatchés', count: stats.dispatche },
            { id: 'en_cours', label: 'En cours', count: stats.en_cours },
            { id: 'termine', label: 'Terminés', count: stats.termine },
            { id: 'non_traite', label: 'Non traités', count: stats.non_traite },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFiltreStatut(item.id)}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                filtreStatut === item.id
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <span>{item.label}</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                filtreStatut === item.id ? 'bg-sky-700 text-white' : 'bg-slate-200 text-slate-700'
              }`}>
                {item.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 5. ÉTAT DE CHARGEMENT OU ÉTAT VIDE INTELLIGENT                            */}
      {/* ========================================================================= */}
      {dossiers.chargement && (
        <div className="p-12 text-center text-slate-400 text-xs font-medium">
          Chargement des dossiers de la tournée…
        </div>
      )}

      {!dossiers.chargement && dossiersFiltres.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-full bg-slate-100 text-slate-400 flex items-center justify-center font-bold text-xl">
            0
          </div>
          <h3 className="font-bold text-slate-800 text-sm">
            {recherche
              ? `Aucun résultat pour "${recherche}".`
              : `Aucun dossier enregistré pour le ${date}.`}
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {recherche
              ? 'Essayez avec un autre mot-clé ou réinitialisez la recherche.'
              : 'Vous pouvez importer un listing depuis WhatsApp/Excel, saisir un nouveau dossier unitaire ou vérifier une date antérieure.'}
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-2">
            <Bouton
              variante="primaire"
              onClick={() => { setTiroirAjoutOuvert(true); setErreur(null); setSucces(null); }}
            >
              + Importer un listing pour cette date
            </Bouton>
            {date !== '2026-11-20' && (
              <Bouton variante="neutre" onClick={() => setDate('2026-11-20')}>
                Voir la tournée d'aujourd'hui
              </Bouton>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 6. VUE CARTES : GRILLE FLUIDE ET MODERNE DES DOSSIERS                      */}
      {/* ========================================================================= */}
      {!dossiers.chargement && dossiersFiltres.length > 0 && vueMode === 'cartes' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {dossiersFiltres.map((d) => {
            const nomClient = getNomClient(d);
            const tel = d.client_tel || d.mobile;
            const estSav = d.type_intervention === 'sav';

            return (
              <div
                key={d.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs hover:shadow-md hover:border-sky-300 transition-all flex flex-col justify-between gap-3 group"
              >
                {/* En-tête de carte */}
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-slate-900 text-sm group-hover:text-sky-700 transition-colors">
                        {nomClient}
                      </h3>
                      {tel && (
                        <p className="text-xs text-slate-500 font-mono mt-0.5">
                          Tel : <a href={`tel:${tel}`} className="hover:underline text-slate-700">{tel}</a>
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge valeur={d.statut_distribution || d.statut} />
                      <EtapeTerrainBadge intervention={d} />
                    </div>
                  </div>

                  {/* Localisation & Boîtier FAT */}
                  <div className="mt-3 space-y-1.5 text-xs text-slate-600 border-t border-slate-100 pt-2.5">
                    <p className="flex items-center gap-1.5 truncate">
                      <span className="text-slate-400 font-bold">Zone :</span>
                      <span className="truncate">{d.adresse || 'Adresse non spécifiée'}</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {d.fat_ref && (
                        <span className="px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          FAT : {d.fat_ref}
                        </span>
                      )}
                      {d.msan && (
                        <span className="px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-sky-50 text-sky-800 border border-sky-200">
                          MSAN : {d.msan}
                        </span>
                      )}
                      {d.ville?.nom && (
                        <span className="text-[11px] text-slate-500 font-medium">
                          {d.ville.nom}
                        </span>
                      )}
                      {estSav && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                          SAV : {d.motif_sav || 'Signalé'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Bas de carte : Équipe assignée & Actions */}
                <div className="border-t border-slate-100 pt-2.5 flex items-center justify-between text-xs">
                  <div>
                    {d.equipe ? (
                      <span className="font-semibold text-sky-800 bg-sky-50 px-2 py-0.5 rounded-md border border-sky-200 text-[11px]">
                        {d.equipe.nom}
                      </span>
                    ) : (
                      <span className="italic text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200 text-[11px]">
                        Non assignée
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDossierEnConsultation(d)}
                      className="px-2.5 py-1 rounded-md bg-sky-50 hover:bg-sky-100 text-sky-700 font-semibold text-[11px] transition cursor-pointer"
                    >
                      Consulter &rarr;
                    </button>
                    {peutSupprimerDossier && (
                      <>
                        <button
                          type="button"
                          onClick={() => ouvrirLienGps(d)}
                          className={`px-2 py-1 rounded-md border font-semibold text-[11px] transition cursor-pointer ${
                            d.client_lat && d.client_lng
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                              : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                          }`}
                          title="Envoyer le lien de localisation GPS au client"
                        >
                          {d.client_lat && d.client_lng ? 'GPS reçu' : 'Lien GPS'}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setModalReassigner(d); setNouvelleEquipeId(''); }}
                          className="px-2 py-1 rounded-md bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-medium text-[11px] transition cursor-pointer"
                          title="Réaffecter ce dossier à une autre équipe"
                        >
                          Réaffecter
                        </button>
                        <button
                          type="button"
                          onClick={() => supprimerDossier(d)}
                          className="px-2 py-1 rounded-md text-rose-600 hover:bg-rose-50 font-medium text-[11px] transition cursor-pointer"
                          title="Supprimer définitivement ce dossier"
                        >
                          Supprimer
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 7. VUE TABLEAU : LISTE TABULAIRE COMPACTE                                  */}
      {/* ========================================================================= */}
      {!dossiers.chargement && dossiersFiltres.length > 0 && vueMode === 'tableau' && (
        <Tableau
          lignes={dossiersFiltres}
          vide={`Aucun dossier trouvé pour le ${date}.`}
          colonnes={[
            { cle: 'client_nom', label: 'Client', rendu: (d) => (
              <div>
                <p className="font-semibold text-slate-900">{getNomClient(d)}</p>
                <p className="text-xs text-slate-500 font-mono">{d.client_tel || d.mobile || '-'}</p>
              </div>
            )},
            { cle: 'fat_msan', label: 'FAT & MSAN', rendu: (d) => (
              <div className="text-xs">
                {d.fat_ref && <span className="font-mono font-semibold text-amber-700">{d.fat_ref}</span>}
                {d.msan && <span className="font-mono font-semibold text-sky-700 ml-1.5">({d.msan})</span>}
                {!d.fat_ref && !d.msan && <span className="text-slate-400">-</span>}
              </div>
            )},
            { cle: 'ville', label: 'Ville', rendu: (d) => d.ville?.nom ?? '-' },
            { cle: 'adresse', label: 'Adresse / Zone', rendu: (d) => (
              <span className="text-xs text-slate-600 max-w-xs truncate block">{d.adresse || '-'}</span>
            )},
            { cle: 'statut_distribution', label: 'Statut', rendu: (d) => (
              <Badge valeur={d.statut_distribution || d.statut} />
            )},
            { cle: 'equipe', label: 'Équipe assignée', rendu: (d) => (
              d.equipe ? (
                <span className="font-semibold text-sky-700">{d.equipe.nom}</span>
              ) : (
                <span className="text-xs font-medium italic text-amber-600">Non assignée</span>
              )
            )},
            { cle: 'actions', label: '', rendu: (d) => (
              <div className="flex items-center gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setDossierEnConsultation(d)}
                  className="rounded border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700 shadow-xs hover:bg-sky-100 cursor-pointer"
                >
                  Consulter &rarr;
                </button>
                {peutSupprimerDossier && (
                  <>
                    <button
                      type="button"
                      onClick={() => ouvrirLienGps(d)}
                      className={`rounded border px-2 py-1 text-xs font-semibold shadow-xs cursor-pointer ${
                        d.client_lat && d.client_lng
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      {d.client_lat && d.client_lng ? 'GPS reçu' : 'Lien GPS'}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setModalReassigner(d); setNouvelleEquipeId(''); }}
                      className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 cursor-pointer"
                      title="Réaffecter ce dossier"
                    >
                      Réaffecter
                    </button>
                    <Bouton variante="danger" onClick={() => supprimerDossier(d)}>
                      Supprimer
                    </Bouton>
                  </>
                )}
              </div>
            )},
          ]}
        />
      )}

      {/* ========================================================================= */}
      {/* 8. MODALE / TIROIR D'INJECTION & CRÉATION DE DOSSIERS                      */}
      {/* ========================================================================= */}
      {tiroirAjoutOuvert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Ajouter des dossiers à la tournée du {date}
                </h2>
                <p className="text-xs text-slate-500">
                  Choisissez la méthode de saisie : lot copier-coller ou fiche unitaire.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTiroirAjoutOuvert(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 text-xl leading-none"
              >
                &times;
              </button>
            </div>

            {/* Onglets du tiroir */}
            <div className="flex border-b border-slate-200 space-x-4">
              <button
                type="button"
                onClick={() => { setModeSaisie('listing'); setErreur(null); setSucces(null); }}
                className={`pb-2 px-1 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                  modeSaisie === 'listing'
                    ? 'border-sky-600 text-sky-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Copier-Coller Listing Brut (Excel / WhatsApp)
              </button>
              <button
                type="button"
                onClick={() => { setModeSaisie('unitaire'); setErreur(null); setSucces(null); }}
                className={`pb-2 px-1 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                  modeSaisie === 'unitaire'
                    ? 'border-sky-600 text-sky-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Saisie Unitaire Rapide
              </button>
            </div>

            {erreur && (
              <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                {erreur}
              </p>
            )}
            {succes && (
              <p className="text-xs font-medium text-emerald-600 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
                {succes}
              </p>
            )}

            {/* Formulaire Mode Listing */}
            {modeSaisie === 'listing' && (
              <form onSubmit={injecterListing} className="space-y-4 text-xs">
                {!compte.ville_id && (
                  <Select
                    label="Ville d'affectation *"
                    required
                    value={form.ville_id}
                    onChange={(e) => setForm({ ...form, ville_id: e.target.value })}
                  >
                    <option value="">Choisir la ville</option>
                    {listeVilles.map((v) => (
                      <option key={v.id} value={v.id}>{v.nom}</option>
                    ))}
                  </Select>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Collez votre texte ou lignes brutes ici :
                  </label>
                  <textarea
                    rows={5}
                    placeholder="Exemple :&#10;KOUASSI JEAN&#9;0121300000&#9;0197000000&#9;FTTH&#9;FAT164&#9;OGA-PL51&#10;DOSSOU PAUL&#9;0121301111&#9;0197111111&#9;FTTH&#9;FAT165&#9;OGA-PL51"
                    value={texteListing}
                    onChange={(e) => handleChangementListing(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 shadow-inner outline-none focus:border-sky-500 focus:bg-white transition"
                  />
                </div>

                {dossiersParses.length > 0 && (
                  <div className="space-y-2">
                    <p className="font-bold text-emerald-700">
                      &check; {dossiersParses.length} dossier{dossiersParses.length > 1 ? 's' : ''} détecté{dossiersParses.length > 1 ? 's' : ''} :
                    </p>
                    <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                      {dossiersParses.map((d, i) => (
                        <div key={i} className="p-2 flex items-center justify-between text-[11px]">
                          <div>
                            <span className="font-bold text-slate-900">{d.client_nom}</span>
                            <span className="text-slate-500 ml-2 font-mono">{d.client_tel || d.mobile || ''}</span>
                            {d.fat_ref && <span className="ml-2 text-amber-700 font-bold font-mono">[{d.fat_ref}]</span>}
                          </div>
                          <span className="text-slate-400 font-medium">Ligne {i + 1}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <Bouton variante="neutre" type="button" onClick={() => setTiroirAjoutOuvert(false)}>
                    Annuler
                  </Bouton>
                  <Bouton type="submit" disabled={envoi || dossiersParses.length === 0}>
                    {envoi ? 'Injection en cours…' : `Injecter ${dossiersParses.length} dossier(s)`}
                  </Bouton>
                </div>
              </form>
            )}

            {/* Formulaire Mode Unitaire */}
            {modeSaisie === 'unitaire' && (
              <form onSubmit={injecterUnitaire} className="space-y-3 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Optionnel : Collez un message WhatsApp pour auto-complétion
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Client: Jean, Tel: 01970000, FAT: FAT164..."
                    value={texteColleUnitaire}
                    onChange={(e) => handleCollerMessageUnitaire(e.target.value)}
                    className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-sky-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <Champ
                    label="Nom du Client *"
                    required
                    placeholder="ex: KOUASSI Jean"
                    value={form.client_nom}
                    onChange={(e) => setForm({ ...form, client_nom: e.target.value })}
                  />
                  <Champ
                    label="Téléphone Ligne (ND)"
                    placeholder="ex: 0121300000"
                    value={form.client_tel}
                    onChange={(e) => setForm({ ...form, client_tel: e.target.value })}
                  />
                  <Champ
                    label="Mobile / WhatsApp"
                    placeholder="ex: 0197000000"
                    value={form.mobile}
                    onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                  />
                  <div className="space-y-1">
                    <Champ
                      label="Boîtier FAT"
                      placeholder="ex: FAT164 (sélectionner ou saisir)"
                      value={form.fat_ref}
                      list="liste-fats-disponibles"
                      onChange={(e) => {
                        const val = e.target.value;
                        const match = listeFats.find(
                          (f) => f.reference && f.reference.toUpperCase().trim() === val.toUpperCase().trim()
                        );
                        setForm({
                          ...form,
                          fat_ref: val,
                          latitude_fat: match ? match.latitude : form.latitude_fat,
                          longitude_fat: match ? match.longitude : form.longitude_fat,
                        });
                      }}
                    />
                    <datalist id="liste-fats-disponibles">
                      {listeFats.map((f) => (
                        <option key={f.reference} value={f.reference}>
                          {f.quartier ? `${f.quartier} · ` : ''}{f.ports_occupes || 0}/{f.capacite_ports || 8} ports
                        </option>
                      ))}
                    </datalist>

                    {form.fat_ref && (
                      (() => {
                        const match = listeFats.find(
                          (f) => f.reference && f.reference.toUpperCase().trim() === form.fat_ref.toUpperCase().trim()
                        );
                        if (match) {
                          return (
                            <div className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-2 flex items-center gap-1.5 animate-fade-in">
                              <span>✓</span>
                              <span>
                                Boîtier trouvé dans le référentiel ({match.latitude.toFixed(5)}, {match.longitude.toFixed(5)}) · Les coordonnées GPS seront envoyées au technicien.
                              </span>
                            </div>
                          );
                        }
                        return (
                          <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 flex items-center gap-1.5 animate-fade-in">
                            <span>ℹ</span>
                            <span>
                              Nouveau boîtier FAT : sa localisation GPS sera relevée et enregistrée par le technicien sur le terrain.
                            </span>
                          </div>
                        );
                      })()
                    )}
                  </div>
                  <Champ
                    label="MSAN / Central"
                    placeholder="ex: OGA-PL51"
                    value={form.msan}
                    onChange={(e) => setForm({ ...form, msan: e.target.value })}
                  />
                  <Champ
                    label="Adresse / Zone"
                    placeholder="ex: Haie Vive, Rue 142"
                    value={form.adresse}
                    onChange={(e) => setForm({ ...form, adresse: e.target.value })}
                  />
                </div>

                {!compte.ville_id && (
                  <Select
                    label="Ville du dossier *"
                    required
                    value={form.ville_id}
                    onChange={(e) => setForm({ ...form, ville_id: e.target.value })}
                  >
                    <option value="">Choisir la ville</option>
                    {listeVilles.map((v) => (
                      <option key={v.id} value={v.id}>{v.nom}</option>
                    ))}
                  </Select>
                )}

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <Bouton variante="neutre" type="button" onClick={() => setTiroirAjoutOuvert(false)}>
                    Annuler
                  </Bouton>
                  <Bouton type="submit" disabled={envoi || !form.client_nom.trim()}>
                    {envoi ? 'Ajout en cours…' : '+ Enregistrer le dossier'}
                  </Bouton>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modale de réaffectation rapide d'un dossier */}
      {lienGpsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          onClick={() => setLienGpsModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-base font-extrabold text-[#142D4E]">
              Lien de localisation · {lienGpsModal.client_nom}
            </h3>
            <p className="text-xs text-slate-500">
              Envoyez ce lien au client pour qu&apos;il partage sa position GPS exacte avant l&apos;arrivée du technicien.
            </p>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-mono text-slate-800 break-all">
              {lienGpsModal.url}
            </div>
            {lienGpsModal.deja_recu && (
              <p className="text-xs font-bold text-emerald-700">
                Position déjà reçue : {Number(lienGpsModal.client_lat).toFixed(5)}, {Number(lienGpsModal.client_lng).toFixed(5)}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Bouton type="button" variante="neutre" onClick={() => setLienGpsModal(null)}>
                Fermer
              </Bouton>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(lienGpsModal.url);
                  setLienCopie(true);
                }}
                className="rounded-xl bg-[#142D4E] text-white px-4 py-2 text-xs font-bold hover:bg-[#1e3a5f]"
              >
                {lienCopie ? 'Lien copié' : 'Copier le lien'}
              </button>
              <a
                href={`https://wa.me/${String(lienGpsModal.client_tel || '').replace(/\D/g, '')}?text=${encodeURIComponent(`Bonjour ${lienGpsModal.client_nom || ''}, merci de partager votre position GPS via ce lien pour faciliter l'arrivée de notre technicien : ${lienGpsModal.url}`)}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl bg-emerald-600 text-white px-4 py-2 text-xs font-bold hover:bg-emerald-700"
              >
                WhatsApp
              </a>
            </div>
          </div>
        </div>
      )}

      {modalReassigner && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h4 className="font-bold text-slate-900 text-sm">
                Réaffecter le dossier : {getNomClient(modalReassigner)}
              </h4>
              <button
                type="button"
                onClick={() => setModalReassigner(null)}
                className="text-slate-400 hover:text-slate-600 text-lg leading-none cursor-pointer"
              >
                &times;
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Sélectionnez la nouvelle équipe assignée pour cette intervention :
            </p>
            <select
              value={nouvelleEquipeId}
              onChange={(e) => setNouvelleEquipeId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs font-semibold text-slate-800 outline-none focus:border-sky-500 focus:bg-white"
            >
              <option value="">Sélectionner une équipe</option>
              {listeEquipes.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.nom} ({eq.chef?.nom ?? 'Chef non assigné'})
                </option>
              ))}
            </select>
            <div className="flex items-center justify-end gap-2 pt-2">
              <Bouton variante="neutre" onClick={() => setModalReassigner(null)}>
                Annuler
              </Bouton>
              <Bouton
                variante="primaire"
                disabled={!nouvelleEquipeId}
                onClick={executerReassignation}
              >
                Confirmer la réaffectation
              </Bouton>
            </div>
          </div>
        </div>
      )}

      {/* Modale de consultation détaillée du dossier d'intervention (Lecture seule + Demande de correction) */}
      {dossierEnConsultation && (
        <FicheDossierModal
          dossierId={dossierEnConsultation.id}
          initialDossier={dossierEnConsultation}
          onClose={() => setDossierEnConsultation(null)}
          onDossierUpdated={(maj) => {
            dossiers.recharger();
            setDossierEnConsultation(maj);
          }}
        />
      )}
    </div>
  );
}
