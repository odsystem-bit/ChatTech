<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Article;
use App\Models\AuditLog;
use App\Models\Compte;
use App\Models\Entreprise;
use App\Models\Equipe;
use App\Models\Intervention;
use App\Models\MouvementStock;
use App\Models\Stock;
use App\Models\Ville;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;

class AuditController extends Controller
{
    /**
     * GET /api/v1/audit/journal — Journal exhaustif d'audit (§13 ARCHITECTURE.md).
     * Accessible aux admins et super-admins.
     */
    public function journal(Request $request)
    {
        $compte = Tenant::compte();
        $query = AuditLog::orderByDesc('created_at');

        if ($compte->role !== 'super_admin') {
            $query->where('entreprise_id', Tenant::entrepriseId());
        } elseif ($request->filled('entreprise_id')) {
            $query->where('entreprise_id', $request->entreprise_id);
        }

        if ($request->filled('action')) {
            $query->where('action', 'like', '%' . $request->action . '%');
        }
        if ($request->filled('compte_id')) {
            $query->where('compte_id', $request->compte_id);
        }
        if ($request->filled('date')) {
            $query->whereDate('created_at', $request->date);
        }

        $logs = $query->paginate(50);

        // Enrichir avec les informations du compte
        $compteIds = collect($logs->items())->pluck('compte_id')->filter()->unique();
        $comptes = Compte::withoutGlobalScopes()
            ->whereIn('id', $compteIds)
            ->get(['id', 'nom', 'identifiant', 'role'])
            ->keyBy('id');

        $logs->getCollection()->transform(function ($item) use ($comptes) {
            $c = $comptes->get($item->compte_id);
            $item->auteur_nom = $c?->nom ?? 'Système';
            $item->auteur_role = $c?->role ?? 'système';
            $item->auteur_identifiant = $c?->identifiant ?? '—';
            return $item;
        });

        return response()->json($logs);
    }

    /**
     * GET /api/v1/audit/sauvegarde — Export instantané et complet des données du tenant.
     * Fournit une sauvegarde JSON pour la sécurité et la continuité d'activité (§8 PLAN.md).
     */
    public function sauvegarde(Request $request)
    {
        $compte = Tenant::compte();
        $entrepriseId = Tenant::entrepriseId();
        $entreprise = Entreprise::withoutGlobalScopes()->findOrFail($entrepriseId);

        // Récupération complète et étanche des données du tenant
        $villes = Ville::where('entreprise_id', $entrepriseId)->get();
        $equipes = Equipe::where('entreprise_id', $entrepriseId)->get();
        $comptes = Compte::where('entreprise_id', $entrepriseId)
            ->get(['id', 'entreprise_id', 'ville_id', 'equipe_id', 'nom', 'identifiant', 'role', 'actif', 'created_at']);
        $articles = Article::where('entreprise_id', $entrepriseId)->get();
        $stocks = Stock::where('entreprise_id', $entrepriseId)->get();
        $mouvements = MouvementStock::where('entreprise_id', $entrepriseId)->orderByDesc('created_at')->take(5000)->get();
        $interventions = Intervention::where('entreprise_id', $entrepriseId)
            ->with(['pointsGps', 'photos:id,intervention_id,type,nom,horodatage'])
            ->get();

        // Enregistrement de l'action dans le journal d'audit
        AuditLog::ecrire('SAUVEGARDE_TELECHARGEE', 'entreprise', $entrepriseId, [
            'total_interventions' => $interventions->count(),
            'total_equipes' => $equipes->count(),
            'total_comptes' => $comptes->count(),
        ]);

        $snapshot = [
            'version' => '1.0',
            'date_export' => now()->toIso8601String(),
            'exporte_par' => [
                'id' => $compte->id,
                'nom' => $compte->nom,
                'role' => $compte->role,
            ],
            'entreprise' => $entreprise,
            'villes' => $villes,
            'equipes' => $equipes,
            'comptes' => $comptes,
            'articles' => $articles,
            'stocks' => $stocks,
            'mouvements_stock' => $mouvements,
            'interventions' => $interventions,
        ];

        $nomFichier = 'sauvegarde_' . preg_replace('/[^a-zA-Z0-9_-]/', '_', $entreprise->nom) . '_' . date('Y-m-d_His') . '.json';

        return response()->json($snapshot, 200, [
            'Content-Type' => 'application/json',
            'Content-Disposition' => "attachment; filename=\"{$nomFichier}\"",
        ]);
    }
}
