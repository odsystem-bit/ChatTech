<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Compte;
use App\Models\Entreprise;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Console super-admin plateforme (§17.3) : gestion des entreprises.
 * Route protégée par role:super_admin — seul ce rôle voit tous
 * les tenants (modèle sans scope tenant, requêtes explicites).
 */
class EntreprisesController extends Controller
{
    public function index()
    {
        return Entreprise::orderBy('nom')
            ->withCount([
                'equipes' => fn ($q) => $q->withoutGlobalScopes(),
                'comptes' => fn ($q) => $q->withoutGlobalScopes(),
            ])
            ->paginate(50);
    }

    public function show(string $id)
    {
        return Entreprise::with([
            'equipes' => fn ($q) => $q->withoutGlobalScopes()->withCount([
                'comptes' => fn ($c) => $c->withoutGlobalScopes(),
            ]),
        ])->findOrFail($id);
    }

    /**
     * Crée une entreprise + son premier compte admin dans la même
     * transaction — sans compte admin, personne ne peut se connecter.
     */
    public function store(Request $request)
    {
        $data = $request->validate([
            // Unique parmi les actives : le login résout l'entreprise
            // par son nom — deux homonymes créeraient une ambiguïté.
            'nom' => ['required', 'string', 'max:255',
                      Rule::unique('entreprises', 'nom')->withoutTrashed()],
            'etat_abonnement' => ['sometimes', Rule::in(['essai', 'actif', 'lecture_seule', 'suspendu'])],
            'fin_abonnement' => 'nullable|date',
            'limite_equipes' => 'sometimes|integer|min:1',
            'epi_obligatoire' => 'sometimes|boolean',
            // Unique globalement : le login ne demande pas l'entreprise
            'admin_identifiant' => ['required', 'string', 'max:60',
                                    Rule::unique('comptes', 'identifiant')->withoutTrashed()],
            'admin_nom' => 'required|string|max:255',
            'admin_password' => 'required|string|min:4',
            'modules_actifs' => 'sometimes|array',
        ]);

        return DB::transaction(function () use ($data) {
            $mods = array_merge(
                ['raccordement' => true, 'rh' => false, 'comptabilite' => false, 'reseau_ftth' => false],
                $data['modules_actifs'] ?? []
            );
            $entreprise = Entreprise::create([
                'nom' => $data['nom'],
                'etat_abonnement' => $data['etat_abonnement'] ?? 'essai',
                'fin_abonnement' => $data['fin_abonnement'] ?? now()->addMonth(),
                'limite_equipes' => $data['limite_equipes'] ?? 5,
                'epi_obligatoire' => $data['epi_obligatoire'] ?? false,
                'modules_actifs' => $mods,
            ]);

            $admin = Compte::withoutGlobalScopes()->create([
                'entreprise_id' => $entreprise->id,
                'identifiant' => $data['admin_identifiant'],
                'nom' => $data['admin_nom'],
                'password_hash' => password_hash($data['admin_password'], PASSWORD_BCRYPT),
                'role' => 'admin',
                'actif' => true,
            ]);

            try {
                MessagerieController::synchroniserCanaux($entreprise->id);
            } catch (\Throwable) {
            }

            AuditLog::ecrire('creation_entreprise', 'entreprise', $entreprise->id,
                ['nom' => $entreprise->nom, 'admin' => $admin->identifiant],
                $entreprise->id);

            return response()->json([
                'entreprise' => $entreprise,
                'admin' => $admin->only(['id', 'identifiant', 'nom', 'role']),
            ], 201);
        });
    }

    public function update(Request $request, string $id)
    {
        $entreprise = Entreprise::findOrFail($id);

        $data = $request->validate([
            'nom' => ['sometimes', 'string', 'max:255',
                      Rule::unique('entreprises', 'nom')->withoutTrashed()
                          ->ignore($entreprise->id)],
            'etat_abonnement' => ['sometimes', Rule::in(['essai', 'actif', 'lecture_seule', 'suspendu'])],
            'fin_abonnement' => 'nullable|date',
            'limite_equipes' => 'sometimes|integer|min:1',
            'epi_obligatoire' => 'sometimes|boolean',
            'admin_password' => 'nullable|string|min:4',
            'modules_actifs' => 'sometimes|array',
            'modules_actifs.raccordement' => 'nullable|boolean',
            'modules_actifs.rh' => 'nullable|boolean',
            'modules_actifs.comptabilite' => 'nullable|boolean',
            'modules_actifs.reseau_ftth' => 'nullable|boolean',
        ]);

        $adminPassword = $data['admin_password'] ?? null;
        unset($data['admin_password']);

        if (isset($data['modules_actifs']) && is_array($data['modules_actifs'])) {
            $current = is_array($entreprise->modules_actifs) ? $entreprise->modules_actifs : [];
            $data['modules_actifs'] = array_merge([
                'raccordement' => true,
                'rh' => false,
                'comptabilite' => false,
                'reseau_ftth' => false,
            ], $current, $data['modules_actifs']);
        }

        $entreprise->update($data);

        if ($adminPassword) {
            $adminCompte = Compte::withoutGlobalScopes()
                ->where('entreprise_id', $entreprise->id)
                ->where('role', 'admin')
                ->orderBy('id')
                ->first();
            if ($adminCompte) {
                $adminCompte->update(['password_hash' => password_hash($adminPassword, PASSWORD_BCRYPT)]);
                AuditLog::ecrire('reinit_password_admin_entreprise', 'compte', $adminCompte->id, [
                    'entreprise' => $entreprise->nom,
                ], $entreprise->id);
            }
        }

        AuditLog::ecrire('modification_entreprise', 'entreprise', $entreprise->id,
            $data, $entreprise->id);

        return $entreprise;
    }

    public function destroy(string $id)
    {
        $entreprise = Entreprise::findOrFail($id);
        $entreprise->delete(); // soft delete — données conservées

        AuditLog::ecrire('suppression_entreprise', 'entreprise', $entreprise->id,
            ['nom' => $entreprise->nom], $entreprise->id);

        return response()->json(['statut' => 'supprime']);
    }

    /**
     * PATCH /api/v1/entreprises/{id}/modules
     * Active ou désactive les modules SaaS (rh, comptabilite, reseau_ftth) pour une entreprise.
     */
    public function updateModules(Request $request, string $id)
    {
        $entreprise = Entreprise::findOrFail($id);
        $data = $request->validate([
            'modules_actifs' => 'required|array',
            'modules_actifs.raccordement' => 'nullable|boolean',
            'modules_actifs.rh' => 'nullable|boolean',
            'modules_actifs.comptabilite' => 'nullable|boolean',
            'modules_actifs.reseau_ftth' => 'nullable|boolean',
        ]);

        $current = is_array($entreprise->modules_actifs) ? $entreprise->modules_actifs : [];
        $merged = array_merge([
            'raccordement' => true,
            'rh' => false,
            'comptabilite' => false,
            'reseau_ftth' => false,
        ], $current, $data['modules_actifs']);

        $entreprise->update(['modules_actifs' => $merged]);

        AuditLog::ecrire('modules_entreprise_maj', 'entreprise', $entreprise->id, [
            'nom' => $entreprise->nom,
            'modules_actifs' => $merged,
        ], $entreprise->id);

        return response()->json([
            'ok' => true,
            'entreprise' => $entreprise->fresh(),
        ]);
    }
}
