<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Api\V1\Concerns\VerifieAccesEquipe;
use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Equipe;
use App\Models\Intervention;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class InterventionsController extends Controller
{
    use VerifieAccesEquipe;

    /**
     * GET /api/v1/interventions — liste filtrée par rôle (§3).
     * technicien/chef : leur équipe seulement. admin/gestionnaire : tout.
     */
    public function index(Request $request)
    {
        $compte = Tenant::compte();
        $query = Intervention::with(['equipe:id,nom', 'ville:id,nom,code'])
            ->orderByDesc('updated_at')
            ->select('id', 'entreprise_id', 'ville_id', 'equipe_id', 'chef_nom', 'client_nom',
                     'client_tel', 'mobile', 'adresse', 'latitude', 'longitude', 'latitude_fat', 'longitude_fat', 'fat_ref', 'msan',
                     'statut', 'statut_distribution', 'etape_terrain', 'accepte_a', 'en_route_a', 'sur_place_a', 'cloture_a',
                     'type_intervention', 'motif_sav', 'statut_sav', 'dossier_origine_id',
                     'date', 'date_dossier', 'revision',
                     'cree_par', 'modifie_par', 'dispatche_par', 'dispatche_le',
                     'created_at', 'updated_at');

        if (in_array($compte->role, ['chef', 'technicien'], true)) {
            $query->where('equipe_id', $compte->equipe_id);
        } elseif ($compte->isDeVille()) {
            $query->where('ville_id', $compte->ville_id);
        }

        if ($request->filled('ville_id')) {
            $query->where('ville_id', $request->ville_id);
        }
        if ($request->filled('statut')) {
            $query->where('statut', $request->statut);
        }
        if ($request->filled('statut_distribution')) {
            $query->where('statut_distribution', $request->statut_distribution);
        }
        if ($request->filled('type_intervention')) {
            $query->where('type_intervention', $request->type_intervention);
        }
        if ($request->filled('date')) {
            $query->whereDate('date_dossier', $request->date);
        }

        return response()->json($query->paginate(50));
    }

    /**
     * GET /api/v1/interventions/{id} — fiche complète (légère :
     * photos = métadonnées, pas de base64 — §16.1).
     */
    public function show(string $id)
    {
        $intervention = Intervention::with([
            'equipe:id,nom',
            'ville:id,nom,code',
            'pointsGps',
            'photos' => function ($q) {
                $q->select('id', 'intervention_id', 'type', 'fichier', 'nom',
                         'lat', 'lng', 'horodatage', 'ajoute_par');
            }
        ])->findOrFail($id);

        $this->assertAccesIntervention($intervention);

        return response()->json($intervention);
    }

    /**
     * POST /api/v1/interventions — création depuis le terrain.
     * L'id UUID vient de l'app (§7) : un renvoi réseau ne crée pas de doublon.
     */
    public function store(Request $request)
    {
        $compte = Tenant::compte();
        $request->validate([
            'id' => 'required|uuid',
            // L'équipe doit exister DANS ce tenant — sans quoi un admin
            // pourrait rattacher la fiche à une équipe étrangère (FK 500).
            'equipe_id' => [
                'required', 'integer',
                Rule::exists('equipes', 'id')
                    ->where('entreprise_id', Tenant::entrepriseId()),
            ],
        ]);

        // Un technicien ne crée que pour SA propre équipe (§17.4.1)
        if (in_array($compte->role, ['chef', 'technicien'], true)
            && (int) $request->equipe_id !== $compte->equipe_id) {
            return response()->json(['error' => 'Équipe non autorisée'], 403);
        }

        // UUID déjà connu → on renvoie l'existant (idempotence création).
        // withoutGlobalScopes : un UUID d'un autre tenant donnerait sinon
        // un « not found » suivi d'une violation de PK → 500. On répond 409.
        $existante = Intervention::withoutGlobalScopes()->find($request->id);
        if ($existante) {
            if ($existante->entreprise_id !== Tenant::entrepriseId()) {
                return response()->json(['error' => 'UUID déjà pris'], 409);
            }
            return response()->json($existante, 200);
        }

        $chef = $compte->role === 'chef' ? $compte : $compte->equipe?->chef;

        $intervention = Intervention::create([
            'id' => $request->id,
            'entreprise_id' => Tenant::entrepriseId(),
            'equipe_id' => $request->equipe_id,
            'cree_par' => $compte->id,
            'chef_nom' => $chef?->nom,
            'statut' => 'en_cours',
            'date' => now(),
        ]);

        return response()->json($intervention, 201);
    }

    /**
     * POST /api/v1/interventions/sav — Création et dispatching direct d'un ticket SAV / Dépannage.
     * Accessible par coordonnateur, superviseur, admin, super_admin.
     */
    public function creerSav(Request $request)
    {
        $compte = Tenant::compte();

        $data = $request->validate([
            'client_nom' => 'required|string|max:255',
            'client_tel' => 'nullable|string|max:50',
            'mobile' => 'nullable|string|max:50',
            'adresse' => 'nullable|string|max:255',
            'ville_id' => [
                'required', 'integer',
                Rule::exists('villes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'equipe_id' => [
                'nullable', 'integer',
                Rule::exists('equipes', 'id')->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'motif_sav' => 'required|string',
            'notes' => 'nullable|string',
            'dossier_origine_id' => 'nullable|string',
            'date_dossier' => 'nullable|date',
        ]);

        if ($compte->isDeVille() && (int) $data['ville_id'] !== (int) $compte->ville_id) {
            return response()->json([
                'error' => 'Action non autorisée sur une ville hors de votre juridiction.',
            ], 403);
        }

        $equipe = null;
        $chefNom = null;
        if (!empty($data['equipe_id'])) {
            $equipe = Equipe::with('chef')->find($data['equipe_id']);
            $chefNom = $equipe?->chef?->nom ?? $equipe?->nom;
        }

        $dateDossier = !empty($data['date_dossier']) ? $data['date_dossier'] : now()->toDateString();
        $isDispatche = !empty($data['equipe_id']);

        $intervention = Intervention::create([
            'id' => (string) Str::uuid(),
            'entreprise_id' => Tenant::entrepriseId(),
            'ville_id' => $data['ville_id'],
            'equipe_id' => $data['equipe_id'] ?? null,
            'cree_par' => $compte->id,
            'chef_nom' => $chefNom,
            'client_nom' => trim($data['client_nom']),
            'client_tel' => !empty($data['client_tel']) ? trim($data['client_tel']) : null,
            'mobile' => !empty($data['mobile']) ? trim($data['mobile']) : null,
            'adresse' => !empty($data['adresse']) ? trim($data['adresse']) : null,
            'type_intervention' => 'sav',
            'motif_sav' => trim($data['motif_sav']),
            'statut_sav' => 'ouvert',
            'dossier_origine_id' => !empty($data['dossier_origine_id']) ? $data['dossier_origine_id'] : null,
            'notes' => !empty($data['notes']) ? trim($data['notes']) : null,
            'statut' => 'en_cours',
            'statut_distribution' => $isDispatche ? 'dispatche' : 'a_dispatcher',
            'dispatche_par' => $isDispatche ? $compte->id : null,
            'dispatche_le' => $isDispatche ? now() : null,
            'date' => $dateDossier . ' ' . now()->toTimeString(),
            'date_dossier' => $dateDossier,
        ]);

        AuditLog::ecrire('creation_sav', 'interventions', $intervention->id, [
            'client' => $intervention->client_nom,
            'motif_sav' => $intervention->motif_sav,
            'equipe' => $equipe?->nom,
            'auteur' => $compte->nom,
        ]);

        return response()->json($intervention->load(['ville:id,nom,code', 'equipe:id,nom']), 201);
    }

    /**
     * GET /api/v1/interventions/export-celtiis — Export conforme au format CelPros (Celtiis).
     * Accessible aux admins, coordonnateurs, superviseurs et conformité (§8 PLAN.md).
     */
    public function exportCeltiis(Request $request)
    {
        $compte = Tenant::compte();
        $query = Intervention::with(['equipe:id,nom', 'ville:id,nom,code', 'pointsGps'])
            ->orderByDesc('updated_at');

        if (in_array($compte->role, ['chef', 'technicien'], true)) {
            $query->where('equipe_id', $compte->equipe_id);
        } elseif ($compte->isDeVille()) {
            $query->where('ville_id', $compte->ville_id);
        }

        if ($request->filled('ville_id')) {
            $query->where('ville_id', $request->ville_id);
        }
        if ($request->filled('equipe_id')) {
            $query->where('equipe_id', $request->equipe_id);
        }
        if ($request->filled('statut')) {
            $query->where('statut', $request->statut);
        }
        if ($request->filled('date')) {
            $query->whereDate('date_dossier', $request->date);
        }

        $interventions = $query->get();

        if ($request->query('format') === 'json') {
            return response()->json([
                'total' => $interventions->count(),
                'donnees' => $interventions->map(function ($i) {
                    $gps = $i->pointsGps?->first();
                    return [
                        'dossier_id' => $i->id,
                        'date' => $i->date ? $i->date->format('Y-m-d H:i') : null,
                        'ville' => $i->ville?->nom ?? '—',
                        'client_nom' => $i->client_nom ?? '—',
                        'client_tel' => $i->client_tel ?? $i->mobile ?? '—',
                        'adresse' => $i->adresse ?? '—',
                        'fat_ref' => $i->fat_ref ?? '—',
                        'port' => $i->port ?? '—',
                        'puissance_fat_dbm' => $i->puissance_fat_dbm ?? '—',
                        'puissance_pto_dbm' => $i->puissance_pto_dbm ?? '—',
                        'sn_ont' => $i->ont_sn ?? $i->sn ?? '—',
                        'mac' => $i->mac ?? '—',
                        'lineaire_m' => $i->lineaire_m ?? 0,
                        'latitude' => $gps?->lat,
                        'longitude' => $gps?->lng,
                        'equipe' => $i->equipe?->nom ?? '—',
                        'chef_nom' => $i->chef_nom ?? '—',
                        'statut' => $i->statut,
                    ];
                }),
            ]);
        }

        // Export CSV conforme avec BOM UTF-8
        $colonnes = [
            'ID Dossier',
            'Date Intervention',
            'Ville',
            'Nom Client',
            'Telephone Client',
            'Adresse Client',
            'Reference FAT',
            'Port FAT',
            'Puissance FAT (dBm)',
            'Puissance PTO (dBm)',
            'SN ONT',
            'MAC ONT',
            'Metrage Cable Drop (m)',
            'Poteaux Traverses',
            'Poteaux Implantes',
            'Poteaux Armes',
            'Latitude GPS',
            'Longitude GPS',
            'Equipe',
            'Chef Equipe',
            'Statut',
        ];

        $lignes = [];
        $lignes[] = "\xEF\xBB\xBF" . implode(';', $colonnes);

        foreach ($interventions as $i) {
            $gps = $i->pointsGps?->first();
            $lignes[] = implode(';', [
                '"' . str_replace('"', '""', $i->id) . '"',
                '"' . ($i->date ? $i->date->format('Y-m-d H:i') : '') . '"',
                '"' . str_replace('"', '""', $i->ville?->nom ?? '') . '"',
                '"' . str_replace('"', '""', $i->client_nom ?? '') . '"',
                '"' . str_replace('"', '""', $i->client_tel ?? $i->mobile ?? '') . '"',
                '"' . str_replace('"', '""', $i->adresse ?? '') . '"',
                '"' . str_replace('"', '""', $i->fat_ref ?? '') . '"',
                '"' . str_replace('"', '""', (string)$i->port) . '"',
                '"' . str_replace('"', '""', (string)$i->puissance_fat_dbm) . '"',
                '"' . str_replace('"', '""', (string)$i->puissance_pto_dbm) . '"',
                '"' . str_replace('"', '""', $i->ont_sn ?? $i->sn ?? '') . '"',
                '"' . str_replace('"', '""', $i->mac ?? '') . '"',
                (string)($i->lineaire_m ?? 0),
                (string)($i->nb_poteaux_traverses ?? 0),
                (string)($i->nb_poteaux_implantes ?? 0),
                (string)($i->nb_poteaux_armes ?? 0),
                $gps ? (string)$gps->lat : '',
                $gps ? (string)$gps->lng : '',
                '"' . str_replace('"', '""', $i->equipe?->nom ?? '') . '"',
                '"' . str_replace('"', '""', $i->chef_nom ?? '') . '"',
                '"' . str_replace('"', '""', $i->statut) . '"',
            ]);
        }

        $nomFichier = 'export_celtiis_celpros_' . date('Y-m-d_His') . '.csv';
        return response(implode("\r\n", $lignes), 200, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => "attachment; filename=\"{$nomFichier}\"",
        ]);
    }

    /**
     * DELETE /api/v1/interventions/{id} — suppression définitive d'un dossier.
     * STRICTEMENT INTERDIT AUX TECHNICIENS (§7). Seuls les administrateurs et superviseurs le peuvent.
     */
    public function destroy(Request $request, string $id)
    {
        $compte = Tenant::compte();

        if (!in_array($compte->role, ['admin', 'super_admin', 'coordonnateur', 'superviseur'], true)) {
            return response()->json([
                'error' => 'Action refusée : seuls les administrateurs, coordinateurs et superviseurs peuvent supprimer un dossier.',
            ], 403);
        }

        $intervention = Intervention::findOrFail($id);
        $this->assertAccesIntervention($intervention);

        // Nettoyage en cascade des points GPS et photos associées
        $intervention->pointsGps()->delete();
        $intervention->photos()->delete();
        $intervention->delete();

        return response()->json([
            'ok' => true,
            'message' => 'Dossier supprimé définitivement du serveur.',
        ]);
    }

    /**
     * POST /api/v1/interventions/{id}/demander-correction
     * Renvoie le dossier chez le technicien dans FibreTrack pour correction (§10 PLAN.md).
     */
    public function demanderCorrection(Request $request, string $id)
    {
        $compte = Tenant::compte();
        $intervention = Intervention::findOrFail($id);

        $data = $request->validate([
            'motif' => 'required|string|max:500',
        ]);

        $intervention->update([
            'statut' => 'a_corriger',
            'statut_distribution' => 'dispatche',
            'motif_non_traite' => trim($data['motif']),
            'notes' => ($intervention->notes ? $intervention->notes . "\n" : '') . "[Correction demandée par {$compte->nom}] : " . trim($data['motif']),
        ]);

        AuditLog::ecrire('demande_correction', 'intervention', $intervention->id, [
            'motif' => $data['motif'],
            'superviseur' => $compte->nom,
            'client' => $intervention->client_nom,
        ]);

        return response()->json([
            'ok' => true,
            'message' => 'Demande de correction transmise au technicien avec succès.',
            'intervention' => $intervention->fresh(),
        ]);
    }
}
