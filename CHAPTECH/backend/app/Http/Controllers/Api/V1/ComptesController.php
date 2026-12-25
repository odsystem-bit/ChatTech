<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Compte;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Console admin & coordination : gestion des comptes du tenant.
 * TenantScope borne tout au tenant courant.
 */
class ComptesController extends Controller
{
    private const ROLES_ASSIGNABLES = [
        'admin', 'coordonnateur', 'superviseur', 'gestionnaire',
        'conformite', 'rh', 'comptable', 'gfo', 'prestataire',
        'logistique', 'moona', 'chef', 'chef_equipe', 'technicien',
    ];

    public function index()
    {
        $compte = Tenant::compte();
        $query = Compte::with(['equipe:id,nom,chef_compte_id', 'ville:id,nom,code'])->where('actif', true);

        // Cloisonnement :
        // Les techniciens voient les membres de leur équipe + l'encadrement (admin, coordonnateur, superviseur, conformité, gestionnaire)
        if ($compte && $compte->role === 'technicien' && $compte->equipe_id) {
            $query->where(function ($q) use ($compte) {
                $q->where('equipe_id', $compte->equipe_id)
                  ->orWhereIn('role', ['admin', 'coordonnateur', 'superviseur', 'conformite', 'gestionnaire', 'rh', 'comptable', 'chef']);
            });
        } elseif ($compte && $compte->isDeVille() && !in_array($compte->role, ['admin', 'super_admin', 'chef'])) {
            // Coordinateurs de ville voient leur ville + comptes nationaux
            $query->where(function ($q) use ($compte) {
                $q->where('ville_id', $compte->ville_id)
                  ->orWhereNull('ville_id');
            });
        }

        return $query->orderByRaw("CASE WHEN role = 'chef' THEN 1 WHEN role = 'admin' THEN 0 ELSE 2 END")
            ->orderBy('nom')
            ->paginate(250);
    }

    /**
     * Enregistre ou met à jour le token FCM de l'appareil mobile du technicien / utilisateur connecté.
     */
    public function enregistrerFcmToken(Request $request)
    {
        $compte = Tenant::compte();
        if (!$compte) {
            return response()->json(['error' => 'Non authentifié'], 401);
        }

        $data = $request->validate([
            'fcm_token' => 'required|string',
            'fcm_platform' => 'nullable|string|max:50',
        ]);

        if (\Illuminate\Support\Facades\Schema::hasColumn('comptes', 'fcm_token')) {
            $compte->update([
                'fcm_token' => $data['fcm_token'],
                'fcm_platform' => $data['fcm_platform'] ?? 'android',
            ]);
        }

        return response()->json([
            'success' => true,
            'message' => 'Token FCM enregistré avec succès pour les notifications push',
            'compte_id' => $compte->id,
            'identifiant' => $compte->identifiant,
        ]);
    }

