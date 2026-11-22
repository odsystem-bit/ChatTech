import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Badge, EtapePraxedoBadge, Bouton, useCharge } from '../components/ui.jsx';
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

export default function Supervision() {
  const navigate = useNavigate();
  const [derniereMaj, setDerniereMaj] = useState(new Date());
  const [equipeApercu, setEquipeApercu] = useState(null);
  const [dossierConsultation, setDossierConsultation] = useState(null);

  // Filtres d'export pour Superviseur / Coordonnateur
  const [exportEquipeId, setExportEquipeId] = useState('all');
  const [exportPeriode, setExportPeriode] = useState('cumulatif');

  function telechargerRapportPdf() {
    let url = 'https://fibretrack.mantota.com/api/pdf.php?action=';
    if (exportPeriode === 'cumulatif') {
      url += 'pdf_cumulatif';
    } else {
      url += `pdf_mois&mois=${exportPeriode}`;
    }
    if (exportEquipeId && exportEquipeId !== 'all') {
      url += `&equipe_id=${exportEquipeId}`;
    }
    window.open(url, '_blank');
  }

  function telechargerPointExcel() {
    let url = 'https://fibretrack.mantota.com/api/excel_hebdo.php?action=';
    if (exportPeriode === 'cumulatif') {
      url += 'export_cumulatif';
    } else {
      url += `export_mois&mois=${exportPeriode}`;
    }
    if (exportEquipeId && exportEquipeId !== 'all') {
      url += `&equipe_id=${exportEquipeId}`;
    }
    window.open(url, '_blank');
  }

  // Données temps réel
  const equipes = useCharge(() => api.get('/equipes'));
  const villes = useCharge(() => api.get('/villes'));
  const dossiers = useCharge(() => api.get('/dossiers/du-jour'));
  const epiJour = useCharge(() => api.get('/epi/jour'));
  const alertesStock = useCharge(() => api.get('/stock/alertes'));
  const stock = useCharge(() => api.get('/stock'));

  // Rafraîchissement automatique toutes les 30 secondes
  useEffect(() => {
    const timer = setInterval(() => {
      equipes.recharger();
      dossiers.recharger();
      epiJour.recharger();
      alertesStock.recharger();
      stock.recharger();
      setDerniereMaj(new Date());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  function forcerRafraichissement() {
    equipes.recharger();
    dossiers.recharger();
    epiJour.recharger();
    alertesStock.recharger();
    stock.recharger();
    setDerniereMaj(new Date());
  }

  const listeEquipes = Array.isArray(equipes.data) ? equipes.data : (equipes.data?.data ?? []);
  const listeVilles = Array.isArray(villes.data) ? villes.data : (villes.data?.data ?? []);
  const listeDossiers = Array.isArray(dossiers.data?.dossiers)
    ? dossiers.data.dossiers
    : (Array.isArray(dossiers.data) ? dossiers.data : []);
  const listeEpi = Array.isArray(epiJour.data) ? epiJour.data : (epiJour.data?.data ?? []);
  const listeAlertes = Array.isArray(alertesStock.data) ? alertesStock.data : (alertesStock.data?.data ?? []);

  // Métriques du jour
  const totalDossiers = listeDossiers.length;
  const dossiersTermines = listeDossiers.filter((d) => d.statut === 'termine').length;
  const dossiersEnCours = listeDossiers.filter((d) => d.statut === 'en_cours').length;
  const dossiersNonTraites = listeDossiers.filter((d) => d.statut_distribution === 'non_traite').length;
  const dossiersADispatcher = listeDossiers.filter((d) => d.statut_distribution === 'a_dispatcher').length;

  const tauxCompletion = totalDossiers > 0 ? Math.round((dossiersTermines / totalDossiers) * 100) : 0;

  // Calcul du statut par équipe
  const equipesOps = listeEquipes.map((eq) => {
    const epi = listeEpi.find((e) => e.equipe_id === eq.id);
    const dossiersEquipe = listeDossiers.filter((d) => d.equipe_id === eq.id);
    const termines = dossiersEquipe.filter((d) => d.statut === 'termine').length;
    const enCours = dossiersEquipe.find((d) => d.statut === 'en_cours');

    return {
      ...eq,
      epiStatut: epi ? epi.statut : 'non_envoye',
      epiPhotoUrl: epi?.photo_url,
      totalDossiers: dossiersEquipe.length,
      dossiersTermines: termines,
      dossierActif: enCours,
    };
  });

  return (
    <div className="space-y-6">
      {/* En-tête avec métriques et dernière MAJ */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Cockpit de Supervision</h1>
          <p className="text-xs text-slate-500">
            Suivi opérationnel en temps réel des équipes terrain, conformité EPI et avancement des dossiers
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-400 font-mono">
            Dernière mise à jour : {derniereMaj.toLocaleTimeString()}
          </span>
          <Bouton variante="neutre" onClick={forcerRafraichissement}>
            Rafraîchir
          </Bouton>
        </div>
      </div>

      {/* Barre d'Export PDF & Excel pour Superviseur / Coordonnateur */}
      <div className="rounded-xl border border-sky-200 bg-gradient-to-r from-sky-50 via-white to-blue-50 p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-sky-950 flex items-center gap-2">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="text-sky-700">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                <polyline points="14 2 14 8 20 8"/>
                <line x1="16" y1="13" x2="8" y2="13"/>
                <line x1="16" y1="17" x2="8" y2="17"/>
              </svg>
              Génération des Rapports & Points d'Activité
            </h3>
            <p className="text-xs text-slate-500">
              Téléchargez le rapport officiel (PDF) ou l'export de données (Excel) par équipe ou consolidé
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={exportEquipeId}
              onChange={(e) => setExportEquipeId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs outline-none focus:border-sky-500"
            >
              <option value="all">Toutes les équipes (Point Global)</option>
              {listeEquipes.map((eq) => (
                <option key={eq.id} value={eq.id}>Équipe : {eq.nom}</option>
              ))}
            </select>

            <select
              value={exportPeriode}
              onChange={(e) => setExportPeriode(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs outline-none focus:border-sky-500"
            >
              <option value="cumulatif">Point Cumulé (114 dossiers clôturés)</option>
              <option value="2026-11">Novembre 2026 (15 dossiers)</option>
              <option value="2026-10">Octobre 2026 (63 dossiers)</option>
              <option value="2026-09">Septembre 2026 (36 dossiers)</option>
            </select>

            <button
              type="button"
              onClick={telechargerRapportPdf}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white px-3 py-1.5 text-xs font-bold shadow-xs transition-colors cursor-pointer"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              Télécharger PDF
            </button>

            <button
              type="button"
              onClick={telechargerPointExcel}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-bold shadow-xs transition-colors cursor-pointer"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              Télécharger Excel
            </button>
          </div>
        </div>
      </div>

      {/* Cartes KPI */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <span className="text-xs font-semibold uppercase text-slate-500">Équipes Terrain</span>
          <div className="mt-1 text-2xl font-bold text-slate-900">{listeEquipes.length}</div>
          <div className="text-[11px] text-slate-400 font-medium">Déployées aujourd'hui</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <span className="text-xs font-semibold uppercase text-slate-500">Dossiers Total</span>
          <div className="mt-1 text-2xl font-bold text-slate-900">{totalDossiers}</div>
          <div className="text-[11px] text-sky-700 font-medium">{dossiersADispatcher} à dispatcher</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <span className="text-xs font-semibold uppercase text-slate-500">En Cours</span>
          <div className="mt-1 text-2xl font-bold text-amber-600">{dossiersEnCours}</div>
          <div className="text-[11px] text-slate-400 font-medium">Sur chantiers</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <span className="text-xs font-semibold uppercase text-slate-500">Terminés</span>
          <div className="mt-1 text-2xl font-bold text-emerald-600">{dossiersTermines}</div>
          <div className="text-[11px] text-emerald-700 font-medium">{tauxCompletion}% d'achèvement</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <span className="text-xs font-semibold uppercase text-slate-500">Non Traités</span>
          <div className="mt-1 text-2xl font-bold text-rose-600">{dossiersNonTraites}</div>
          <div className="text-[11px] text-slate-400 font-medium">Reliquats / Échecs</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <span className="text-xs font-semibold uppercase text-slate-500">Alertes Stock</span>
          <div className="mt-1 text-2xl font-bold text-rose-600">{listeAlertes.length}</div>
          <div className="text-[11px] text-slate-400 font-medium">Soldes négatifs</div>
        </div>
      </div>

      {/* Barre de progression globale */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-2">
          <span>Avancement Global des Interventions du Jour</span>
          <span className="font-bold text-sky-700">{tauxCompletion}% ({dossiersTermines} / {totalDossiers} fiches finalisées)</span>
        </div>
        <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full bg-sky-600 transition-all duration-500 rounded-full"
            style={{ width: `${tauxCompletion}%` }}
          />
        </div>
      </div>

      {/* Grille opérationnelle des équipes */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            État Opérationnel par Équipe
          </h2>
          <div className="flex items-center gap-2">
            <Bouton variante="secondaire" onClick={() => navigate('/dispatching')}>
              Aller au Dispatching
            </Bouton>
            <Bouton variante="neutre" onClick={() => navigate('/messagerie')}>
              ChatTech
            </Bouton>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {equipesOps.map((eq) => {
            const v = listeVilles.find((x) => x.id === eq.ville_id);
            const ratio = eq.totalDossiers > 0 ? Math.round((eq.dossiersTermines / eq.totalDossiers) * 100) : 0;

            let badgeEpi = { texte: 'Non envoyé', style: 'bg-rose-50 text-rose-700 border-rose-200' };
            if (eq.epiStatut === 'valide') badgeEpi = { texte: 'EPI Conforme', style: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
            else if (eq.epiStatut === 'en_attente') badgeEpi = { texte: 'EPI En attente', style: 'bg-amber-50 text-amber-700 border-amber-200' };

            return (
              <div
                key={eq.id}
                onClick={() => setEquipeApercu(eq)}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 hover:border-sky-300 hover:shadow-md transition-all cursor-pointer group"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="font-bold text-slate-900 text-base group-hover:text-sky-700 transition-colors">{eq.nom}</h3>
                    <p className="text-xs text-slate-500">
                      Chef : <span className="font-semibold text-slate-700">{eq.chef?.nom ?? 'Non assigné'}</span>
                      {v && <span> · Ville : <span className="text-sky-700 font-medium">{v.nom}</span></span>}
                    </p>
                  </div>
                  <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeEpi.style}`}>
                    {badgeEpi.texte}
                  </span>
                </div>

                {/* Charge et Avancement */}
                <div className="space-y-1.5 border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span className="text-slate-500">Charge aujourd'hui :</span>
                    <span className="font-bold text-slate-900">
                      {eq.dossiersTermines} / {eq.totalDossiers} terminé(s)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all rounded-full"
                      style={{ width: `${ratio}%` }}
                    />
                  </div>
                </div>

                {/* Intervention en cours */}
                <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 text-xs space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Intervention en cours
                  </span>
                  {eq.dossierActif ? (
                    <div>
                      <div className="font-semibold text-slate-900 truncate">
                        {eq.dossierActif.client_nom || 'Client sans nom'}
                      </div>
                      <div className="text-slate-500 truncate text-[11px]">
                        {eq.dossierActif.adresse || 'Adresse non spécifiée'}
                      </div>
                      <div className="mt-1 flex items-center justify-between">
                        <span className="text-[10px] text-sky-700 font-medium">
                          Ref: {eq.dossierActif.fat_ref || 'FAT en attente'}
                        </span>
                        <span className="inline-flex rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                          Sur chantier
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-slate-400 italic">
                      {eq.totalDossiers > 0 && eq.dossiersTermines === eq.totalDossiers
                        ? 'Tous les dossiers assignés sont terminés'
                        : 'Aucune intervention active pour le moment'}
                    </div>
                  )}
                </div>

                {/* Actions d'équipe */}
                <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEquipeApercu(eq);
                    }}
                    className="text-xs font-bold text-sky-700 hover:text-sky-800"
                  >
                    Aperçu & Détails &rarr;
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate('/messagerie');
                    }}
                    className="text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    ChatTech
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal Aperçu Complet de l'Équipe & Travail en cours */}
      {equipeApercu && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <span>Aperçu Opérationnel : {equipeApercu.nom}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Chef : <strong className="text-slate-800">{equipeApercu.chef?.nom ?? 'Non assigné'}</strong> · Ville : <strong className="text-sky-700">{listeVilles.find(v => v.id === equipeApercu.ville_id)?.nom ?? 'Toutes'}</strong>
                </p>
              </div>
              <button
                onClick={() => setEquipeApercu(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              {/* Carte Travail Actuel */}
              <div className="rounded-xl border border-sky-100 bg-sky-50/50 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sky-900 uppercase tracking-wider text-[11px]">
                    Intervention en cours d'exécution
                  </span>
                  {equipeApercu.dossierActif && (
                    <span className="rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                      Sur chantier
                    </span>
                  )}
                </div>

                {equipeApercu.dossierActif ? (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-sm font-bold text-slate-900">
                      {getNomClient(equipeApercu.dossierActif)}
                    </div>
                    <div className="text-slate-600">
                      <strong>Adresse :</strong> {equipeApercu.dossierActif.adresse || '—'}
                    </div>
                    <div className="text-slate-600">
                      <strong>Contact client :</strong> {equipeApercu.dossierActif.client_tel || equipeApercu.dossierActif.mobile || '—'}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                      <span className="rounded bg-white px-2 py-0.5 border border-slate-200 font-mono">
                        FAT: {equipeApercu.dossierActif.fat_ref || 'Non renseigné'}
                      </span>
                      {equipeApercu.dossierActif.type_intervention === 'sav' && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 border border-amber-300 font-bold text-amber-800">
                          SAV : {equipeApercu.dossierActif.motif_sav}
                        </span>
                      )}
                    </div>
                    <div className="pt-2">
                      <Bouton
                        variante="secondaire"
                        onClick={() => setDossierConsultation(equipeApercu.dossierActif)}
                      >
                        Consulter la fiche d'intervention &rarr;
                      </Bouton>
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-500 italic py-1">
                    Aucune intervention en cours d'exécution. L'équipe est actuellement disponible pour de nouvelles affectations.
                  </p>
                )}
              </div>

              {/* Tournée du jour de l'équipe */}
              <div>
                <h4 className="font-bold text-slate-900 mb-2">
                  Tournée de l'équipe aujourd'hui ({listeDossiers.filter(d => d.equipe_id === equipeApercu.id).length} dossiers assignés)
                </h4>
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden">
                  {listeDossiers.filter(d => d.equipe_id === equipeApercu.id).map((d) => (
                    <div key={d.id} className="p-3 flex items-center justify-between gap-3 hover:bg-slate-50">
                      <div>
                        <div className="font-semibold text-slate-900">{getNomClient(d)}</div>
                        <div className="text-[11px] text-slate-500">{d.adresse || 'Adresse non spécifiée'} · {d.fat_ref || 'FAT —'}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        {d.type_intervention === 'sav' && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-200">
                            SAV
                          </span>
                        )}
                        <Badge valeur={d.statut === 'termine' ? 'termine' : (d.statut === 'en_cours' ? 'en_cours' : (d.statut === 'a_corriger' ? 'a_corriger' : 'a_dispatcher'))} />
                        <EtapePraxedoBadge intervention={d} />
                        <button
                          type="button"
                          onClick={() => setDossierConsultation(d)}
                          className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          Détails &rarr;
                        </button>
                      </div>
                    </div>
                  ))}
                  {listeDossiers.filter(d => d.equipe_id === equipeApercu.id).length === 0 && (
                    <div className="p-4 text-center text-slate-400 italic">
                      Aucun dossier assigné à cette équipe aujourd'hui.
                    </div>
                  )}
                </div>
              </div>

              {/* Bilan de Conformité EPI du Matin */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 flex items-center justify-between">
                <div>
                  <span className="font-semibold text-slate-700">Statut EPI du matin :</span>
                  <span className="ml-2 font-bold text-slate-900 capitalize">
                    {equipeApercu.epiStatut === 'valide' ? 'Conforme / Validé' : (equipeApercu.epiStatut === 'en_attente' ? 'Photo en attente de décision' : 'Non envoyée')}
                  </span>
                </div>
                <Bouton variante="neutre" onClick={() => navigate('/epi')}>
                  Gestion EPI &rarr;
                </Bouton>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3">
              <Bouton
                variante="primaire"
                onClick={() => navigate('/messagerie')}
              >
                Ouvrir discussion ChatTech
              </Bouton>
              <Bouton
                variante="neutre"
                onClick={() => setEquipeApercu(null)}
              >
                Fermer
              </Bouton>
            </div>
          </div>
        </div>
      )}

      {/* Modale de consultation détaillée du dossier (Lecture seule & Demande de correction) */}
      {dossierConsultation && (
        <FicheDossierModal
          dossierId={dossierConsultation.id}
          initialDossier={dossierConsultation}
          onClose={() => setDossierConsultation(null)}
          onDossierUpdated={(maj) => {
            dossiers.recharger();
            setDossierConsultation(maj);
          }}
        />
      )}
    </div>
  );
}
