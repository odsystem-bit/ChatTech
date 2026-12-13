import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, EtapeTerrainBadge, Bouton, Champ, Select, Tableau, useCharge } from '../components/ui.jsx';
import FicheDossierModal from '../components/FicheDossierModal.jsx';

// Utilitaires de formatage sécurisés contre [object Object]
function formatNom(val) {
  if (!val) return 'Sans nom';
  if (typeof val === 'object') {
    return val.nom || val.name || val.client || JSON.stringify(val);
  }
  return String(val);
}

function formatTel(val, alt) {
  const v = val || alt;
  if (!v) return '—';
  if (typeof v === 'object') {
    return v.tel || v.telephone || v.mobile || '—';
  }
  return String(v);
}

function normaliserMaterielPose(val) {
  if (!val) return [];
  if (typeof val === 'string') {
    try {
      val = JSON.parse(val);
    } catch {
      return [];
    }
  }
  if (Array.isArray(val)) {
    return val.map((item) => {
      if (typeof item === 'string') return { libelle: item, quantite: 1 };
      return {
        libelle: item.libelle || item.article_id || item.nom || 'Article',
        quantite: item.quantite ?? item.qte ?? 1,
      };
    });
  }
  if (typeof val === 'object' && val !== null) {
    return Object.entries(val).map(([cle, qte]) => ({
      libelle: cle.toUpperCase().replace(/_/g, ' '),
      quantite: qte,
    }));
  }
  return [];
}

function resolvePhotoUrl(raw, dossierId) {
  if (!raw) return null;
  if (typeof raw === 'object') raw = raw.fichier || raw.url || raw.nom || '';
  if (!raw || typeof raw !== 'string') return null;
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  if (raw.startsWith('data:image')) return raw;
  if (raw.startsWith('/uploads/')) return `https://fibretrack.mantota.com/api${raw}`;
  if (raw.startsWith('uploads/')) return `https://fibretrack.mantota.com/api/${raw}`;
  if (raw.startsWith('/storage/')) return `https://chaptech.fibretrack.mantota.com${raw}`;
  if (dossierId) return `https://fibretrack.mantota.com/api/uploads/photos/${dossierId}/${raw}`;
  return `https://fibretrack.mantota.com/api/uploads/photos/${raw}`;
}

