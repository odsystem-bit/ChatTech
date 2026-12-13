<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Intervention;
use App\Models\ReferentielFat;
use App\Models\Ville;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class DossiersController extends Controller
{
    /**
     * GET /api/v1/dossiers/du-jour — liste des dossiers d'une journée donnée.
     * Accessible par coordonnateur, superviseur, admin, conformité.
     */
    public function duJour(Request $request)
    {
        $compte = Tenant::compte();
        $dateParam = $request->query('date');
        $date = ($dateParam && $dateParam !== 'tous' && $dateParam !== 'all') ? $dateParam : 'tous';
        $villeId = $request->query('ville_id');

        // Isolation de ville (§2, §3 PLAN.md) :
        // Un coordonnateur ou superviseur de ville ne peut voir que sa propre ville.
        if ($compte->isDeVille()) {
            $villeId = $compte->ville_id;
        }

        $withRelations = [
            'ville:id,nom,code',
            'equipe:id,nom',
            'dispatchePar:id,nom',
            'pointsGps:id,intervention_id,type,lat,lng,numero',
        ];
        if ($request->boolean('include_photos')) {
            $withRelations[] = 'photos:id,intervention_id,type,fichier,nom,lat,lng';
        }

        $query = Intervention::with($withRelations)
            ->select('id', 'entreprise_id', 'ville_id', 'equipe_id', 'chef_nom', 'client_nom',
                     'client_tel', 'mobile', 'adresse', 'fat_ref', 'latitude_fat', 'longitude_fat', 'fat_photo_url',
                     'statut', 'statut_distribution', 'etape_terrain', 'type_intervention', 'motif_sav',
                     'date', 'date_dossier', 'dispatche_par', 'dispatche_le', 'motif_non_traite',
                     'puissance_fat_dbm', 'puissance_pto_dbm', 'lineaire_m', 'port', 'ports_disponibles', 'port_disponible',
                     'type_cable', 'mac', 'sn', 'ont_sn', 'materiel_pose', 'notes',
                     'created_at', 'updated_at')
            ->orderBy('created_at', 'desc');

        // Si une date spécifique est demandée (et pas 'tous' / 'all') :
        if ($dateParam && $dateParam !== 'tous' && $dateParam !== 'all') {
            $query->whereDate('date_dossier', $dateParam);
        }

        if ($villeId) {
            $query->where('ville_id', $villeId);
        }

        if ($equipeId = $request->query('equipe_id')) {
            $query->where('equipe_id', $equipeId);
        }

        $dossiers = $query->get();

        $stats = [
            'total' => $dossiers->count(),
            'a_dispatcher' => $dossiers->where('statut_distribution', 'a_dispatcher')->count(),
            'dispatche' => $dossiers->where('statut_distribution', 'dispatche')->count(),
            'en_cours' => $dossiers->where('statut_distribution', 'en_cours')->count(),
            'termine' => $dossiers->where('statut_distribution', 'termine')->count(),
            'non_traite' => $dossiers->where('statut_distribution', 'non_traite')->count(),
        ];

        return response()->json([
            'date' => $date,
            'ville_id' => $villeId ? (int) $villeId : null,
            'stats' => $stats,
            'dossiers' => $dossiers,
        ]);
    }

    /**
     * POST /api/v1/dossiers — saisie / injection d'un ou plusieurs dossiers du jour.
     * Accessible par coordonnateur et admin.
     */
    public function store(Request $request)
    {
        $compte = Tenant::compte();

        // Supporte l'envoi d'un dossier unique OU d'un tableau 'dossiers' (batch 4-5 clients)
        $estBatch = $request->has('dossiers') && is_array($request->dossiers);
        $elements = $estBatch ? $request->dossiers : [$request->all()];

        $crees = [];

        foreach ($elements as $index => $item) {
            $data = validator($item, [
                'client_nom' => 'required|string|max:255',
                'client_tel' => 'nullable|string|max:50',
                'mobile' => 'nullable|string|max:50',
                'adresse' => 'nullable|string|max:255',
                'fat_ref' => 'nullable|string|max:100',
                'latitude_fat' => 'nullable|numeric',
                'longitude_fat' => 'nullable|numeric',
                'fat_photo_url' => 'nullable|string',
                'msan' => 'nullable|string|max:100',
                'offre_souscrite' => 'nullable|string|max:100',
                'ville_id' => [
                    'required', 'integer',
                    Rule::exists('villes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
                ],
                'date_dossier' => 'nullable|date',
                'notes' => 'nullable|string',
            ])->validate();

            // Vérification de la ville pour un coordonnateur de ville
            if ($compte->isDeVille() && (int) $data['ville_id'] !== (int) $compte->ville_id) {
                return response()->json([
                    'error' => "Action non autorisée sur la ville sélectionnée pour la ligne " . ($index + 1),
                ], 403);
            }

            $dateDossier = !empty($data['date_dossier']) ? $data['date_dossier'] : now()->toDateString();
            $fatRef = !empty($data['fat_ref']) ? trim($data['fat_ref']) : null;
            $latFat = !empty($data['latitude_fat']) ? (float)$data['latitude_fat'] : null;
            $lngFat = !empty($data['longitude_fat']) ? (float)$data['longitude_fat'] : null;
            $photoFat = !empty($data['fat_photo_url']) ? trim($data['fat_photo_url']) : null;

            // Si le boîtier FAT est dans le référentiel, auto-compléter ses coordonnées GPS pour le technicien
            if ($fatRef && (!$latFat || !$lngFat)) {
                $refFat = ReferentielFat::where('reference', $fatRef)->first();
                if ($refFat) {
                    $latFat = (float)$refFat->latitude;
                    $lngFat = (float)$refFat->longitude;
                    if (!$photoFat && $refFat->photo_url) {
                        $photoFat = $refFat->photo_url;
                    }
                }
            }

            $intervention = Intervention::create([
                'id' => (string) Str::uuid(),
                'entreprise_id' => Tenant::entrepriseId(),
                'ville_id' => $data['ville_id'],
                'cree_par' => $compte->id,
                'client_nom' => trim($data['client_nom']),
                'client_tel' => !empty($data['client_tel']) ? trim($data['client_tel']) : null,
                'mobile' => !empty($data['mobile']) ? trim($data['mobile']) : null,
                'adresse' => !empty($data['adresse']) ? trim($data['adresse']) : null,
                'fat_ref' => $fatRef,
                'latitude_fat' => $latFat,
                'longitude_fat' => $lngFat,
                'fat_photo_url' => $photoFat,
                'msan' => !empty($data['msan']) ? trim($data['msan']) : null,
                'offre_souscrite' => !empty($data['offre_souscrite']) ? trim($data['offre_souscrite']) : null,
                'notes' => !empty($data['notes']) ? trim($data['notes']) : null,
                'statut' => 'en_cours',
                'statut_distribution' => 'a_dispatcher',
                'date' => $dateDossier . ' ' . now()->toTimeString(),
                'date_dossier' => $dateDossier,
            ]);

            $crees[] = $intervention->load('ville:id,nom,code');
        }

        AuditLog::ecrire('injection_dossiers', 'interventions', null, [
            'count' => count($crees),
            'auteur' => $compte->nom,
        ]);

        return response()->json($estBatch ? $crees : $crees[0], 201);
    }

    /**
     * PUT /api/v1/dossiers/{id} — mise à jour d'un dossier avant traitement.
     */
    public function update(Request $request, string $id)
    {
        $compte = Tenant::compte();
        $dossier = Intervention::findOrFail($id);

        if ($compte->isDeVille() && (int) $dossier->ville_id !== (int) $compte->ville_id) {
            return response()->json(['error' => 'Dossier hors de votre ville'], 403);
        }

        $data = $request->validate([
            'client_nom' => 'sometimes|string|max:255',
            'client_tel' => 'nullable|string|max:50',
            'mobile' => 'nullable|string|max:50',
            'adresse' => 'nullable|string|max:255',
            'fat_ref' => 'nullable|string|max:100',
            'latitude_fat' => 'nullable|numeric',
            'longitude_fat' => 'nullable|numeric',
            'fat_photo_url' => 'nullable|string',
            'msan' => 'nullable|string|max:100',
            'offre_souscrite' => 'nullable|string|max:100',
            'notes' => 'nullable|string',
            'ville_id' => [
                'sometimes', 'integer',
                Rule::exists('villes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'date_dossier' => 'sometimes|date',
        ]);

        if (isset($data['fat_ref']) && !empty($data['fat_ref']) && empty($data['latitude_fat'])) {
            $refFat = ReferentielFat::where('reference', trim($data['fat_ref']))->first();
            if ($refFat) {
                $data['latitude_fat'] = (float)$refFat->latitude;
                $data['longitude_fat'] = (float)$refFat->longitude;
                if (empty($data['fat_photo_url']) && $refFat->photo_url) {
                    $data['fat_photo_url'] = $refFat->photo_url;
                }
            }
        }

        if (isset($data['ville_id']) && $compte->isDeVille() && (int) $data['ville_id'] !== (int) $compte->ville_id) {
            return response()->json(['error' => 'Impossible d\'assigner à une autre ville'], 403);
        }

        $dossier->update($data);

        return response()->json($dossier->load('ville:id,nom,code', 'equipe:id,nom'));
    }

    /**
     * DELETE /api/v1/dossiers/{id} — suppression définitive d'un dossier.
     * Accessible par admin, super_admin, coordonnateur, superviseur.
     */
    public function destroy(string $id)
    {
        $compte = Tenant::compte();
        if (!in_array($compte->role, ['admin', 'super_admin', 'coordonnateur', 'superviseur'], true)) {
            return response()->json([
                'error' => 'Action refusée : seuls les administrateurs, coordinateurs et superviseurs peuvent supprimer un dossier.',
            ], 403);
        }

        $dossier = Intervention::withTrashed()->findOrFail($id);

        if ($compte->isDeVille() && (int) $dossier->ville_id !== (int) $compte->ville_id) {
            return response()->json(['error' => 'Dossier hors de votre ville'], 403);
        }

        $nomClient = $dossier->client_nom;
        $equipeId = $dossier->equipe_id;

        $dossier->pointsGps()->delete();
        $dossier->photos()->delete();
        $dossier->forceDelete();

        // Synchroniser immédiatement la suppression dans FibreTrack et consigner dans deleted_interventions
        try {
            DB::table('interventions')->where('id', $id)->delete();
            $teamId = $equipeId ? ('team_telecom_btp_' . str_pad($equipeId, 3, '0', STR_PAD_LEFT)) : 'team_telecom_btp_001';
            DB::table('deleted_interventions')->updateOrInsert(
                ['id' => $id],
                ['team_id' => $teamId, 'deleted_at' => now()]
            );
        } catch (\Throwable $e) {
            // Tolérance si table absente
        }

        AuditLog::ecrire('suppression_dossier', 'intervention', $id, [
            'client' => $nomClient,
            'supprime_par' => $compte->nom,
        ]);

        return response()->json(['ok' => true, 'message' => 'Dossier supprimé définitivement.']);
    }
}
