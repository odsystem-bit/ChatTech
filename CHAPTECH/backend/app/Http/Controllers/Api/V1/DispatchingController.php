<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Equipe;
use App\Models\Intervention;
use App\Models\Ville;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class DispatchingController extends Controller
{
    /**
     * GET /api/v1/dispatching — tableau de bord de dispatching du jour et reliquats.
     * Accessible par superviseur et admin.
     */
    public function index(Request $request)
    {
        $compte = Tenant::compte();
        $date = $request->query('date', now()->toDateString());
        $villeId = $request->query('ville_id');

        // Isolation par ville (§2, §3 PLAN.md)
        if ($compte->isDeVille()) {
            $villeId = $compte->ville_id;
        }

        // Dossiers du jour et dossiers activement en cours sur le terrain
        $dossiersQuery = Intervention::with([
            'ville:id,nom,code',
            'equipe:id,nom,chef_compte_id',
            'equipe.chef:id,nom',
            'dispatchePar:id,nom',
        ])
        ->where(function ($q) use ($date) {
            $q->whereDate('date_dossier', $date)
              ->orWhere(function ($q2) {
                  $q2->whereIn('statut', ['en_cours', 'planifie'])
                     ->orWhereIn('etape_terrain', ['accepte', 'en_route', 'sur_place']);
              });
        });

        if ($villeId) {
            $dossiersQuery->where('ville_id', $villeId);
        }

        $tousDossiers = $dossiersQuery->get();
        $aDispatcher = $tousDossiers->where('statut_distribution', 'a_dispatcher')->values();
        $dispatches = $tousDossiers->where('statut_distribution', '!=', 'a_dispatcher')->values();
        $enCoursTerrain = $tousDossiers->filter(function ($d) {
            return $d->statut === 'en_cours' || in_array($d->etape_terrain, ['accepte', 'en_route', 'sur_place']);
        })->values();

        // Équipes disponibles de la ville (ou toutes si de base)
        $equipesQuery = Equipe::with('chef:id,nom')
            ->where('actif', true);

        if ($villeId) {
            $equipesQuery->where('ville_id', $villeId);
        }

        $equipes = $equipesQuery->get()->map(function ($eq) use ($date) {
            $charge = Intervention::where('equipe_id', $eq->id)
                ->where(function ($q) use ($date) {
                    $q->whereDate('date_dossier', $date)
                      ->orWhereIn('statut', ['en_cours', 'planifie'])
                      ->orWhereIn('etape_terrain', ['accepte', 'en_route', 'sur_place']);
                })
                ->where('statut_distribution', '!=', 'non_traite')
                ->count();

            return [
                'id' => $eq->id,
                'nom' => $eq->nom,
                'ville_id' => $eq->ville_id,
                'en_repos' => $eq->estEnReposAujourdHui(),
                'repos_motif' => $eq->repos_motif,
                'repos_fin' => $eq->repos_fin?->toDateString(),
                'chef' => $eq->chef ? ['id' => $eq->chef->id, 'nom' => $eq->chef->nom] : null,
                'charge_jour' => $charge,
            ];
        });

        // Dossiers antérieurs non terminés (Bascule automatique §6 bis)
        $anterieursQuery = Intervention::with([
            'ville:id,nom,code',
            'equipe:id,nom',
            'equipe.chef:id,nom',
        ])
        ->where(function ($q) use ($date) {
            $q->whereDate('date_dossier', '<', $date)
              ->orWhereNull('date_dossier');
        })
        ->whereNotIn('statut_distribution', ['termine'])
        ->whereNotIn('statut', ['termine', 'annule'])
        ->orderBy('created_at', 'desc');

        if ($villeId) {
            $anterieursQuery->where('ville_id', $villeId);
        }

        $anterieurs = $anterieursQuery->get();

        return response()->json([
            'date' => $date,
            'ville_id' => $villeId ? (int) $villeId : null,
            'a_dispatcher' => $aDispatcher,
            'dispatches' => $dispatches,
            'en_cours_terrain' => $enCoursTerrain,
            'equipes' => $equipes,
            'anterieurs_non_termines' => $anterieurs,
            'totaux' => [
                'a_dispatcher' => $aDispatcher->count(),
                'dispatches' => $dispatches->count(),
                'en_cours' => $enCoursTerrain->count(),
                'anterieurs' => $anterieurs->count(),
            ],
        ]);
    }

    /**
     * POST /api/v1/dispatching/{id}/assigner — affecte un dossier du jour à une équipe en 1 clic.
     */
    public function assigner(Request $request, string $id)
    {
        $compte = Tenant::compte();
        $dossier = Intervention::findOrFail($id);

        // Vérification droit sur la ville du dossier
        if (!$compte->peutAgirSurVille($dossier->ville_id)) {
            return response()->json(['error' => 'Dossier hors de votre ville d\'affectation'], 403);
        }

        $data = $request->validate([
            'equipe_id' => [
                'required', 'integer',
                Rule::exists('equipes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
        ]);

        $equipe = Equipe::with('chef')->findOrFail($data['equipe_id']);

        // Règle stricte d'étanchéité par ville (§6 bis) :
        // Un dossier d'une ville ne peut JAMAIS être confié à une équipe d'une autre ville.
        if ($dossier->ville_id && $equipe->ville_id && (int) $dossier->ville_id !== (int) $equipe->ville_id) {
            return response()->json([
                'error' => "L'équipe {$equipe->nom} n'appartient pas à la même ville que le dossier.",
            ], 422);
        }

        $dossier->update([
            'equipe_id' => $equipe->id,
            'chef_nom' => $equipe->chef?->nom,
            'statut_distribution' => 'dispatche',
            'dispatche_par' => $compte->id,
            'dispatche_le' => now(),
        ]);
        $this->syncFibreTrackDispatch($dossier, $equipe, false);

        // Notifier immédiatement les membres de l'équipe par notification push sonore
        try {
            $membres = \App\Models\Compte::withoutGlobalScopes()
                ->where('equipe_id', $equipe->id)
                ->where('actif', true)
                ->get();
            \App\Services\NotificationPushService::notifierDossierAssigne($membres, $dossier);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("[Dispatching] Erreur notification push: " . $e->getMessage());
        }

        AuditLog::ecrire('dispatching_dossier', 'intervention', $dossier->id, [
            'equipe' => $equipe->nom,
            'client' => $dossier->client_nom,
            'superviseur' => $compte->nom,
        ]);

        return response()->json($dossier->load('equipe:id,nom', 'equipe.chef:id,nom', 'ville:id,nom'));
    }

    /**
     * POST /api/v1/dispatching/{id}/reassigner — réaffecte un dossier (notamment antérieur non traité).
     */
    public function reassigner(Request $request, string $id)
    {
        $compte = Tenant::compte();
        $dossier = Intervention::findOrFail($id);

        if (!$compte->peutAgirSurVille($dossier->ville_id)) {
            return response()->json(['error' => 'Dossier hors de votre ville d\'affectation'], 403);
        }

        $data = $request->validate([
            'equipe_id' => [
                'required', 'integer',
                Rule::exists('equipes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'reprogrammer_aujourdhui' => 'sometimes|boolean',
        ]);

        $equipe = Equipe::with('chef')->findOrFail($data['equipe_id']);

        if ($dossier->ville_id && $equipe->ville_id && (int) $dossier->ville_id !== (int) $equipe->ville_id) {
            return response()->json([
                'error' => "L'équipe {$equipe->nom} n'appartient pas à la même ville que le dossier.",
            ], 422);
        }

        $champs = [
            'equipe_id' => $equipe->id,
            'chef_nom' => $equipe->chef?->nom,
            'statut_distribution' => 'dispatche',
            'statut' => 'en_attente',
            'etape_terrain' => 'a_faire',
            'accepte_a' => null,
            'en_route_a' => null,
            'sur_place_a' => null,
            'cloture_a' => null,
            'dispatche_par' => $compte->id,
            'dispatche_le' => now(),
            'date_dossier' => now()->toDateString(),
        ];

        $dossier->update($champs);
        $this->syncFibreTrackDispatch($dossier, $equipe, true);

        // Notifier immédiatement les membres de l'équipe réassignée par notification push
        try {
            $membres = \App\Models\Compte::withoutGlobalScopes()
                ->where('equipe_id', $equipe->id)
                ->where('actif', true)
                ->get();
            \App\Services\NotificationPushService::notifierDossierAssigne($membres, $dossier);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("[Dispatching] Erreur notification push: " . $e->getMessage());
        }

        AuditLog::ecrire('reassignation_dossier', 'intervention', $dossier->id, [
            'nouvelle_equipe' => $equipe->nom,
            'superviseur' => $compte->nom,
        ]);

        return response()->json($dossier->load('equipe:id,nom', 'equipe.chef:id,nom', 'ville:id,nom'));
    }

    /**
     * POST /api/v1/dispatching/{id}/retirer — retire l'affectation d'un dossier (repasse à dispatcher).
     */
    public function retirer(Request $request, string $id)
    {
        $compte = Tenant::compte();
        $dossier = Intervention::findOrFail($id);

        if (!$compte->peutAgirSurVille($dossier->ville_id)) {
            return response()->json(['error' => 'Dossier hors de votre ville d\'affectation'], 403);
        }

        $dossier->update([
            'equipe_id' => null,
            'chef_nom' => null,
            'statut_distribution' => 'a_dispatcher',
            'statut' => 'en_attente',
            'etape_terrain' => 'a_faire',
            'accepte_a' => null,
            'en_route_a' => null,
            'sur_place_a' => null,
            'cloture_a' => null,
        ]);
        $this->syncFibreTrackDispatch($dossier, null, true);

        AuditLog::ecrire('retrait_dossier', 'intervention', $dossier->id, [
            'client' => $dossier->client_nom,
            'superviseur' => $compte->nom,
        ]);

        return response()->json($dossier->load('ville:id,nom'));
    }

    /**
     * POST /api/v1/dispatching/{id}/declarer-non-traite — classe une intervention comme non traitée (0 stock).
     */
    public function declarerNonTraite(Request $request, string $id)
    {
        $compte = Tenant::compte();
        $dossier = Intervention::findOrFail($id);

        if (!$compte->peutAgirSurVille($dossier->ville_id)) {
            return response()->json(['error' => 'Dossier hors de votre ville d\'affectation'], 403);
        }

        $data = $request->validate([
            'motif' => 'required|string|max:1000',
        ]);

        $dossier->update([
            'statut_distribution' => 'non_traite',
            'motif_non_traite' => trim($data['motif']),
            'materiel_deduit' => false, // Aucun matériel déduit
        ]);

        AuditLog::ecrire('dossier_non_traite', 'intervention', $dossier->id, [
            'motif' => $data['motif'],
            'auteur' => $compte->nom,
        ]);

        return response()->json($dossier);
    }

    /**
     * POST /api/v1/dispatching/auto — Dispatching automatique intelligent (§6 bis).
     * Répartit équitablement tous les dossiers du jour en attente entre les équipes disponibles,
     * en équilibrant la charge de chaque équipe.
     */
    public function dispatchAutomatique(Request $request)
    {
        $compte = Tenant::compte();
        $date = $request->input('date', now()->toDateString());
        $villeId = $request->input('ville_id');

        if ($compte->isDeVille()) {
            $villeId = $compte->ville_id;
        }

        // 1. Récupérer les dossiers du jour en attente
        $dossiersQuery = Intervention::whereDate('date_dossier', $date)
            ->where('statut_distribution', 'a_dispatcher');

        if ($villeId) {
            $dossiersQuery->where('ville_id', $villeId);
        }

        $dossiers = $dossiersQuery->orderBy('fat_ref')->orderBy('created_at')->get();

        if ($dossiers->isEmpty()) {
            return response()->json([
                'message' => 'Aucun dossier en attente à dispatcher pour cette date.',
                'dispatches_count' => 0,
                'repartition' => [],
            ]);
        }

        // 2. Récupérer les équipes disponibles (hors congé / repos)
        $equipesQuery = Equipe::with('chef:id,nom')->where('actif', true);
        if ($villeId) {
            $equipesQuery->where('ville_id', $villeId);
        }
        $equipes = $equipesQuery->get()->reject(fn ($eq) => $eq->estEnReposAujourdHui())->values();

        if ($equipes->isEmpty()) {
            return response()->json([
                'error' => 'Aucune équipe active disponible pour effectuer le dispatching.',
            ], 422);
        }

        // 3. Calculer les charges actuelles
        $charges = [];
        foreach ($equipes as $eq) {
            $charges[$eq->id] = Intervention::where('equipe_id', $eq->id)
                ->whereDate('date_dossier', $date)
                ->where('statut_distribution', '!=', 'non_traite')
                ->count();
        }

        // 4. Distribution équitable
        $repartition = [];
        foreach ($equipes as $eq) {
            $repartition[$eq->id] = [
                'equipe_id' => $eq->id,
                'equipe_nom' => $eq->nom,
                'chef' => $eq->chef?->nom,
                'dossiers_assignes' => 0,
                'dossiers' => [],
            ];
        }

        \Illuminate\Support\Facades\DB::transaction(function () use (
            $dossiers, $equipes, &$charges, &$repartition, $compte
        ) {
            foreach ($dossiers as $d) {
                // Trouver les équipes éligibles (même ville)
                $equipesEligibles = $equipes->filter(function ($eq) use ($d) {
                    if ($d->ville_id && $eq->ville_id && (int) $d->ville_id !== (int) $eq->ville_id) {
                        return false;
                    }
                    return true;
                });

                if ($equipesEligibles->isEmpty()) {
                    continue;
                }

                // Choisir celle avec la charge la plus basse
                $meilleureEquipe = $equipesEligibles->sortBy(fn($eq) => $charges[$eq->id] ?? 0)->first();

                $d->update([
                    'equipe_id' => $meilleureEquipe->id,
                    'chef_nom' => $meilleureEquipe->chef?->nom,
                    'statut_distribution' => 'dispatche',
                    'dispatche_par' => $compte->id,
                    'dispatche_le' => now(),
                ]);
                $this->syncFibreTrackDispatch($d, $meilleureEquipe, false);

                $charges[$meilleureEquipe->id]++;
                $repartition[$meilleureEquipe->id]['dossiers_assignes']++;
                $repartition[$meilleureEquipe->id]['dossiers'][] = [
                    'id' => $d->id,
                    'client_nom' => $d->client_nom,
                    'fat_ref' => $d->fat_ref,
                ];
            }
        });

        $totalAssignes = array_sum(array_column($repartition, 'dossiers_assignes'));

        AuditLog::ecrire('dispatching_automatique', 'intervention', null, [
            'date' => $date,
            'total_dossiers' => $totalAssignes,
            'repartition' => array_values($repartition),
            'auteur' => $compte->nom,
        ]);

        return response()->json([
            'ok' => true,
            'message' => "Dispatching automatique terminé avec succès : {$totalAssignes} dossier(s) affecté(s).",
            'dispatches_count' => $totalAssignes,
            'repartition' => array_values($repartition),
        ]);
    }

    private function syncFibreTrackDispatch(Intervention $dossier, ?Equipe $equipe, bool $resetProgress = false): void
    {
        try {
            $pdo = DB::connection()->getPdo();
            $newTeamId = $equipe
                ? (((int)$equipe->id === 1) ? 'team_telecom_btp_001' : ('ct_team_' . $equipe->id))
                : '__unassigned__';
            $newTeamName = $equipe ? $equipe->nom : '';
            $now = date('Y-m-d H:i:s');
            $today = date('Y-m-d');

            $ex = $pdo->prepare('SELECT team_id FROM interventions WHERE id = ? LIMIT 1');
            $ex->execute([$dossier->id]);
            $oldTeamId = $ex->fetchColumn();

            if ($oldTeamId && $oldTeamId !== $newTeamId) {
                $pdo->prepare('INSERT INTO deleted_interventions (id, team_id, deleted_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE deleted_at = VALUES(deleted_at)')
                    ->execute([$dossier->id, $oldTeamId, $now]);
            }

            if ($ex->rowCount() > 0 || $oldTeamId !== false) {
                if ($resetProgress) {
                    $pdo->prepare("UPDATE interventions SET team_id = ?, nom_equipe = ?, statut = 'en_attente', etape_terrain = 'a_faire', accepte_a = NULL, en_route_a = NULL, sur_place_a = NULL, cloture_a = NULL, date = ?, tournee_du_jour = ?, modifie_le = ? WHERE id = ?")
                        ->execute([$newTeamId, $newTeamName, $now, $today, $now, $dossier->id]);
                } else {
                    $pdo->prepare('UPDATE interventions SET team_id = ?, nom_equipe = ?, date = ?, tournee_du_jour = ?, modifie_le = ? WHERE id = ?')
                        ->execute([$newTeamId, $newTeamName, $now, $today, $now, $dossier->id]);
                }
            } else {
                $pdo->prepare("INSERT INTO interventions (id, team_id, date, statut, etape_terrain, nom_technicien, nom_equipe, nom_client, nom_dossier, telephone_ligne, mobile, adresse_zone, msan, fat_ref, tournee_du_jour, modifie_le) VALUES (?, ?, ?, 'en_attente', 'a_faire', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
                    ->execute([
                        $dossier->id,
                        $newTeamId,
                        $now,
                        $equipe?->chef?->nom ?? '',
                        $newTeamName,
                        $dossier->client_nom ?: 'Client',
                        $dossier->client_nom ?: 'Client',
                        $dossier->client_tel ?? '',
                        $dossier->mobile ?? '',
                        $dossier->adresse ?? '',
                        $dossier->msan ?? '',
                        $dossier->fat_ref ?? '',
                        $today,
                        $now,
                    ]);
            }
        } catch (\Throwable $e) {}
    }
}