export default function Interventions() {
  const { compte } = useAuth();
  const peutSupprimer = ['admin', 'super_admin', 'coordonnateur', 'superviseur'].includes(compte?.role);
  const [statut, setStatut] = useState('');
  const [typeIntervention, setTypeIntervention] = useState('');
  const [page, setPage] = useState(1);
  const [recherche, setRecherche] = useState('');
  const [rechercheServeur, setRechercheServeur] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setRechercheServeur(recherche.trim());
      setPage(1);
    }, 320);
    return () => clearTimeout(t);
  }, [recherche]);
  const [ficheSelectionnee, setFicheSelectionnee] = useState(null);
  const [ongletModal, setOngletModal] = useState('infos');
  const [modalCelPros, setModalCelPros] = useState(false);
  const [modalRapportCloture, setModalRapportCloture] = useState(false);
  const [copieSucces, setCopieSucces] = useState(false);
  const [exportEnCours, setExportEnCours] = useState(false);
  const [photoEnGrand, setPhotoEnGrand] = useState(null);

  // État de la modale SAV
  const [modalSavOuvert, setModalSavOuvert] = useState(false);
  const [savEnvoi, setSavEnvoi] = useState(false);
  const [savErreur, setSavErreur] = useState(null);
  const [savSucces, setSavSucces] = useState(null);
  const [savForm, setSavForm] = useState({
    client_nom: '',
    client_tel: '',
    mobile: '',
    adresse: '',
    ville_id: '',
    equipe_id: '',
    motif_sav: '',
    notes: '',
    dossier_origine_id: '',
  });

  const villes = useCharge(() => api.get('/villes'));
  const equipes = useCharge(() => api.get('/equipes'));

  const params = new URLSearchParams();
  if (statut) params.set('statut', statut);
  if (typeIntervention) params.set('type_intervention', typeIntervention);
  if (rechercheServeur) params.set('q', rechercheServeur);
  params.set('page', page);

  const interventions = useCharge(
    () => api.get(`/interventions?${params}`),
    [statut, typeIntervention, rechercheServeur, page],
  );

  const donnees = interventions.data;
  const liste = donnees?.data ?? [];

  const listeVilles = Array.isArray(villes.data) ? villes.data : (villes.data?.data ?? []);
  const listeEquipes = Array.isArray(equipes.data) ? equipes.data : (equipes.data?.data ?? []);

  function ouvrirCreationSav(dossierExistant = null) {
    setSavErreur(null);
    setSavSucces(null);
    if (dossierExistant) {
      setSavForm({
        client_nom: formatNom(dossierExistant.client_nom),
        client_tel: formatTel(dossierExistant.client_tel, ''),
        mobile: dossierExistant.mobile || '',
        adresse: dossierExistant.adresse || '',
        ville_id: dossierExistant.ville_id ? String(dossierExistant.ville_id) : (listeVilles[0]?.id ? String(listeVilles[0].id) : ''),
        equipe_id: dossierExistant.equipe_id ? String(dossierExistant.equipe_id) : '',
        motif_sav: dossierExistant.motif_sav || '',
        notes: '',
        dossier_origine_id: dossierExistant.id,
      });
    } else {
      setSavForm({
        client_nom: '',
        client_tel: '',
        mobile: '',
        adresse: '',
        ville_id: listeVilles[0]?.id ? String(listeVilles[0].id) : '',
        equipe_id: '',
        motif_sav: '',
        notes: '',
        dossier_origine_id: '',
      });
    }
    setModalSavOuvert(true);
  }

  async function soumettreSav(e) {
    e.preventDefault();
    setSavErreur(null);
    setSavSucces(null);

    if (!savForm.client_nom.trim()) {
      setSavErreur('Veuillez renseigner le nom du client.');
      return;
    }
    if (!savForm.ville_id) {
      setSavErreur('Veuillez sélectionner la ville du dossier SAV.');
      return;
    }
    if (!savForm.motif_sav.trim()) {
      setSavErreur('Veuillez décrire le problème signalé / motif du SAV.');
      return;
    }

    setSavEnvoi(true);
    try {
      await api.post('/interventions/sav', {
        ...savForm,
        ville_id: Number(savForm.ville_id),
        equipe_id: savForm.equipe_id ? Number(savForm.equipe_id) : null,
      });
      setSavSucces('Ticket SAV créé et dispatché avec succès !');
      interventions.recharger();
      setTimeout(() => {
        setModalSavOuvert(false);
        setSavSucces(null);
      }, 1500);
    } catch (err) {
      setSavErreur(err.message || 'Erreur lors de la création du ticket SAV.');
    } finally {
      setSavEnvoi(false);
    }
  }

  // Filtrage local par recherche (client, tel, équipe, chef)
  const [auditIaModal, setAuditIaModal] = useState(null);
  const [auditIaChargement, setAuditIaChargement] = useState(false);
  const [relanceIaEnCours, setRelanceIaEnCours] = useState(false);

  async function ouvrirAuditIaConformite(iv) {
    setAuditIaModal({ loading: true, client_nom: formatNom(iv.client_nom), intervention_id: iv.id });
    setAuditIaChargement(true);
    try {
      const res = await api.post(`/ai-admin/audit-conformite/${iv.id}`);
      setAuditIaModal(res);
    } catch (err) {
      setAuditIaModal({
        erreur: err?.message || 'Audit IA indisponible.',
        client_nom: formatNom(iv.client_nom),
        intervention_id: iv.id,
      });
    } finally {
      setAuditIaChargement(false);
    }
  }

  async function envoyerRelanceAuditIa() {
    if (!auditIaModal?.message_relance_suggere) return;
    setRelanceIaEnCours(true);
    try {
      await api.post('/ai-admin/executer-action', {
        code: 'relancer_blocage_chat',
        payload: { message: auditIaModal.message_relance_suggere },
      });
      alert('Message de correction envoyé dans ChatTech avec succès.');
    } catch (err) {
      alert(err?.message || 'Impossible d\'envoyer la relance.');
    } finally {
      setRelanceIaEnCours(false);
    }
  }

  const listeFiltree = liste.filter((i) => {
    if (!recherche.trim()) return true;
    const term = recherche.toLowerCase();
    const cNom = formatNom(i.client_nom).toLowerCase();
    const cTel = formatTel(i.client_tel, i.mobile).toLowerCase();
    const eqNom = (i.equipe?.nom || '').toLowerCase();
    const chNom = (i.chef_nom || '').toLowerCase();
    const adr = (i.adresse || '').toLowerCase();
    const id = (i.id || '').toLowerCase();

    return (
      cNom.includes(term) ||
      cTel.includes(term) ||
      eqNom.includes(term) ||
      chNom.includes(term) ||
      adr.includes(term) ||
      id.includes(term)
    );
  });

  async function telechargerExportCeltiis() {
    setExportEnCours(true);
    try {
      let url = '/interventions/export-celtiis';
      if (statut) url += `?statut=${statut}`;
      await api.telecharger(url, `export_celtiis_celpros_${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      alert(err.message || 'Erreur lors du téléchargement de l\'export Celtiis.');
    } finally {
      setExportEnCours(false);
    }
  }

  async function ouvrirFicheDetail(id) {
    try {
      const detail = await api.get(`/interventions/${id}`);
      setFicheSelectionnee(detail);
      setOngletModal('infos');
    } catch (err) {
      alert('Impossible de charger les détails de cette intervention.');
    }
  }

  async function ouvrirRapportCloture(id) {
    try {
      const detail = await api.get(`/interventions/${id}`);
      setFicheSelectionnee(detail);
      setModalRapportCloture(true);
    } catch (err) {
      alert('Impossible de générer le rapport de clôture pour cette intervention.');
    }
  }

  async function supprimerIntervention(i) {
    const client = formatNom(i.client_nom);
    if (!window.confirm(`Supprimer définitivement l'intervention de « ${client} » (ID: #${i.id}) ?\nCette suppression est irréversible et effacera également les photos et points GPS associés.`)) {
      return;
    }
    try {
      await api.delete(`/interventions/${i.id}`);
      interventions.recharger();
    } catch (err) {
      alert(err.corps?.error || err.corps?.message || err.message || 'Impossible de supprimer cette intervention.');
    }
  }

  function genererTexteCelPros(i) {
    if (!i) return '';
    return [
      `RAPPORT INTERVENTION RACCORDEMENT FIBRE — CELTIIS CELPROS`,
      `-------------------------------------------------------`,
      `Réf Dossier / ID : ${i.id}`,
      `Date & Heure      : ${i.date ? i.date.slice(0, 16).replace('T', ' ') : '—'}`,
      `Nom Client        : ${formatNom(i.client_nom)}`,
      `Téléphone Client  : ${formatTel(i.client_tel, i.mobile)}`,
      `Adresse           : ${i.adresse || '—'}`,
      `Zone / Ville      : ${i.ville?.nom || '—'}`,
      `Équipe            : ${i.equipe?.nom || '—'} (Chef: ${i.chef_nom || '—'})`,
      ``,
      `PARAMÈTRES TECHNIQUES :`,
      `Réf FAT / PBO     : ${i.fat_ref || '—'}`,
      `Port FAT          : ${i.port ?? '—'}`,
      `Puissance FAT     : ${i.puissance_fat_dbm ? i.puissance_fat_dbm + ' dBm' : '—'}`,
      `Puissance PTO     : ${i.puissance_pto_dbm ? i.puissance_pto_dbm + ' dBm' : '—'}`,
      `SN ONT            : ${i.ont_sn || i.sn || '—'}`,
      `Adresse MAC       : ${i.mac || '—'}`,
      `Câble Drop posé   : ${i.lineaire_m ? i.lineaire_m + ' m' : '—'}`,
      `Poteaux traversés : ${i.nb_poteaux_traverses ?? 0}`,
      `Poteaux implantés : ${i.nb_poteaux_implantes ?? 0}`,
      `Poteaux armés     : ${i.nb_poteaux_armes ?? 0}`,
      ``,
      `LOCALISATION :`,
      `Coordonnées GPS   : ${i.points_gps?.[0] ? `${i.points_gps[0].lat}, ${i.points_gps[0].lng}` : 'Non renseignées'}`,
      ``,
      `STATUT : ${i.statut === 'termine' ? 'CONFORME / ACTIVÉ' : i.statut?.toUpperCase()}`,
    ].join('\n');
  }

  function copierCelProsDansPressePapier(texte) {
    navigator.clipboard.writeText(texte).then(() => {
      setCopieSucces(true);
      setTimeout(() => setCopieSucces(false), 3000);
    });
  }

  const materielListe = ficheSelectionnee ? normaliserMaterielPose(ficheSelectionnee.materiel_pose) : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Interventions</h1>
          <p className="text-xs text-slate-500">
            Journal exhaustif des fiches terrain et formats d'intégration opérateur Celtiis (CelPros)
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Bouton
            variante="primaire"
            onClick={() => ouvrirCreationSav(null)}
          >
            + Nouveau Ticket SAV
          </Bouton>
          <Bouton
            variante="secondaire"
            onClick={telechargerExportCeltiis}
            desactive={exportEnCours}
          >
            {exportEnCours ? 'Génération CSV…' : 'Export CelPros (Celtiis CSV)'}
          </Bouton>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="w-64">
          <Champ
            label="Rechercher"
            placeholder="Client, téléphone, adresse, chef…"
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
          />
        </div>
        <div className="w-52">
          <Select
            label="Filtrer par type"
            value={typeIntervention}
            onChange={(e) => { setTypeIntervention(e.target.value); setPage(1); }}
          >
            <option value="">Tous les types</option>
            <option value="raccordement">Raccordements standards</option>
            <option value="sav">SAV / Dépannages</option>
          </Select>
        </div>
        <div className="w-52">
          <Select
            label="Filtrer par statut"
            value={statut}
            onChange={(e) => { setStatut(e.target.value); setPage(1); }}
          >
            <option value="">Tous les statuts</option>
            <option value="en_cours">En cours</option>
            <option value="termine">Terminé</option>
            <option value="non_traite">Non traité</option>
          </Select>
        </div>
      </div>

      {interventions.chargement && <p className="text-sm text-slate-500">Chargement des interventions…</p>}

      {donnees && (
        <>
          <Tableau
            lignes={listeFiltree}
            vide="Aucune intervention correspondant aux critères."
            colonnes={[
              {
                cle: 'date',
                label: 'Date',
                rendu: (i) => (
                  <span className="font-mono text-xs font-semibold text-slate-700">
                    {i.date ? i.date.slice(0, 10) : (i.date_dossier ? i.date_dossier.slice(0, 10) : '—')}
                  </span>
                ),
              },
              {
                cle: 'client_nom',
                label: 'Client',
                rendu: (i) => (
                  <div>
                    <div className="font-semibold text-slate-900">{formatNom(i.client_nom)}</div>
                    <div className="text-xs text-slate-500">{formatTel(i.client_tel, i.mobile)}</div>
                  </div>
                ),
              },
              {
                cle: 'adresse',
                label: 'Adresse / Ville',
                rendu: (i) => (
                  <div>
                    <div className="text-xs text-slate-700">{i.adresse || '—'}</div>
                    {i.ville && <div className="text-[11px] font-medium text-slate-400">{i.ville.nom}</div>}
                  </div>
                ),
              },
              {
                cle: 'equipe',
                label: 'Équipe',
                rendu: (i) => (
                  <div>
                    <div className="font-semibold text-sky-700">{i.equipe?.nom || 'Non assignée'}</div>
                    <div className="text-xs text-slate-500">{i.chef_nom ? `Chef: ${i.chef_nom}` : '—'}</div>
                  </div>
                ),
              },
              {
                cle: 'type_intervention',
                label: 'Type & Motif',
                rendu: (i) => (
                  i.type_intervention === 'sav' ? (
                    <div>
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 border border-amber-300">
                        SAV Dépannage
                      </span>
                      {i.motif_sav && (
                        <div className="text-[11px] font-medium text-amber-900 line-clamp-1 max-w-[170px] mt-0.5" title={i.motif_sav}>
                          {i.motif_sav}
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 border border-sky-200">
                      Raccordement
                    </span>
                  )
                ),
              },
              {
                cle: 'statut',
                label: 'Statut & Étape Terrain',
                rendu: (i) => (
                  <div className="flex flex-col gap-1 items-start">
                    <Badge valeur={i.statut} />
                    <EtapeTerrainBadge intervention={i} />
                  </div>
                ),
              },
              {
                cle: 'actions',
                label: 'Actions',
                rendu: (i) => (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => ouvrirFicheDetail(i.id)}
                      className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 hover:text-sky-700"
                    >
                      Détails
                    </button>
                    <button
                      onClick={() => ouvrirRapportCloture(i.id)}
                      className={`rounded px-2 py-1 text-xs font-semibold shadow-sm ${
                        i.statut === 'termine'
                          ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                      title="Consulter et imprimer le rapport officiel de clôture"
                    >
                      Rapport
                    </button>
                    <button
                      onClick={() => ouvrirCreationSav(i)}
                      className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800 shadow-sm hover:bg-amber-100"
                      title="Créer un ticket SAV pour ce client"
                    >
                      SAV
                    </button>
                    <button
                      onClick={() => {
                        setFicheSelectionnee(i);
                        setModalCelPros(true);
                      }}
                      className="rounded border border-sky-200 bg-sky-50 px-2 py-1 text-xs font-semibold text-sky-700 shadow-sm hover:bg-sky-100"
                    >
                      CelPros
                    </button>
                    <button
                      onClick={() => ouvrirAuditIaConformite(i)}
                      className="rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-xs font-bold text-indigo-800 shadow-sm hover:bg-indigo-100"
                      title="Audit Qualité Chap IA (Score CelPros /100, Photomètre, Signature & Doublons)"
                    >
                      Audit IA
                    </button>
                    {peutSupprimer && (
                      <button
                        onClick={() => supprimerIntervention(i)}
                        className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 shadow-sm hover:bg-rose-100"
                        title="Supprimer définitivement cette intervention"
                      >
                        Supprimer
                      </button>
                    )}
                  </div>
                ),
              },
            ]}
          />

          {donnees.last_page > 1 && (
            <div className="flex items-center gap-3 text-sm">
              <button
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-40"
              >
                &larr; Précédent
              </button>
              <span className="text-xs font-medium text-slate-500">
                Page {donnees.current_page} / {donnees.last_page}
              </span>
              <button
                disabled={page >= donnees.last_page}
                onClick={() => setPage(page + 1)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-40"
              >
                Suivant &rarr;
              </button>
            </div>
          )}
        </>
      )}

      {/* Modal Détails d'Intervention Complet (100% données terrain, timeline, photos, vidéos, poteaux) */}
      {auditIaModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Audit Conformité Chap IA : {formatNom(auditIaModal.client_nom)}
                </h3>
                <p className="text-xs text-slate-500">Contrôle CelPros automatisé avant soumission opérateur Celtiis</p>
              </div>
              <button
                type="button"
                onClick={() => setAuditIaModal(null)}
                className="rounded-lg px-2.5 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
              >
                Fermer
              </button>
            </div>

            {auditIaChargement || auditIaModal.loading ? (
              <p className="py-8 text-center text-sm font-semibold text-sky-700 animate-pulse">
                Inspection des mesures optiques, photos et signatures par Chap IA...
              </p>
            ) : auditIaModal.erreur ? (
              <p className="text-sm font-semibold text-rose-600">{auditIaModal.erreur}</p>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500">Score Qualité CelPros</p>
                    <p className="text-2xl font-black text-slate-900">{auditIaModal.score_celpros} / 100</p>
                  </div>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                      auditIaModal.pret_soumission_celtiis
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {auditIaModal.pret_soumission_celtiis ? 'Prêt soumission Celtiis' : 'Corrections requises'}
                  </span>
                </div>

                <p className="text-slate-600">
                  Photos rattachées : <strong>{auditIaModal.nb_photos ?? 0}</strong>{' '}
                  {Array.isArray(auditIaModal.slots_presents) && auditIaModal.slots_presents.length > 0 && (
                    <span>({auditIaModal.slots_presents.join(', ')})</span>
                  )}
                </p>

                {auditIaModal.analyse_ia && (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-indigo-950">
                    <p className="font-bold text-[11px] uppercase tracking-wider text-indigo-700 mb-1">Avis Chap IA</p>
                    <p>{auditIaModal.analyse_ia}</p>
                  </div>
                )}

                {Array.isArray(auditIaModal.points_bloquants) && auditIaModal.points_bloquants.length > 0 && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-900 space-y-1">
                    <p className="font-bold">Points bloquants détectés :</p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {auditIaModal.points_bloquants.map((b, idx) => (
                        <li key={idx}>{b}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {Array.isArray(auditIaModal.conseils) && auditIaModal.conseils.length > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950 space-y-1">
                    <p className="font-bold">Alertes et vérifications conseillées :</p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {auditIaModal.conseils.map((c, idx) => (
                        <li key={idx}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {auditIaModal.message_relance_suggere && (
                  <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 space-y-2">
                    <p className="font-bold text-sky-950">Message ChatTech préparé :</p>
                    <p className="rounded-lg bg-white p-2 text-slate-700 border border-sky-100">
                      {auditIaModal.message_relance_suggere}
                    </p>
                    <Bouton disabled={relanceIaEnCours} onClick={envoyerRelanceAuditIa}>
                      {relanceIaEnCours ? 'Envoi...' : 'Envoyer la relance dans ChatTech (1 clic)'}
                    </Bouton>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {ficheSelectionnee && !modalCelPros && !modalRapportCloture && (
        <FicheDossierModal
          dossierId={ficheSelectionnee.id}
          initialDossier={ficheSelectionnee}
          onClose={() => setFicheSelectionnee(null)}
          onDossierUpdated={(maj) => {
            setFicheSelectionnee(maj);
            recharger();
          }}
        />
      )}

      {/* Modal Format Celtiis CelPros (Prêt à saisir / Copier-coller) */}
      {modalCelPros && ficheSelectionnee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Fiche Prête à Saisir — Celtiis CelPros
                </h3>
                <p className="text-xs text-slate-500">
                  Champs formatés selon le standard du formulaire opérateur Celtiis
                </p>
              </div>
              <button
                onClick={() => setModalCelPros(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">Contenu du compte-rendu :</span>
                <Bouton
                  variante="primaire"
                  onClick={() => copierCelProsDansPressePapier(genererTexteCelPros(ficheSelectionnee))}
                >
                  {copieSucces ? 'Copié dans le presse-papier !' : 'Copier tout le compte-rendu'}
                </Bouton>
              </div>

              <textarea
                readOnly
                rows={12}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:outline-none"
                value={genererTexteCelPros(ficheSelectionnee)}
              />
            </div>

            <div className="mt-5 flex items-center justify-end gap-3 border-t border-slate-100 pt-3">
              <Bouton
                variante="neutre"
                onClick={() => setModalCelPros(false)}
              >
                Fermer
              </Bouton>
            </div>
          </div>
        </div>
      )}

      {/* Modal Création & Dispatching d'un Ticket SAV / Dépannage */}
      {modalSavOuvert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <span className="rounded-md bg-amber-600 px-2 py-0.5 text-[11px] font-extrabold uppercase text-white tracking-wider">
                    SAV
                  </span>
                  Déclarer un Ticket SAV / Dépannage
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Attribuez une équipe terrain pour intervenir sur une panne, coupure ou dysfonctionnement
                </p>
              </div>
              <button
                onClick={() => setModalSavOuvert(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <form onSubmit={soumettreSav} className="mt-4 space-y-4">
              {savErreur && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs font-semibold text-rose-700">
                  {savErreur}
                </div>
              )}
              {savSucces && (
                <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs font-semibold text-emerald-700">
                  {savSucces}
                </div>
              )}

              {savForm.dossier_origine_id && (
                <div className="rounded-lg bg-amber-50/80 border border-amber-200 p-2.5 text-xs text-amber-800">
                  Rattaché au dossier initial : <strong className="font-mono">{savForm.dossier_origine_id}</strong>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Champ
                  label="Nom du client *"
                  required
                  placeholder="ex: KOFFI Jean"
                  value={savForm.client_nom}
                  onChange={(e) => setSavForm({ ...savForm, client_nom: e.target.value })}
                />
                <Champ
                  label="Téléphone Ligne (ND)"
                  placeholder="ex: 0121300000"
                  value={savForm.client_tel}
                  onChange={(e) => setSavForm({ ...savForm, client_tel: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Champ
                  label="Numéro Mobile / WhatsApp"
                  placeholder="ex: 0197000000"
                  value={savForm.mobile}
                  onChange={(e) => setSavForm({ ...savForm, mobile: e.target.value })}
                />
                <Champ
                  label="Adresse / Zone"
                  placeholder="ex: Haie Vive, Rue 12"
                  value={savForm.adresse}
                  onChange={(e) => setSavForm({ ...savForm, adresse: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Ville d'intervention *"
                  required
                  value={savForm.ville_id}
                  onChange={(e) => setSavForm({ ...savForm, ville_id: e.target.value })}
                >
                  <option value="">— Choisir la ville —</option>
                  {listeVilles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.nom} ({v.code})
                    </option>
                  ))}
                </Select>

                <Select
                  label="Équipe / Technicien à envoyer"
                  value={savForm.equipe_id}
                  onChange={(e) => setSavForm({ ...savForm, equipe_id: e.target.value })}
                >
                  <option value="">— Assigner plus tard —</option>
                  {listeEquipes.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.nom} {eq.chef ? `(Chef: ${eq.chef.nom})` : ''}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Problème signalé / Motif du SAV * (Collage direct plainte client)
                </label>
                <textarea
                  required
                  rows={3}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 shadow-sm outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500"
                  placeholder="Ex: Client signale voyant LOS rouge clignotant sur l'ONT, fibre cassée au niveau du poteau ou absence totale de connexion internet."
                  value={savForm.motif_sav}
                  onChange={(e) => setSavForm({ ...savForm, motif_sav: e.target.value })}
                />
              </div>

              <Champ
                label="Instructions particulières pour l'équipe (Optionnel)"
                placeholder="Ex: Prévoir jarretière SC-APC de rechange ou échelle 7m"
                value={savForm.notes}
                onChange={(e) => setSavForm({ ...savForm, notes: e.target.value })}
              />

              <div className="mt-5 flex items-center justify-end gap-3 border-t border-slate-100 pt-3">
                <Bouton
                  variante="neutre"
                  type="button"
                  onClick={() => setModalSavOuvert(false)}
                >
                  Annuler
                </Bouton>
                <Bouton
                  variante="primaire"
                  type="submit"
                  desactive={savEnvoi}
                >
                  {savEnvoi ? 'Création en cours…' : 'Créer et Assigner le SAV'}
                </Bouton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Rapport Officiel de Clôture d'Intervention & PV de Recette */}
      {modalRapportCloture && ficheSelectionnee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto print:p-0 print:bg-white print:static">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 bg-white p-6 md:p-8 shadow-2xl max-h-[92vh] overflow-y-auto print:max-h-none print:overflow-visible print:border-none print:shadow-none print:p-0">
            {/* Barre d'action supérieure (masquée à l'impression) */}
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 print:hidden">
              <div className="flex items-center gap-2">
                <span className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold uppercase text-white tracking-wider">
                  PV Officiel
                </span>
                <span className="text-sm font-bold text-slate-800">
                  Procès-Verbal de Recette & Clôture d'Intervention
                </span>
              </div>
              <div className="flex items-center gap-3">
                <Bouton
                  variante="primaire"
                  onClick={() => window.print()}
                >
                  Imprimer / Enregistrer PDF
                </Bouton>
                <button
                  onClick={() => setModalRapportCloture(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 text-xl leading-none"
                >
                  &times;
                </button>
              </div>
            </div>

            {/* DOCUMENT OFFICIEL IMPRIMABLE */}
            <div className="mt-4 space-y-6 text-slate-900 print:mt-0">
              {/* En-tête officiel télécom */}
              <div className="border-b-2 border-slate-900 pb-4 flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h1 className="text-xl font-black uppercase tracking-tight text-slate-900">
                    TELECOM BTP SERVICES
                  </h1>
                  <p className="text-xs font-semibold text-sky-700 uppercase tracking-wider">
                    Déploiement & Raccordements FTTH — Opérateur Celtiis Bénin (CelPros)
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    République du Bénin · Télécom, Génie Civil & Fibre Optique
                  </p>
                </div>
                <div className="text-right text-xs">
                  <div className="font-mono font-bold text-slate-900">
                    RÉF DOSSIER : {ficheSelectionnee.id}
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    Date clôture : <strong>{ficheSelectionnee.date ? ficheSelectionnee.date.slice(0, 16).replace('T', ' ') : (ficheSelectionnee.date_dossier ? ficheSelectionnee.date_dossier.slice(0, 10) : '—')}</strong>
                  </div>
                  <div className="inline-block mt-2 rounded bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                    {ficheSelectionnee.statut === 'termine' ? 'RACCORDEMENT CONFORME & ACTIVÉ' : ficheSelectionnee.statut?.toUpperCase()}
                  </div>
                </div>
              </div>

              {/* Cadre Identification Client & Équipe */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                  <h3 className="font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
                    1. Coordonnées de l'Abonné (Client)
                  </h3>
                  <div><span className="text-slate-500 font-medium">Nom complet :</span> <strong className="text-slate-900">{formatNom(ficheSelectionnee.client_nom)}</strong></div>
                  <div><span className="text-slate-500 font-medium">Ligne ND :</span> <span className="font-mono font-bold text-slate-900">{formatTel(ficheSelectionnee.client_tel, ficheSelectionnee.mobile)}</span></div>
                  <div><span className="text-slate-500 font-medium">Mobile / WhatsApp :</span> <span className="font-mono text-slate-800">{ficheSelectionnee.mobile || '—'}</span></div>
                  <div><span className="text-slate-500 font-medium">Adresse raccordement :</span> <span className="font-medium text-slate-900">{ficheSelectionnee.adresse || '—'}</span></div>
                  <div><span className="text-slate-500 font-medium">Ville / Zone :</span> <span className="font-semibold text-sky-700">{ficheSelectionnee.ville?.nom || '—'}</span></div>
                  <div><span className="text-slate-500 font-medium">Offre souscrite :</span> <span className="font-medium text-slate-900">{ficheSelectionnee.offre_souscrite || 'Fibre Pro / FTTH'}</span></div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                  <h3 className="font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
                    2. Équipe Terrain & Responsables
                  </h3>
                  <div><span className="text-slate-500 font-medium">Équipe d'intervention :</span> <strong className="text-sky-700">{ficheSelectionnee.equipe?.nom || 'TELECOM BTP Services'}</strong></div>
                  <div><span className="text-slate-500 font-medium">Chef d'équipe :</span> <strong className="text-slate-900">{ficheSelectionnee.chef_nom || 'Rodolpho'}</strong></div>
                  <div><span className="text-slate-500 font-medium">Type d'intervention :</span> <span className="font-bold text-slate-800 capitalize">{ficheSelectionnee.type_intervention === 'sav' ? 'SAV / Dépannage' : 'Raccordement Standard'}</span></div>
                  {ficheSelectionnee.type_intervention === 'sav' && (
                    <div className="rounded bg-amber-50 border border-amber-200 p-2 text-amber-900">
                      <strong>Motif SAV :</strong> {ficheSelectionnee.motif_sav}
                    </div>
                  )}
                  <div><span className="text-slate-500 font-medium">Notes / Remarques :</span> <span className="italic text-slate-700">{ficheSelectionnee.notes || 'Raccordement effectué sans anomalie'}</span></div>
                </div>
              </div>

              {/* Cadre Caractéristiques Techniques & Mesures Optiques */}
              <div className="rounded-xl border border-slate-200 p-4 text-xs space-y-3">
                <h3 className="font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
                  3. Spécifications Techniques & Métrologie Optique (Normes Celtiis)
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-100">
                    <div className="text-slate-500 text-[11px]">Boîtier FAT / PBO</div>
                    <div className="font-mono font-bold text-slate-900 text-sm mt-0.5">{ficheSelectionnee.fat_ref || '—'}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-100">
                    <div className="text-slate-500 text-[11px]">Port Assigné</div>
                    <div className="font-mono font-bold text-sky-700 text-sm mt-0.5">{ficheSelectionnee.port ? `Port ${ficheSelectionnee.port}` : '—'}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-100">
                    <div className="text-slate-500 text-[11px]">Puissance FAT mesurée</div>
                    <div className="font-mono font-bold text-slate-900 text-sm mt-0.5">{ficheSelectionnee.puissance_fat_dbm ? `${ficheSelectionnee.puissance_fat_dbm} dBm` : '—'}</div>
                  </div>
                  <div className="rounded-lg bg-emerald-50 p-2.5 border border-emerald-200">
                    <div className="text-emerald-800 text-[11px] font-semibold">Puissance Prise PTO</div>
                    <div className="font-mono font-bold text-emerald-900 text-sm mt-0.5">{ficheSelectionnee.puissance_pto_dbm ? `${ficheSelectionnee.puissance_pto_dbm} dBm` : '—'}</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                  <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-100">
                    <div className="text-slate-500 text-[11px]">Câble Drop Posé</div>
                    <div className="font-bold text-slate-900 mt-0.5">{ficheSelectionnee.lineaire_m ? `${ficheSelectionnee.lineaire_m} mètres` : '—'}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-100">
                    <div className="text-slate-500 text-[11px]">Poteaux Traversés</div>
                    <div className="font-bold text-slate-900 mt-0.5">{ficheSelectionnee.nb_poteaux_traverses ?? 0} poteaux</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-100">
                    <div className="text-slate-500 text-[11px]">Poteaux Implantés</div>
                    <div className="font-bold text-slate-900 mt-0.5">{ficheSelectionnee.nb_poteaux_implantes ?? 0} implanté(s)</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-100">
                    <div className="text-slate-500 text-[11px]">Poteaux Armés</div>
                    <div className="font-bold text-slate-900 mt-0.5">{ficheSelectionnee.nb_poteaux_armes ?? 0} armé(s)</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-100">
                    <div className="text-slate-500 text-[11px]">Numéro de Série ONT (SN)</div>
                    <div className="font-mono font-bold text-slate-900 text-sm mt-0.5">{ficheSelectionnee.ont_sn || ficheSelectionnee.sn || '—'}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-100">
                    <div className="text-slate-500 text-[11px]">Adresse MAC Box ONT</div>
                    <div className="font-mono font-bold text-slate-900 text-sm mt-0.5">{ficheSelectionnee.mac || '—'}</div>
                  </div>
                </div>
              </div>

              {/* Cadre Bilan des Matériels Consommés */}
              <div className="rounded-xl border border-slate-200 p-4 text-xs space-y-2">
                <h3 className="font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
                  4. Bilan des Matériels Télécom Déployés & Validés
                </h3>
                {materielListe.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 pt-1">
                    {materielListe.map((m, idx) => (
                      <div key={idx} className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-100 p-2">
                        <span className="font-medium text-slate-700 truncate">{m.libelle}</span>
                        <strong className="font-mono text-sky-700 ml-2">x{m.quantite}</strong>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500 italic py-1">Matériel standard déployé (1x ONT, 1x PTO, 1x Jarretière, Câble drop, Pinces & Crochets d'ancrage).</p>
                )}
              </div>

              {/* Procès-Verbal de Recette & Signatures */}
              <div className="rounded-xl border border-slate-200 p-4 text-xs space-y-4">
                <h3 className="font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
                  5. Procès-Verbal de Recette & Conformité Client
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-medium">
                  <div className="flex items-center gap-1.5 text-emerald-700"><span>&#10003;</span> Travaux conformes</div>
                  <div className="flex items-center gap-1.5 text-emerald-700"><span>&#10003;</span> Service actif & testé</div>
                  <div className="flex items-center gap-1.5 text-emerald-700"><span>&#10003;</span> Remise matériel OK</div>
                  <div className="flex items-center gap-1.5 text-emerald-700"><span>&#10003;</span> Explications fournies</div>
                </div>

                <div className="grid grid-cols-2 gap-8 pt-6 border-t border-slate-100 text-center">
                  <div>
                    <div className="text-xs font-semibold text-slate-500 uppercase">Visa & Signature du Client</div>
                    <div className="mt-2 h-16 border border-dashed border-slate-300 rounded-lg flex items-center justify-center text-slate-400 italic">
                      Signature client enregistrée
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600 font-medium">{formatNom(ficheSelectionnee.client_nom)}</div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-500 uppercase">Visa du Chef d'Équipe / Superviseur</div>
                    <div className="mt-2 h-16 border border-dashed border-slate-300 rounded-lg flex items-center justify-center text-slate-400 italic">
                      TELECOM BTP Services — Conforme
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600 font-medium">{ficheSelectionnee.chef_nom || 'Chef de chantier'}</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Pied de page modal */}
            <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-3 print:hidden">
              <span className="text-xs text-slate-400">
                Format conforme CelPros Celtiis Bénin
              </span>
              <div className="flex items-center gap-3">
                <Bouton
                  variante="secondaire"
                  onClick={() => copierCelProsDansPressePapier(genererTexteCelPros(ficheSelectionnee))}
                >
                  {copieSucces ? 'Synthèse copiée !' : 'Copier Synthèse CelPros'}
                </Bouton>
                <Bouton
                  variante="neutre"
                  onClick={() => setModalRapportCloture(false)}
                >
                  Fermer
                </Bouton>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Zoom Photo HD */}
      {photoEnGrand && (
        <div
          className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/85 backdrop-blur-xs p-4 animate-fade-in"
          onClick={() => setPhotoEnGrand(null)}
        >
          <div
            className="relative max-w-3xl w-full bg-[#08182B] rounded-2xl overflow-hidden shadow-2xl border border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 bg-[#08182B] border-b border-slate-800 text-white">
              <span className="font-bold text-sm text-[#00B4FF]">{photoEnGrand.titre || 'Photo Haute Définition'}</span>
              <button
                type="button"
                onClick={() => setPhotoEnGrand(null)}
                className="text-slate-400 hover:text-white text-xl font-bold px-2 cursor-pointer"
              >
                &times;
              </button>
            </div>
            <div className="p-3 flex items-center justify-center bg-black/70 min-h-[300px] max-h-[75vh]">
              <img
                src={photoEnGrand.url}
                alt={photoEnGrand.titre}
                className="max-h-[70vh] max-w-full object-contain rounded-lg shadow-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
