<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Compte;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class ComptaController extends Controller
{
    /**
     * GET /api/v1/compta/dashboard
     * Synthèse financière, projets & rentabilité, pièces comptables, obligations fiscales & CNSS.
     */
    public function dashboard(Request $request)
    {
        $entrepriseId = Tenant::entrepriseId();
        $activite = $request->query('activite');
        $projetId = $request->query('projet_id');

        $projets = DB::table('compta_projets')
            ->where('entreprise_id', $entrepriseId)
            ->orderByDesc('id')
            ->get();

        $piecesQuery = DB::table('compta_pieces')
            ->where('entreprise_id', $entrepriseId);
        if ($activite && $activite !== 'tous') {
            $piecesQuery->where('activite', $activite);
        }
        if ($projetId) {
            $piecesQuery->where('projet_id', (int) $projetId);
        }
        $pieces = $piecesQuery->orderByDesc('date_piece')->orderByDesc('id')->get();

        $toutesPieces = DB::table('compta_pieces')
            ->where('entreprise_id', $entrepriseId)
            ->get();

        $projetsAvecRentabilite = $projets->map(function ($p) use ($toutesPieces) {
            $depenses = (float) $toutesPieces
                ->where('projet_id', $p->id)
                ->where('type', 'depense')
                ->sum('montant');
            $recettes = (float) $toutesPieces
                ->where('projet_id', $p->id)
                ->where('type', 'recette')
                ->sum('montant');
            $baseCa = $recettes > 0 ? $recettes : (float) $p->montant_facture;
            $p->total_depenses = $depenses;
            $p->total_recettes = $recettes;
            $p->benefice_net = $baseCa - $depenses;
            return $p;
        });

        $obligations = DB::table('compta_obligations_fiscales')
            ->where('entreprise_id', $entrepriseId)
            ->orderByDesc('id')
            ->get();

        $totalRecettes = (float) $toutesPieces->where('type', 'recette')->sum('montant');
        $totalDepenses = (float) $toutesPieces->where('type', 'depense')->sum('montant');
        $totalFactureProjets = (float) $projets->sum('montant_facture');
        $caEffectif = $totalRecettes > 0 ? $totalRecettes : $totalFactureProjets;

        $cnssStats = [
            'total_employes' => Compte::where('role', '!=', 'super_admin')->count(),
            'inscrits_cnss' => DB::table('rh_dossiers_employes')
                ->where('entreprise_id', $entrepriseId)
                ->where('cnss_inscrit', true)
                ->count(),
        ];

        return response()->json([
            'stats' => [
                'total_recettes' => $totalRecettes,
                'total_facture_projets' => $totalFactureProjets,
                'total_depenses' => $totalDepenses,
                'benefice_net' => $caEffectif - $totalDepenses,
                'obligations_a_payer' => (float) $obligations->whereIn('statut', ['a_payer', 'en_retard'])->sum('montant'),
            ],
            'cnss' => $cnssStats,
            'projets' => $projetsAvecRentabilite,
            'pieces' => $pieces,
            'obligations' => $obligations,
        ]);
    }

    /**
     * POST /api/v1/compta/projets
     */
    public function storeProjet(Request $request)
    {
        $entrepriseId = Tenant::entrepriseId();
        $data = $request->validate([
            'nom' => 'required|string|max:150',
            'activite' => 'required|in:raccordement_client,maintenance_reseau,deploiement,it,autre',
            'client_nom' => 'nullable|string|max:150',
            'montant_facture' => 'nullable|numeric|min:0',
            'statut' => 'nullable|in:en_cours,facture,solde',
            'date_debut' => 'nullable|date',
            'date_fin' => 'nullable|date',
            'notes' => 'nullable|string|max:1000',
        ]);

        $id = DB::table('compta_projets')->insertGetId([
            'entreprise_id' => $entrepriseId,
            'nom' => $data['nom'],
            'activite' => $data['activite'],
            'client_nom' => $data['client_nom'] ?? null,
            'montant_facture' => $data['montant_facture'] ?? 0,
            'statut' => $data['statut'] ?? 'en_cours',
            'date_debut' => $data['date_debut'] ?? now()->toDateString(),
            'date_fin' => $data['date_fin'] ?? null,
            'notes' => $data['notes'] ?? null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json(['ok' => true, 'id' => $id], 201);
    }

    /**
     * PATCH /api/v1/compta/projets/{id}
     */
    public function updateProjet(Request $request, int $id)
    {
        $entrepriseId = Tenant::entrepriseId();
        $data = $request->validate([
            'montant_facture' => 'nullable|numeric|min:0',
            'statut' => 'nullable|in:en_cours,facture,solde',
        ]);

        DB::table('compta_projets')
            ->where('id', $id)
            ->where('entreprise_id', $entrepriseId)
            ->update(array_filter([
                'montant_facture' => $data['montant_facture'] ?? null,
                'statut' => $data['statut'] ?? null,
                'updated_at' => now(),
            ], fn ($v) => $v !== null));

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/v1/compta/pieces
     * Enregistre une dépense ou recette avec facture normalisée / justificatif optionnel.
     */
    public function storePiece(Request $request)
    {
        $entrepriseId = Tenant::entrepriseId();
        $data = $request->validate([
            'projet_id' => 'nullable|integer',
            'activite' => 'required|in:raccordement_client,maintenance_reseau,deploiement,it,autre',
            'type' => 'required|in:depense,recette',
            'categorie' => 'required|string|max:60',
            'libelle' => 'required|string|max:200',
            'montant' => 'required|numeric|min:0.01',
            'date_piece' => 'required|date',
            'numero_facture_normalisee' => 'nullable|string|max:100',
            'justificatif' => 'nullable|file|max:8192|mimes:jpg,jpeg,png,webp,pdf',
        ]);

        $justifUrl = null;
        $justifNom = null;
        if ($request->hasFile('justificatif')) {
            $file = $request->file('justificatif');
            $path = $file->store("compta/ent_{$entrepriseId}", 'public');
            $justifUrl = '/storage/' . ltrim($path, '/');
            $justifNom = $file->getClientOriginalName();
        }

        $id = DB::table('compta_pieces')->insertGetId([
            'entreprise_id' => $entrepriseId,
            'projet_id' => !empty($data['projet_id']) ? (int) $data['projet_id'] : null,
            'activite' => $data['activite'],
            'type' => $data['type'],
            'categorie' => $data['categorie'],
            'libelle' => $data['libelle'],
            'montant' => $data['montant'],
            'date_piece' => $data['date_piece'],
            'numero_facture_normalisee' => $data['numero_facture_normalisee'] ?? null,
            'justificatif_url' => $justifUrl,
            'justificatif_nom' => $justifNom,
            'saisi_par' => Tenant::compte()?->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        AuditLog::ecrire('compta_piece_creee', 'compta_piece', $id, [
            'type' => $data['type'],
            'montant' => $data['montant'],
            'libelle' => $data['libelle'],
        ]);

        return response()->json(['ok' => true, 'id' => $id], 201);
    }

    /**
     * DELETE /api/v1/compta/pieces/{id}
     */
    public function deletePiece(int $id)
    {
        $entrepriseId = Tenant::entrepriseId();
        DB::table('compta_pieces')
            ->where('id', $id)
            ->where('entreprise_id', $entrepriseId)
            ->delete();
        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/v1/compta/obligations
     */
    public function storeObligation(Request $request)
    {
        $entrepriseId = Tenant::entrepriseId();
        $data = $request->validate([
            'type' => 'required|in:impot,irf,patente,cnss,tva,autre',
            'periode' => 'required|string|max:30',
            'montant' => 'required|numeric|min:0',
            'date_echeance' => 'nullable|date',
            'statut' => 'nullable|in:a_payer,paye,en_retard',
            'reference_paiement' => 'nullable|string|max:120',
            'notes' => 'nullable|string|max:255',
        ]);

        $id = DB::table('compta_obligations_fiscales')->insertGetId([
            'entreprise_id' => $entrepriseId,
            'type' => $data['type'],
            'periode' => $data['periode'],
            'montant' => $data['montant'],
            'date_echeance' => $data['date_echeance'] ?? null,
            'statut' => $data['statut'] ?? 'a_payer',
            'date_paiement' => ($data['statut'] ?? 'a_payer') === 'paye' ? now()->toDateString() : null,
            'reference_paiement' => $data['reference_paiement'] ?? null,
            'notes' => $data['notes'] ?? null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json(['ok' => true, 'id' => $id], 201);
    }

    /**
     * PATCH /api/v1/compta/obligations/{id}
     */
    public function updateObligation(Request $request, int $id)
    {
        $entrepriseId = Tenant::entrepriseId();
        $data = $request->validate([
            'statut' => 'required|in:a_payer,paye,en_retard',
            'reference_paiement' => 'nullable|string|max:120',
        ]);

        DB::table('compta_obligations_fiscales')
            ->where('id', $id)
            ->where('entreprise_id', $entrepriseId)
            ->update([
                'statut' => $data['statut'],
                'date_paiement' => $data['statut'] === 'paye' ? now()->toDateString() : null,
                'reference_paiement' => $data['reference_paiement'] ?? null,
                'updated_at' => now(),
            ]);

        return response()->json(['ok' => true]);
    }
}
