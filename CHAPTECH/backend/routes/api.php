<?php

use App\Http\Controllers\Api\V1\AbonnementsController;
use App\Http\Controllers\Api\V1\AlertesStockController;
use App\Http\Controllers\Api\V1\ArticlesController;
use App\Http\Controllers\Api\V1\AuditController;
use App\Http\Controllers\Api\V1\AuthController;
use App\Http\Controllers\Api\V1\ComptesController;
use App\Http\Controllers\Api\V1\DispatchingController;
use App\Http\Controllers\Api\V1\DossiersController;
use App\Http\Controllers\Api\V1\EntreprisesController;
use App\Http\Controllers\Api\V1\EpiController;
use App\Http\Controllers\Api\V1\EquipesController;
use App\Http\Controllers\Api\V1\ErreursController;
use App\Http\Controllers\Api\V1\FichesController;
use App\Http\Controllers\Api\V1\InterventionsController;
use App\Http\Controllers\Api\V1\MediaController;
use App\Http\Controllers\Api\V1\MessagerieController;
use App\Http\Controllers\Api\V1\PoteauxController;
use App\Http\Controllers\Api\V1\StockController;
use App\Http\Controllers\Api\V1\SyncController;
use App\Http\Controllers\Api\V1\SystemHealthController;
use App\Http\Controllers\Api\V1\VillesController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| API v1 CHAPTECH — voir ARCHITECTURE.md §17.3
| L'ancien index.php (FibreTrack) reste vivant pendant la transition.
|--------------------------------------------------------------------------
*/

// Pont unifié pour l'app mobile FibreTrack (partage la même base SQLite)
Route::any('index.php', [\App\Http\Controllers\Api\LegacyFibreTrackController::class, 'handle']);

