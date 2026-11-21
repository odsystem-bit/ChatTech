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
    // Public
    Route::post('auth/login', [AuthController::class, 'login'])
        ->middleware('throttle:120,1');
    Route::post('auth/plateforme/login', [AuthController::class, 'loginPlateforme'])
        ->middleware('throttle:120,1');
    Route::post('abonnements/webhook-moneroo', [AbonnementsController::class, 'webhookMoneroo']);

    // Authentifié + tenant résolu + abonnement vérifié
    Route::middleware(['tenant', 'abonnement'])->group(function () {
        Route::post('auth/logout', [AuthController::class, 'logout']);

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

        // Stock §5 — journal idempotent + soldes
        Route::get('stock', [StockController::class, 'index']);
        Route::get('stock/mouvements', [StockController::class, 'mouvements']);
        Route::get('stock/export', [StockController::class, 'export']);
        Route::get('stock/alertes', [AlertesStockController::class, 'index']);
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
        Route::middleware('role:admin,conformite')->group(function () {
            Route::get('poteaux', [PoteauxController::class, 'index']);
            Route::get('poteaux/export', [PoteauxController::class, 'export']);
        });

        // Catalogue articles — lecture tous, écriture console
        Route::get('articles', [ArticlesController::class, 'index']);
        Route::middleware('role:admin,gestionnaire')->group(function () {
            Route::post('articles', [ArticlesController::class, 'store']);
            Route::put('articles/{id}', [ArticlesController::class, 'update']);
            Route::delete('articles/{id}', [ArticlesController::class, 'destroy']);
        });

        // Villes — lecture pour tous les rôles du tenant, gestion par l'admin (§2 PLAN.md)
        Route::get('villes', [VillesController::class, 'index']);
        Route::middleware('role:admin')->group(function () {
            Route::post('villes', [VillesController::class, 'store']);
            Route::put('villes/{id}', [VillesController::class, 'update']);
            Route::delete('villes/{id}', [VillesController::class, 'destroy']);
        });

        // Dossiers du jour (Coordonnateur & Admin) §6 bis
        Route::middleware('role:admin,coordonnateur,superviseur,conformite')->group(function () {
            Route::get('dossiers/du-jour', [DossiersController::class, 'duJour']);
        });
        Route::middleware('role:admin,coordonnateur')->group(function () {
            Route::post('dossiers', [DossiersController::class, 'store']);
            Route::put('dossiers/{id}', [DossiersController::class, 'update']);
            Route::delete('dossiers/{id}', [DossiersController::class, 'destroy']);
        });

        // Dispatching (Superviseur & Admin) §6 bis
        Route::middleware('role:admin,superviseur,coordonnateur,super_admin')->group(function () {
            Route::get('dispatching', [DispatchingController::class, 'index']);
            Route::post('dispatching/auto', [DispatchingController::class, 'dispatchAutomatique']);
            Route::post('dispatching/{id}/assigner', [DispatchingController::class, 'assigner']);
            Route::post('dispatching/{id}/reassigner', [DispatchingController::class, 'reassigner']);
            Route::post('dispatching/{id}/declarer-non-traite', [DispatchingController::class, 'declarerNonTraite']);
        });

        // Messagerie collaborative interne ChatTech (§6 ter) — accessible à TOUS les acteurs de l'entreprise
        Route::get('messagerie/conversations', [MessagerieController::class, 'index']);
        Route::post('messagerie/conversations/directe', [MessagerieController::class, 'ouvrirDiscussionDirecte']);
        Route::get('messagerie/conversations/{id}/messages', [MessagerieController::class, 'messages']);
        Route::post('messagerie/conversations/{id}/messages', [MessagerieController::class, 'envoyerMessage']);
        Route::delete('messagerie/messages/{id}', [MessagerieController::class, 'supprimerMessage']);

        // Journal d'audit et sauvegarde tenant (§8 & §10 PLAN.md)
        Route::middleware('role:admin,super_admin')->group(function () {
            Route::get('audit/journal', [AuditController::class, 'journal']);
            Route::get('audit/sauvegarde', [AuditController::class, 'sauvegarde']);
        });

        // Console admin — gestion du tenant (§17.3)
        Route::get('abonnements/mon-abonnement', [AbonnementsController::class, 'monAbonnement']);
        Route::post('abonnements/paiement', [AbonnementsController::class, 'initierPaiement'])->middleware('role:admin');
        Route::get('equipes', [EquipesController::class, 'index']);
        Route::get('comptes', [ComptesController::class, 'index']);
        Route::middleware('role:admin')->group(function () {
            Route::apiResource('equipes', EquipesController::class)
                ->only(['store', 'update', 'destroy']);
            Route::apiResource('comptes', ComptesController::class)
                ->only(['store', 'update', 'destroy']);
        });

        // Console super-admin plateforme (§17.3)
        Route::middleware('role:super_admin')->group(function () {
            Route::apiResource('entreprises', EntreprisesController::class)
                ->only(['index', 'store', 'show', 'update', 'destroy']);
            Route::get('abonnements', [AbonnementsController::class, 'index']);
            Route::put('abonnements/{id}', [AbonnementsController::class, 'update']);
            Route::post('abonnements/confirmer-manuel', [AbonnementsController::class, 'confirmerPaiementManuel']);

            // Tour de contrôle et Algorithme Sentinelle IA
            Route::get('superadmin/system-health', [SystemHealthController::class, 'index']);
            Route::post('superadmin/system-health/scan-ia', [SystemHealthController::class, 'scanIa']);
            Route::post('superadmin/system-health/resoudre-erreur/{id}', [SystemHealthController::class, 'resoudreErreur']);
        });
    });
});
