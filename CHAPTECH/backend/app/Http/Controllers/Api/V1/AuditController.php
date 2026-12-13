<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Compte;
use App\Models\Equipe;
use App\Models\Intervention;
use App\Models\ReferentielFat;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;

class AuditController extends Controller
{
    /**
     * GET /api/v1/audit/journal — Journal d'audit des actions sensibles.
     */
    public function journal(Request $request)
    {
        $compte = Tenant::compte();
        $query = AuditLog::query()->orderByDesc('created_at');

        if ($compte && $compte->role !== 'super_admin' && $compte->entreprise_id) {
            $query->where('entreprise_id', $compte->entreprise_id);
        }

        if ($request->filled('action')) {
            $query->where('action', 'like', '%' . $request->query('action') . '%');
        }

        $limit = min(200, max(10, (int) $request->query('limit', 50)));
        $entries = $query->take($limit)->get();

        return response()->json([
            'total' => $entries->count(),
            'donnees' => $entries,
        ]);
    }

    /**
     * GET /api/v1/audit/sauvegarde — Export JSON de sauvegarde du tenant.
     */
    public function sauvegarde()
    {
        $compte = Tenant::compte();
        $entrepriseId = $compte?->entreprise_id;

        $payload = [
            'genere_le' => now()->toIso8601String(),
            'entreprise_id' => $entrepriseId,
            'comptes' => Compte::when($entrepriseId, fn ($q) => $q->where('entreprise_id', $entrepriseId))
                ->select('id', 'entreprise_id', 'equipe_id', 'identifiant', 'nom', 'role', 'actif', 'ville_id', 'created_at')
                ->get(),
            'equipes' => Equipe::when($entrepriseId, fn ($q) => $q->where('entreprise_id', $entrepriseId))->get(),
            'interventions_count' => Intervention::when($entrepriseId, fn ($q) => $q->where('entreprise_id', $entrepriseId))->count(),
            'fats_count' => ReferentielFat::count(),
        ];

        AuditLog::ecrire('audit.sauvegarde', 'entreprise', $entrepriseId);

        return response()->json($payload);
    }
}