Route::prefix('v1')->group(function () {
    // Public (CGNAT-compatible sur auth/login + verrouillage fin par identifiant|IP dans AuthController)
    Route::post('auth/login', [AuthController::class, 'login'])
        ->middleware('throttle:180,1');
    Route::post('auth/plateforme/login', [AuthController::class, 'loginPlateforme'])
        ->middleware('throttle:30,1');
    Route::post('abonnements/webhook-moneroo', [AbonnementsController::class, 'webhookMoneroo'])
        ->middleware('throttle:60,1');
    Route::get('app/version', [SystemHealthController::class, 'appVersion']);

    // Localisation client publique par token unique (sans authentification)
    Route::middleware('throttle:60,1')->group(function () {
        Route::get('localisation/{token}', [\App\Http\Controllers\Api\V1\ClientGpsController::class, 'afficherPublic']);
        Route::post('localisation/{token}', [\App\Http\Controllers\Api\V1\ClientGpsController::class, 'soumettrePublic']);
    });

    // Portail Public Abonné MOONA Fibre (par Numéro de Ligne uniquement, zéro donnée interne)
    Route::prefix('public/abonne')->middleware('throttle:30,1')->group(function () {
        Route::post('identifier', [\App\Http\Controllers\Api\V1\AbonnePublicController::class, 'identifier']);
        Route::post('signaler-panne', [\App\Http\Controllers\Api\V1\AbonnePublicController::class, 'signalerPanne']);
        Route::post('assistant', [\App\Http\Controllers\Api\V1\AbonnePublicController::class, 'assistant']);
    });

    // Services IA OpenAI terrain (protégés par limite anti-abus quota)
    Route::middleware('throttle:45,1')->group(function () {
        Route::post('ai/voice-form', [\App\Http\Controllers\Api\V1\AiController::class, 'voiceForm']);
        Route::post('ai/scan-router', [\App\Http\Controllers\Api\V1\AiController::class, 'scanRouter']);
        Route::post('ai/analyze-field-photo', [\App\Http\Controllers\Api\V1\AiController::class, 'analyzeFieldPhoto']);
        Route::post('ai/audit-dossier', [\App\Http\Controllers\Api\V1\AiController::class, 'auditDossier']);
    });

    // Authentifié + tenant résolu + abonnement vérifié
    Route::middleware(['tenant', 'abonnement'])->group(function () {
        Route::post('auth/logout', [AuthController::class, 'logout']);
        Route::get('auth/me', function () {
            $c = \App\Support\Tenant\Tenant::compte()?->load(['equipe:id,nom', 'ville:id,nom,code', 'entreprise:id,nom,modules_actifs']);
            if (!$c) return response()->json(null);
            $arr = $c->toArray();
            $arr['modules_actifs'] = array_merge([
                'raccordement' => true,
                'rh' => false,
                'comptabilite' => false,
                'reseau_ftth' => false,
            ], is_array($c->entreprise?->modules_actifs) ? $c->entreprise->modules_actifs : []);
            return response()->json($arr);
        });

        // Sync terrain §16 — le cœur
        Route::post('interventions/{id}/ops', [SyncController::class, 'ops'])->middleware('epi');
        Route::get('interventions/{id}/changes', [SyncController::class, 'changes']);

        // Interventions
        Route::get('interventions', [InterventionsController::class, 'index']);
        Route::get('interventions/export-celtiis', [InterventionsController::class, 'exportCeltiis']);
        Route::post('interventions', [InterventionsController::class, 'store'])->middleware('epi');
        Route::post('interventions/sav', [InterventionsController::class, 'creerSav'])->middleware('role:super_admin,admin,coordonnateur,superviseur');
        Route::get('interventions/{id}', [InterventionsController::class, 'show']);
        Route::post('interventions/{id}/demander-correction', [InterventionsController::class, 'demanderCorrection'])->middleware('role:super_admin,admin,coordonnateur,superviseur');
        Route::delete('interventions/{id}', [InterventionsController::class, 'destroy'])->middleware('role:super_admin,admin,coordonnateur,superviseur');

        // Médias : upload + téléchargement contrôlé §6.3
        Route::post('media', [MediaController::class, 'store'])->middleware('epi');
        Route::get('media/{id}', [MediaController::class, 'show']);

        // Journal interne §14 — remontée des plantages clients
        Route::post('errors', [ErreursController::class, 'store']);

        // Stock §5 — journal idempotent + soldes + bordereaux contradictoires signés
        Route::get('stock', [StockController::class, 'index']);
        Route::get('stock/equipes-resume', [StockController::class, 'equipesResume']);
        Route::get('stock/mouvements', [StockController::class, 'mouvements']);
        Route::get('stock/export', [StockController::class, 'export']);
        Route::get('stock/alertes', [AlertesStockController::class, 'index']);
        Route::get('stock/demandes', [\App\Http\Controllers\Api\V1\DemandesDotationController::class, 'index']);
        Route::post('stock/demandes', [\App\Http\Controllers\Api\V1\DemandesDotationController::class, 'store']);
        Route::post('stock/demandes/{id}/emettre-bordereau', [\App\Http\Controllers\Api\V1\DemandesDotationController::class, 'emettreBordereau'])
            ->middleware('role:super_admin,admin,gestionnaire');
        Route::post('stock/demandes/{id}/signer', [\App\Http\Controllers\Api\V1\DemandesDotationController::class, 'signer']);
        Route::post('stock/demandes/{id}/contester', [\App\Http\Controllers\Api\V1\DemandesDotationController::class, 'contester']);
        Route::post('stock/mouvements', [StockController::class, 'mouvement']);
        Route::post('stock/dotation-lot', [StockController::class, 'dotationLot'])
            ->middleware('role:admin,gestionnaire');
        Route::post('stock/import', [StockController::class, 'import'])
            ->middleware('role:admin,gestionnaire');
        Route::post('stock/ajustement', [StockController::class, 'ajustement'])
            ->middleware('role:super_admin,admin,gestionnaire');

        // Photo EPI du matin : statut/envoi pour l'équipe, décision pour la conformité
        Route::get('epi/statut', [EpiController::class, 'statut']);
        Route::post('epi', [EpiController::class, 'envoyer'])->middleware('role:super_admin,admin,coordonnateur,superviseur,chef,technicien');
        Route::get('epi/jour', [EpiController::class, 'jour'])->middleware('role:super_admin,admin,conformite,coordonnateur,superviseur');
        Route::post('epi/delegations', [EpiController::class, 'deleguer'])->middleware('role:super_admin,admin,conformite,superviseur,chef');
        Route::post('epi/{id}/decision', [EpiController::class, 'decision'])->middleware('role:super_admin,admin,conformite,superviseur');
        Route::get('epi/{id}/photo', [EpiController::class, 'photo'])->middleware('role:super_admin,admin,conformite,superviseur,chef,technicien');

        // Conformité terrain §3 (poteaux...) — toute l'entreprise, jamais le chef
        Route::middleware('role:super_admin,admin,conformite,coordonnateur,superviseur')->group(function () {
            Route::get('poteaux', [PoteauxController::class, 'index']);
            Route::get('poteaux/export', [PoteauxController::class, 'export']);
        });

        // Référentiel cartographique des boîtiers FAT / PBO (SIG Télécom)
        Route::get('fats', [\App\Http\Controllers\Api\V1\FatController::class, 'index']);
        Route::get('fats/proches', [\App\Http\Controllers\Api\V1\FatController::class, 'proches']);
        Route::post('fats', [\App\Http\Controllers\Api\V1\FatController::class, 'store']);
        Route::post('fats/maj-ports', [\App\Http\Controllers\Api\V1\FatController::class, 'majPorts']);

        // Catalogue articles — lecture tous, écriture console
        Route::get('articles', [ArticlesController::class, 'index']);
        Route::middleware('role:admin,gestionnaire')->group(function () {
            Route::post('articles', [ArticlesController::class, 'store']);
            Route::put('articles/{id}', [ArticlesController::class, 'update']);
            Route::delete('articles/{id}', [ArticlesController::class, 'destroy']);
        });

        // Villes — lecture pour tous les rôles du tenant, gestion par l'admin et coordonnateur
        Route::get('villes', [VillesController::class, 'index']);
        Route::middleware('role:admin,coordonnateur,super_admin')->group(function () {
            Route::post('villes', [VillesController::class, 'store']);
            Route::put('villes/{id}', [VillesController::class, 'update']);
            Route::delete('villes/{id}', [VillesController::class, 'destroy']);
        });

        // Dossiers du jour (Coordonnateur & Admin) §6 bis
        Route::middleware('role:admin,coordonnateur,superviseur,conformite,super_admin')->group(function () {
            Route::get('dossiers/du-jour', [DossiersController::class, 'duJour']);
        });
        Route::middleware('role:admin,super_admin,coordonnateur,superviseur')->group(function () {
            Route::post('dossiers', [DossiersController::class, 'store']);
            Route::put('dossiers/{id}', [DossiersController::class, 'update']);
            Route::delete('dossiers/{id}', [DossiersController::class, 'destroy']);
            Route::post('dossiers/{id}/lien-gps', [\App\Http\Controllers\Api\V1\ClientGpsController::class, 'genererLien']);
            Route::post('interventions/{id}/geofence-derogation', [InterventionsController::class, 'geofenceDerogation']);
            Route::post('comptes/{id}/repos', [ComptesController::class, 'setRepos']);
            Route::post('equipes/{id}/repos', [EquipesController::class, 'setRepos']);
        });

        // Dispatching (Superviseur & Admin) §6 bis
        Route::middleware('role:admin,superviseur,coordonnateur,super_admin')->group(function () {
            Route::get('dispatching', [DispatchingController::class, 'index']);
            Route::post('dispatching/auto', [DispatchingController::class, 'dispatchAutomatique']);
            Route::post('dispatching/{id}/assigner', [DispatchingController::class, 'assigner']);
            Route::post('dispatching/{id}/reassigner', [DispatchingController::class, 'reassigner']);
            Route::post('dispatching/{id}/retirer', [DispatchingController::class, 'retirer']);
            Route::post('dispatching/{id}/declarer-non-traite', [DispatchingController::class, 'declarerNonTraite']);
        });

        // Messagerie collaborative interne ChatTech (§6 ter) — accessible à TOUS les acteurs de l'entreprise
        Route::get('messagerie/conversations', [MessagerieController::class, 'index']);
        Route::post('messagerie/conversations/directe', [MessagerieController::class, 'ouvrirDiscussionDirecte']);
        Route::get('messagerie/conversations/{id}/messages', [MessagerieController::class, 'messages']);
        Route::post('messagerie/conversations/{id}/messages', [MessagerieController::class, 'envoyerMessage']);
        Route::delete('messagerie/messages/{id}', [MessagerieController::class, 'supprimerMessage']);

        // Suite Chap IA Administration (Copilote SQL/Vocal, Audit Vision EPI & CelPros, Smart Dispatch, Sentinelle Stock, Messagerie & Briefing 18h30)
        Route::prefix('ai-admin')
            ->middleware('role:super_admin,admin,gfo,moona,coordonnateur,superviseur,conformite,gestionnaire')
            ->group(function () {
                Route::post('copilot', [\App\Http\Controllers\Api\V1\AiAdminController::class, 'copilot']);
                Route::post('executer-action', [\App\Http\Controllers\Api\V1\AiAdminController::class, 'executerAction']);
                Route::post('audit-epi/{id}', [\App\Http\Controllers\Api\V1\AiAdminController::class, 'auditEpi']);
                Route::post('audit-conformite/{id}', [\App\Http\Controllers\Api\V1\AiAdminController::class, 'auditConformiteIntervention']);
                Route::post('smart-dispatch', [\App\Http\Controllers\Api\V1\AiAdminController::class, 'smartDispatch']);
                Route::get('sentinelle-stock', [\App\Http\Controllers\Api\V1\AiAdminController::class, 'sentinelleStock']);
                Route::post('messagerie-transcrire/{messageId}', [\App\Http\Controllers\Api\V1\AiAdminController::class, 'transcrireVocal']);
                Route::post('messagerie-resumer', [\App\Http\Controllers\Api\V1\AiAdminController::class, 'resumerUrgencesMessagerie']);
                Route::get('supervision-briefing', [\App\Http\Controllers\Api\V1\AiAdminController::class, 'supervisionBriefing']);
            });

        // Journal d'audit et sauvegarde tenant (§8 & §10 PLAN.md)
        Route::middleware('role:admin,super_admin')->group(function () {
            Route::get('audit/journal', [AuditController::class, 'journal']);
            Route::get('audit/sauvegarde', [AuditController::class, 'sauvegarde']);
        });

        // Module Ressources Humaines (RH + Admin + Super Admin)
        Route::prefix('rh')->middleware(['role:super_admin,admin,rh', 'module:rh'])->group(function () {
            Route::get('dashboard', [\App\Http\Controllers\Api\V1\RhController::class, 'dashboard']);
            Route::post('dossiers', [\App\Http\Controllers\Api\V1\RhController::class, 'upsertDossier']);
            Route::post('dossiers/{compteId}/document', [\App\Http\Controllers\Api\V1\RhController::class, 'uploadDocument']);
            Route::post('paie', [\App\Http\Controllers\Api\V1\RhController::class, 'storePaie']);
            Route::patch('paie/{id}', [\App\Http\Controllers\Api\V1\RhController::class, 'updatePaieStatut']);
            Route::post('alertes-effectif', [\App\Http\Controllers\Api\V1\RhController::class, 'storeAlerteEffectif']);
            Route::patch('alertes-effectif/{id}', [\App\Http\Controllers\Api\V1\RhController::class, 'updateAlerteEffectif']);
        });

        // Module Comptabilité & Finance (Comptable + Admin + Super Admin)
        Route::prefix('compta')->middleware(['role:super_admin,admin,comptable', 'module:comptabilite'])->group(function () {
            Route::get('dashboard', [\App\Http\Controllers\Api\V1\ComptaController::class, 'dashboard']);
            Route::post('projets', [\App\Http\Controllers\Api\V1\ComptaController::class, 'storeProjet']);
            Route::patch('projets/{id}', [\App\Http\Controllers\Api\V1\ComptaController::class, 'updateProjet']);
            Route::post('pieces', [\App\Http\Controllers\Api\V1\ComptaController::class, 'storePiece']);
            Route::delete('pieces/{id}', [\App\Http\Controllers\Api\V1\ComptaController::class, 'deletePiece']);
            Route::post('obligations', [\App\Http\Controllers\Api\V1\ComptaController::class, 'storeObligation']);
            Route::patch('obligations/{id}', [\App\Http\Controllers\Api\V1\ComptaController::class, 'updateObligation']);
        });

        // SAV Abonnés (MOONA / FAI Raccordement) — accessible dès que raccordement OU reseau_ftth est actif
        Route::prefix('ftth')->middleware(['role:super_admin,admin,gfo,moona,coordonnateur,superviseur', 'module:raccordement,reseau_ftth'])->group(function () {
            Route::get('moona-sav', [\App\Http\Controllers\Api\V1\AbonnePublicController::class, 'listeSavMoona']);
            Route::post('moona-sav/lignes', [\App\Http\Controllers\Api\V1\AbonnePublicController::class, 'storeLigneAbonne']);
            Route::patch('moona-sav/{id}', [\App\Http\Controllers\Api\V1\AbonnePublicController::class, 'updateSavMoona']);
            Route::post('moona-sav/{id}/escalader-gfo', [\App\Http\Controllers\Api\V1\AbonnePublicController::class, 'escaladerVersGfo']);
        });

        // Module Maintenance Réseau FTTH (strictement verrouillé par module:reseau_ftth côté serveur)
        Route::prefix('ftth')->middleware(['role:super_admin,admin,gfo,prestataire,logistique,coordonnateur,superviseur,chef,technicien', 'module:reseau_ftth'])->group(function () {
            Route::get('live-version', [\App\Http\Controllers\Api\V1\FtthController::class, 'liveVersion']);
            Route::get('dashboard', [\App\Http\Controllers\Api\V1\FtthController::class, 'dashboard']);
            Route::get('carte', [\App\Http\Controllers\Api\V1\FtthController::class, 'carte']);
            Route::get('plan-boite/{code}', [\App\Http\Controllers\Api\V1\FtthController::class, 'planBoite']);
            Route::get('tickets', [\App\Http\Controllers\Api\V1\FtthController::class, 'tickets']);
            Route::post('tickets', [\App\Http\Controllers\Api\V1\FtthController::class, 'storeTicket']);
            Route::patch('tickets/{id}', [\App\Http\Controllers\Api\V1\FtthController::class, 'updateTicket']);
            Route::post('tickets/{id}/photo', [\App\Http\Controllers\Api\V1\FtthController::class, 'uploadTicketPhoto']);
            Route::post('tickets/{id}/consommer-stock', [\App\Http\Controllers\Api\V1\FtthController::class, 'consommerStockTicket']);
            Route::delete('tickets/{id}/consommer-stock/{uid}', [\App\Http\Controllers\Api\V1\FtthController::class, 'retirerStockTicket']);
            Route::post('tickets/{id}/joint', [\App\Http\Controllers\Api\V1\FtthController::class, 'ajouterJoint']);
            Route::post('equipements', [\App\Http\Controllers\Api\V1\FtthController::class, 'storeEquipement']);
            Route::patch('equipements/{id}', [\App\Http\Controllers\Api\V1\FtthController::class, 'updateEquipement']);
            Route::post('equipements/{id}/port', [\App\Http\Controllers\Api\V1\FtthController::class, 'majPortPbo']);
            Route::post('occuper-brin', [\App\Http\Controllers\Api\V1\FtthController::class, 'occuperBrin']);
            Route::post('cables', [\App\Http\Controllers\Api\V1\FtthController::class, 'storeCable']);
            Route::post('routing', [\App\Http\Controllers\Api\V1\FtthController::class, 'storeRouting']);
            Route::post('villes', [\App\Http\Controllers\Api\V1\FtthController::class, 'storeVilleZone']);
            Route::post('zones', [\App\Http\Controllers\Api\V1\FtthController::class, 'storeZone']);
            Route::post('studio/auto-routing', [\App\Http\Controllers\Api\V1\FtthController::class, 'autoGenererRouting']);
            Route::post('tickets/diagnostic-ia', [\App\Http\Controllers\Api\V1\FtthController::class, 'diagnosticPhotoIa']);
            Route::get('equipes-live', [\App\Http\Controllers\Api\V1\FtthController::class, 'equipesLive']);
            Route::get('stock-tampon', [\App\Http\Controllers\Api\V1\FtthController::class, 'stockTampon']);
            Route::get('export/cables-csv', [\App\Http\Controllers\Api\V1\FtthController::class, 'exportCablesCsv']);
            Route::get('export/routing-csv', [\App\Http\Controllers\Api\V1\FtthController::class, 'exportRoutingCsv']);

            Route::middleware('role:super_admin,admin,gfo,logistique')->group(function () {
                Route::patch('parametres', [\App\Http\Controllers\Api\V1\FtthController::class, 'updateParametres']);
                Route::post('stock-tampon/doter', [\App\Http\Controllers\Api\V1\FtthController::class, 'doterStockTampon']);
                Route::post('import/gpkg', [\App\Http\Controllers\Api\V1\FtthController::class, 'importGpkg']);
                Route::post('import/routing-xlsx', [\App\Http\Controllers\Api\V1\FtthController::class, 'importRoutingXlsx']);
                Route::post('import/rot-images', [\App\Http\Controllers\Api\V1\FtthController::class, 'importRotImages']);
            });
        });

        // Modèles de fiches personnalisables par entreprise (SaaS multi-entreprises)
        Route::get('fiches', [FichesController::class, 'index']);
        Route::middleware('role:admin,super_admin,coordonnateur')->group(function () {
            Route::post('fiches', [FichesController::class, 'store']);
            Route::put('fiches/{id}', [FichesController::class, 'update']);
            Route::delete('fiches/{id}', [FichesController::class, 'destroy']);
            Route::post('fiches/analyser-ia', [FichesController::class, 'analyserIa']);
            Route::post('entreprise/logo', [FichesController::class, 'uploadLogo']);
        });

        // Console & Terrain — gestion des équipes et comptes
        Route::get('abonnements/mon-abonnement', [AbonnementsController::class, 'monAbonnement']);
        Route::post('abonnements/paiement', [AbonnementsController::class, 'initierPaiement'])->middleware('role:admin');
        Route::get('equipes', [EquipesController::class, 'index']);
        Route::get('comptes', [ComptesController::class, 'index']);
        Route::post('comptes/fcm-token', [ComptesController::class, 'enregistrerFcmToken']);
        Route::middleware('role:admin,super_admin,gfo,coordonnateur,chef')->group(function () {
            Route::apiResource('equipes', EquipesController::class)
                ->only(['store', 'update', 'destroy']);
            Route::apiResource('comptes', ComptesController::class)
                ->only(['store', 'update', 'destroy']);
        });

        // Console super-admin plateforme (§17.3)
        Route::middleware('role:super_admin')->group(function () {
            Route::apiResource('entreprises', EntreprisesController::class)
                ->only(['index', 'store', 'show', 'update', 'destroy']);
            Route::patch('entreprises/{id}/modules', [EntreprisesController::class, 'updateModules']);
            Route::get('abonnements', [AbonnementsController::class, 'index']);
            Route::put('abonnements/{id}', [AbonnementsController::class, 'update']);
            Route::post('abonnements/confirmer-manuel', [AbonnementsController::class, 'confirmerPaiementManuel']);

            // Tour de contrôle et Algorithme Sentinelle IA (Console Super Admin Google-Grade)
            Route::get('superadmin/system-health', [SystemHealthController::class, 'index']);
            Route::post('superadmin/system-health/scan-ia', [SystemHealthController::class, 'scanIa']);
            Route::post('superadmin/sentinelle/ask', [SystemHealthController::class, 'sentinelleAsk'])->middleware('throttle:30,1');
            Route::post('superadmin/system-health/resoudre-erreur/{id}', [SystemHealthController::class, 'resoudreErreur']);
            Route::post('superadmin/system-health/resoudre-tout', [SystemHealthController::class, 'resoudreTout']);
            Route::post('superadmin/sessions/{id}/revoquer', [SystemHealthController::class, 'revoquerSession']);
            Route::post('superadmin/entreprises/{id}/impersonate', [SystemHealthController::class, 'impersonateEntreprise']);
            Route::post('superadmin/securite/password', [SystemHealthController::class, 'changerMotDePasseMaitre']);
            Route::post('superadmin/app-version', [SystemHealthController::class, 'publierApkVersion']);
        });
    });
});
