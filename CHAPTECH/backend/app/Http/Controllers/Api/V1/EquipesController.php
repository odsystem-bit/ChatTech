<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Compte;
use App\Models\Equipe;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Console & FibreTrack : gestion des équipes du tenant.
 * Accessible aux administrateurs, coordinateurs et chefs d'équipe.
 */
class EquipesController extends Controller
{
    public function index()
    {
        $compte = Tenant::compte();
        $query = Equipe::with(['chef:id,nom', 'ville:id,nom,code'])
            ->withCount('comptes');

        // Cloisonnement strict par ville : un coordinateur de Parakou ne voit QUE les équipes de Parakou
        if ($compte && $compte->isDeVille() && !in_array($compte->role, ['admin', 'super_admin'])) {
            $query->where('ville_id', $compte->ville_id);
        }

        return $query->orderBy('nom')->get();
    }

    public function store(Request $request)
    {
        $compte = Tenant::compte();
        $entreprise = $compte?->entreprise;

        // Limite d'équipes réaliste et tolérante (minimum 100 équipes autorisées)
        $limite = max((int) ($entreprise?->limite_equipes ?? 50), 100);
        if (Equipe::count() >= $limite) {
            return response()->json([
                'error' => "Limite d'équipes atteinte ({$limite} équipes)",
            ], 422);
        }

        $data = $request->validate([
            'nom' => 'required|string|max:255',
            'ville_id' => [
                'nullable', 'integer',
                Rule::exists('villes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'chef_compte_id' => [
                'nullable', 'integer',
                Rule::exists('comptes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
        ]);

        // Si l'utilisateur est assigné à une ville (ex: coordinateur de Parakou), forcer/assigner sa ville par défaut
        if ($compte && $compte->isDeVille() && empty($data['ville_id'])) {
            $data['ville_id'] = $compte->ville_id;
        }

        // Si le créateur est un chef d'équipe et qu'aucun chef n'a été spécifié, s'assigner automatiquement
        if ($compte && in_array($compte->role, ['chef', 'chef_equipe']) && empty($data['chef_compte_id'])) {
            $data['chef_compte_id'] = $compte->id;
        }

        $equipe = Equipe::create($data);

        // Si un chef a été désigné, ne pas écraser son equipe_id principale s'il dirige déjà une autre équipe active
        if (!empty($data['chef_compte_id'])) {
            $autreEquipeActive = Equipe::where('chef_compte_id', $data['chef_compte_id'])
                ->where('id', '!=', $equipe->id)
                ->whereNull('deleted_at')
                ->first();
            if (!$autreEquipeActive) {
                Compte::where('id', $data['chef_compte_id'])->update(['equipe_id' => $equipe->id]);
            }
        }

        AuditLog::ecrire('creation_equipe', 'equipe', $equipe->id,
            ['nom' => $equipe->nom]);

        // Synchroniser instantanément les canaux ChatTech pour intégrer la nouvelle équipe
        if ($entrepriseId = Tenant::entrepriseId()) {
            \Illuminate\Support\Facades\Cache::forget("chaptech_sync_canaux_{$entrepriseId}");
            MessagerieController::synchroniserCanaux($entrepriseId);
        }

        $this->syncFibreTrackTeam($equipe);

        return response()->json($equipe->load('ville:id,nom', 'chef:id,nom'), 201);
    }

    public function update(Request $request, string $id)
    {
        $equipe = Equipe::findOrFail($id);

        $data = $request->validate([
            'nom' => 'sometimes|string|max:255',
            'ville_id' => [
                'nullable', 'integer',
                Rule::exists('villes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'chef_compte_id' => [
                'nullable', 'integer',
                Rule::exists('comptes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'actif' => 'sometimes|boolean',
        ]);

        $equipe->update($data);

        if (!empty($data['chef_compte_id'])) {
            Compte::where('id', $data['chef_compte_id'])->update(['equipe_id' => $equipe->id]);
        }

        // Synchroniser instantanément les canaux ChatTech
        if ($entrepriseId = Tenant::entrepriseId()) {
            MessagerieController::synchroniserCanaux($entrepriseId);
        }

        $this->syncFibreTrackTeam($equipe);

        return $equipe->load('ville:id,nom', 'chef:id,nom');
    }

    private function syncFibreTrackTeam(Equipe $equipe): void
    {
        try {
            $pdo = DB::connection()->getPdo();
            $teamId = ((int)$equipe->id === 1) ? 'team_telecom_btp_001' : ('ct_team_' . $equipe->id);
            $chefNom = $equipe->chef?->nom ?? 'Chef Équipe';
            $now = date('Y-m-d H:i:s');
            $stmt = $pdo->prepare(
                'INSERT INTO teams (id, nom_equipe, chef_nom, entreprise_id, chaptech_equipe_id, revision, actif, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE nom_equipe = VALUES(nom_equipe), chef_nom = VALUES(chef_nom), actif = VALUES(actif), updated_at = VALUES(updated_at)'
            );
            $stmt->execute([
                $teamId,
                $equipe->nom,
                $chefNom,
                'ent_' . ($equipe->entreprise_id ?? 1),
                (string)$equipe->id,
                $equipe->actif ? 1 : 0,
                $now,
                $now,
            ]);
        } catch (\Throwable $e) {}
    }

    public function destroy(string $id)
    {
        $equipe = Equipe::findOrFail($id);
        $equipeId = $equipe->id;
        $teamId = ((int)$equipe->id === 1) ? 'team_telecom_btp_001' : ('ct_team_' . $equipe->id);

        // 1. Marquer l'équipe comme supprimée et inactive (et libérer chef_compte_id)
        $equipe->update(['actif' => false, 'chef_compte_id' => null]);
        $equipe->delete(); // soft delete

        // 2. Rattacher tout chef dirigeant encore une autre équipe active, et détacher uniquement les membres dédiés
        $membres = Compte::where('equipe_id', $equipeId)->get();
        foreach ($membres as $membre) {
            $autreEquipeDuChef = Equipe::where('chef_compte_id', $membre->id)
                ->where('id', '!=', $equipeId)
                ->whereNull('deleted_at')
                ->first();

            if ($autreEquipeDuChef) {
                $membre->update([
                    'equipe_id' => $autreEquipeDuChef->id,
                    'ville_id' => $autreEquipeDuChef->ville_id ?? $membre->ville_id,
                    'actif' => true,
                ]);
            } else {
                try {
                    DB::table('auth_tokens')->where('compte_id', $membre->id)->delete();
                } catch (\Throwable $eTok) {}
                $membre->update([
                    'equipe_id' => null,
                    'actif' => false,
                ]);
            }
        }

        if ($entrepriseId = Tenant::entrepriseId()) {
            \Illuminate\Support\Facades\Cache::forget("chaptech_sync_canaux_{$entrepriseId}");
        }

        // 3. Supprimer définitivement l'équipe et ses comptes dans FibreTrack
        try {
            $pdo = DB::connection()->getPdo();
            // Supprimer tous les comptes rattachés à cette équipe
            $pdo->prepare("DELETE FROM accounts WHERE team_id = ? OR chaptech_equipe_id = ?")
                ->execute([$teamId, (string)$equipeId]);
            // Supprimer l'équipe
            $pdo->prepare("DELETE FROM teams WHERE id = ? OR chaptech_equipe_id = ?")
                ->execute([$teamId, (string)$equipeId]);
        } catch (\Throwable $e) {}

        AuditLog::ecrire('suppression_equipe', 'equipe', $equipe->id,
            ['nom' => $equipe->nom]);

        return response()->json(['statut' => 'supprime']);
    }

    /**
     * POST /api/v1/equipes/{id}/repos
     * Mettre une équipe en congé ou repos (et synchroniser ses membres).
     */
    public function setRepos(Request $request, string $id)
    {
        $equipe = Equipe::findOrFail($id);
        $data = $request->validate([
            'en_repos' => 'required|boolean',
            'repos_motif' => 'nullable|string|max:80',
            'repos_debut' => 'nullable|date',
            'repos_fin' => 'nullable|date|after_or_equal:repos_debut',
        ]);

        $payload = $data['en_repos']
            ? [
                'en_repos' => true,
                'repos_motif' => $data['repos_motif'] ?? 'Repos',
                'repos_debut' => $data['repos_debut'] ?? now()->toDateString(),
                'repos_fin' => $data['repos_fin'] ?? now()->toDateString(),
            ]
            : [
                'en_repos' => false,
                'repos_motif' => null,
                'repos_debut' => null,
                'repos_fin' => null,
            ];

        $equipe->update($payload);
        Compte::where('equipe_id', $equipe->id)->update($payload);

        AuditLog::ecrire('equipe_repos', 'equipe', $equipe->id, [
            'nom' => $equipe->nom,
            'en_repos' => $equipe->en_repos,
            'motif' => $equipe->repos_motif,
            'debut' => $equipe->repos_debut?->toDateString(),
            'fin' => $equipe->repos_fin?->toDateString(),
        ]);

        $msgGeneral = $equipe->en_repos
            ? "Info RH : L'équipe {$equipe->nom} est en {$equipe->repos_motif} du " . ($equipe->repos_debut?->format('d/m/Y') ?? '') . ' au ' . ($equipe->repos_fin?->format('d/m/Y') ?? '') . '.'
            : "Info RH : L'équipe {$equipe->nom} a repris le service et est de nouveau disponible.";
        MessagerieController::publierMessageGeneral($equipe->entreprise_id ?? Tenant::entrepriseId(), $msgGeneral);

        return response()->json([
            'ok' => true,
            'equipe' => $equipe->fresh()->load('ville:id,nom', 'chef:id,nom', 'comptes:id,equipe_id,nom,role,identifiant,en_repos,repos_motif,repos_debut,repos_fin'),
        ]);
    }
}