    public function store(Request $request)
    {
        $compteActuel = Tenant::compte();

        $data = $request->validate([
            'identifiant' => [
                'required', 'string', 'max:60',
                Rule::unique('comptes', 'identifiant')->withoutTrashed(),
            ],
            'nom' => 'required|string|max:255',
            'password' => 'required|string|min:4',
            'role' => ['required', Rule::in(self::ROLES_ASSIGNABLES)],
            'ville_id' => [
                'nullable', 'integer',
                Rule::exists('villes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'equipe_id' => [
                'nullable', 'integer',
                Rule::exists('equipes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
        ]);

        if ($data['role'] === 'chef_equipe') {
            $data['role'] = 'chef';
        }

        // Si le créateur est un chef d'équipe, rattacher le nouveau compte à son équipe par défaut
        if ($compteActuel && in_array($compteActuel->role, ['chef', 'chef_equipe']) && empty($data['equipe_id'])) {
            $data['equipe_id'] = $compteActuel->equipe_id;
        }

        // Si le créateur est de ville (ex: coordinateur), rattacher à sa ville par défaut
        if ($compteActuel && $compteActuel->isDeVille() && empty($data['ville_id'])) {
            $data['ville_id'] = $compteActuel->ville_id;
        }

        $compte = Compte::create([
            'identifiant' => $data['identifiant'],
            'nom' => $data['nom'],
            'password_hash' => password_hash($data['password'], PASSWORD_BCRYPT),
            'role' => $data['role'],
            'ville_id' => $data['ville_id'] ?? null,
            'equipe_id' => $data['equipe_id'] ?? null,
            'actif' => true,
        ]);

        AuditLog::ecrire('creation_compte', 'compte', $compte->id,
            ['identifiant' => $compte->identifiant, 'role' => $compte->role]);

        // Si ce compte est Chef d'équipe avec une équipe choisie, synchroniser chef_compte_id sur l'équipe
        if ($compte->role === 'chef' && $compte->equipe_id) {
            \App\Models\Equipe::where('id', $compte->equipe_id)->update(['chef_compte_id' => $compte->id]);
        }

        // Inscription automatique immédiate dans le groupe général, de ville et d'équipe
        if ($entrepriseId = Tenant::entrepriseId()) {
            MessagerieController::synchroniserCanaux($entrepriseId);
        }

        $this->syncFibreTrackAccount($compte);

        return response()->json($compte->load('ville:id,nom', 'equipe:id,nom'), 201);
    }

    public function update(Request $request, string $id)
    {
        $compte = Compte::findOrFail($id);
        $ancienIdentifiant = $compte->identifiant;
        $ancienneEquipeId = $compte->equipe_id;
        $ancienRole = $compte->role;

        $data = $request->validate([
            'identifiant' => [
                'sometimes', 'string', 'max:60',
                Rule::unique('comptes', 'identifiant')->withoutTrashed()
                    ->ignore($compte->id),
            ],
            'nom' => 'sometimes|string|max:255',
            'password' => 'nullable|string|min:4',
            'role' => ['sometimes', Rule::in(self::ROLES_ASSIGNABLES)],
            'ville_id' => [
                'nullable', 'integer',
                Rule::exists('villes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'equipe_id' => [
                'nullable', 'integer',
                Rule::exists('equipes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'actif' => 'sometimes|boolean',
        ]);

        if (($data['role'] ?? null) === 'chef_equipe') {
            $data['role'] = 'chef';
        }

        $changementCode = false;
        if (!empty($data['password'])) {
            $data['password_hash'] = password_hash($data['password'], PASSWORD_BCRYPT);
            $changementCode = true;
        }
        unset($data['password']);

        $compte->update($data);

        // Synchroniser la responsabilité Chef d'équipe sur la table equipes
        if ($ancienRole === 'chef' && $ancienneEquipeId && ($compte->role !== 'chef' || (int) $compte->equipe_id !== (int) $ancienneEquipeId)) {
            \App\Models\Equipe::where('id', $ancienneEquipeId)
                ->where('chef_compte_id', $compte->id)
                ->update(['chef_compte_id' => null]);
        }
        if ($compte->role === 'chef' && $compte->equipe_id) {
            \App\Models\Equipe::where('id', $compte->equipe_id)->update(['chef_compte_id' => $compte->id]);
        }

        AuditLog::ecrire('modification_compte', 'compte', $compte->id, [
            'identifiant' => $compte->identifiant,
            'nom' => $compte->nom,
            'role' => $compte->role,
            'code_modifie' => $changementCode,
        ]);

        // Synchroniser instantanément les canaux ChatTech
        if ($entrepriseId = Tenant::entrepriseId()) {
            MessagerieController::synchroniserCanaux($entrepriseId);
        }

        $this->syncFibreTrackAccount($compte, null, $ancienIdentifiant);

        return $compte->load('ville:id,nom', 'equipe:id,nom');
    }

    public function destroy(string $id)
    {
        $compte = Compte::findOrFail($id);

        if ($compte->id === Tenant::compte()->id) {
            return response()->json(
                ['error' => 'Impossible de supprimer son propre compte'], 422
            );
        }

        $identifiant = $compte->identifiant;
        $compteId = $compte->id;

        // 1. Désactiver et rompre tout lien d'équipe dans ct_comptes
        $compte->update([
            'actif' => false,
            'equipe_id' => null,
            'ville_id' => null,
        ]);
        $compte->delete(); // soft delete

        // 2. Révoquer immédiatement tous les jetons actifs
        try {
            DB::table('auth_tokens')->where('compte_id', $compteId)->delete();
        } catch (\Throwable $e) {}

        // 3. Supprimer définitivement du côté FibreTrack (table accounts)
        try {
            $pdo = DB::connection()->getPdo();
            $pdo->prepare('DELETE FROM accounts WHERE chaptech_compte_id = ? OR LOWER(identifiant) = LOWER(?) OR id = ?')
                ->execute([(string)$compteId, strtolower($identifiant), 'ct_acc_' . $compteId]);
        } catch (\Throwable $e) {}

        AuditLog::ecrire('suppression_compte', 'compte', $compteId,
            ['identifiant' => $identifiant]);

        return response()->json(['statut' => 'supprime']);
    }

    private function syncFibreTrackAccount(Compte $compte, ?bool $forceActif = null, ?string $ancienIdentifiant = null): void
    {
        try {
            $pdo = DB::connection()->getPdo();
            if ($forceActif === false || !empty($compte->deleted_at) || empty($compte->actif)) {
                $pdo->prepare('DELETE FROM accounts WHERE chaptech_compte_id = ? OR LOWER(identifiant) = LOWER(?) OR id = ?')
                    ->execute([(string)$compte->id, strtolower($compte->identifiant), 'ct_acc_' . $compte->id]);
                return;
            }
            $teamId = (!$compte->equipe_id || (int)$compte->equipe_id === 1)
                ? 'team_telecom_btp_001'
                : ('ct_team_' . $compte->equipe_id);
            $role = in_array($compte->role, ['chef', 'chef_equipe', 'superviseur'], true)
                ? 'chef_equipe'
                : (in_array($compte->role, ['super_admin', 'admin', 'coordonnateur'], true) ? 'super_admin' : 'technicien');
            $actif = 1;

            $ex = $pdo->prepare('SELECT id FROM accounts WHERE chaptech_compte_id = ? OR LOWER(identifiant) = LOWER(?) OR LOWER(identifiant) = LOWER(?) LIMIT 1');
            $ex->execute([(string)$compte->id, $compte->identifiant, $ancienIdentifiant ?: $compte->identifiant]);
            $existingId = $ex->fetchColumn();

            if ($existingId) {
                $pdo->prepare('UPDATE accounts SET identifiant = ?, team_id = ?, nom = ?, password_hash = ?, role = ?, actif = ?, updated_at = NOW() WHERE id = ?')
                    ->execute([$compte->identifiant, $teamId, $compte->nom, $compte->password_hash, $role, $actif, $existingId]);
            } else {
                $accId = 'ct_acc_' . $compte->id;
                $now = date('Y-m-d H:i:s');
                $pdo->prepare('INSERT INTO accounts (id, team_id, nom, identifiant, password_hash, role, actif, entreprise_id, chaptech_compte_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                    ->execute([$accId, $teamId, $compte->nom, $compte->identifiant, $compte->password_hash, $role, $actif, 'ent_' . ($compte->entreprise_id ?? 1), (string)$compte->id, $now, $now]);
            }
        } catch (\Throwable $e) {}
    }

    /**
     * POST /api/v1/comptes/{id}/repos
     * Mettre un technicien / compte en congé ou temps de repos (ou le remettre disponible).
     */
    public function setRepos(Request $request, string $id)
    {
        $compte = Compte::findOrFail($id);
        $data = $request->validate([
            'en_repos' => 'required|boolean',
            'repos_motif' => 'nullable|string|max:80',
            'repos_debut' => 'nullable|date',
            'repos_fin' => 'nullable|date|after_or_equal:repos_debut',
        ]);

        if ($data['en_repos']) {
            $compte->update([
                'en_repos' => true,
                'repos_motif' => $data['repos_motif'] ?? 'Repos',
                'repos_debut' => $data['repos_debut'] ?? now()->toDateString(),
                'repos_fin' => $data['repos_fin'] ?? now()->toDateString(),
            ]);
        } else {
            $compte->update([
                'en_repos' => false,
                'repos_motif' => null,
                'repos_debut' => null,
                'repos_fin' => null,
            ]);
        }

        AuditLog::ecrire('compte_repos', 'compte', $compte->id, [
            'nom' => $compte->nom,
            'en_repos' => $compte->en_repos,
            'motif' => $compte->repos_motif,
            'debut' => $compte->repos_debut?->toDateString(),
            'fin' => $compte->repos_fin?->toDateString(),
        ]);

        $eqNom = $compte->equipe?->nom ? " ({$compte->equipe->nom})" : '';
        $msgGeneral = $compte->en_repos
            ? "Info RH : {$compte->nom}{$eqNom} est en {$compte->repos_motif} du " . ($compte->repos_debut?->format('d/m/Y') ?? '') . ' au ' . ($compte->repos_fin?->format('d/m/Y') ?? '') . '.'
            : "Info RH : {$compte->nom}{$eqNom} a repris le service et est de nouveau disponible.";
        MessagerieController::publierMessageGeneral($compte->entreprise_id ?? Tenant::entrepriseId(), $msgGeneral);

        return response()->json([
            'ok' => true,
            'compte' => $compte->fresh()->load('ville:id,nom', 'equipe:id,nom'),
        ]);
    }
}
