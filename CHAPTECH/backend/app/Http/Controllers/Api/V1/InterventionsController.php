<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Api\V1\Concerns\VerifieAccesEquipe;
use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Equipe;
use App\Models\Intervention;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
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
        $entId = Tenant::entrepriseId() ?: $compte?->entreprise_id;
        if (!$entId) {
            return response()->json(['data' => [], 'total' => 0]);
        }
        $query = Intervention::with(['equipe:id,nom', 'ville:id,nom,code'])
            ->where('entreprise_id', $entId)
            ->orderByDesc('updated_at')
            ->select('id', 'entreprise_id', 'ville_id', 'equipe_id', 'chef_nom', 'client_nom',
                     'client_tel', 'mobile', 'adresse', 'latitude_fat', 'longitude_fat', 'fat_ref', 'port', 'msan',
                     'statut', 'statut_distribution', 'etape_terrain', 'accepte_a', 'en_route_a', 'sur_place_a', 'cloture_a',
                     'type_intervention', 'motif_sav', 'statut_sav', 'dossier_origine_id',
                     'date', 'date_dossier', 'revision',
                     'cree_par', 'modifie_par', 'dispatche_par', 'dispatche_le',
                     'created_at', 'updated_at');

        if (in_array($compte->role, ['chef', 'technicien'], true)) {
            $equipeIds = array_values(array_unique(array_filter(array_merge(
                [$compte->equipe_id],
                $compte->role === 'chef'
                    ? Equipe::where('chef_compte_id', $compte->id)->whereNull('deleted_at')->pluck('id')->all()
                    : []
            ))));
            $query->whereIn('equipe_id', $equipeIds ?: [0]);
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
        if ($request->filled('updated_since')) {
            $query->where('updated_at', '>', $request->query('updated_since'));
        }
        if ($request->filled('q')) {
            $q = trim((string) $request->q);
            $query->where(function ($w) use ($q) {
                $w->where('client_nom', 'like', "%{$q}%")
                  ->orWhere('client_tel', 'like', "%{$q}%")
                  ->orWhere('mobile', 'like', "%{$q}%")
                  ->orWhere('adresse', 'like', "%{$q}%")
                  ->orWhere('chef_nom', 'like', "%{$q}%")
                  ->orWhere('fat_ref', 'like', "%{$q}%")
                  ->orWhere('id', 'like', "%{$q}%");
            });
        }

        $perPage = min(max((int) $request->input('per_page', $request->input('limit', 50)), 1), 250);
        return response()->json($query->paginate($perPage));
    }

    /**
     * GET /api/v1/interventions/{id} — fiche complète (légère :
     * photos = métadonnées, pas de base64 — §16.1).
     * Enrichie automatiquement avec les métriques et médias terrain (poteaux, photos, vidéos, client_repere).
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
        ])->find($id);

        // Fallback si l'intervention existe dans la table terrain v1 (FibreTrack) — strictement cloisonné par entreprise
        if (!$intervention) {
            $entId = Tenant::entrepriseId() ?: Tenant::compte()?->entreprise_id;
            $rawV1 = $entId ? DB::table('interventions')->where('id', $id)->where('entreprise_id', $entId)->first() : null;
            if ($rawV1) {
                $data = (array) $rawV1;
                $data['points_gps'] = !empty($rawV1->points_gps) ? (is_string($rawV1->points_gps) ? json_decode($rawV1->points_gps, true) : $rawV1->points_gps) : [];
                $data['pointsGps'] = $data['points_gps'];
                $data['photos'] = !empty($rawV1->whatsapp_photos) ? (is_string($rawV1->whatsapp_photos) ? json_decode($rawV1->whatsapp_photos, true) : $rawV1->whatsapp_photos) : [];
                $data['whatsapp_photos'] = $data['photos'];
                $data['videos_terrain'] = !empty($rawV1->videos_terrain) ? (is_string($rawV1->videos_terrain) ? json_decode($rawV1->videos_terrain, true) : $rawV1->videos_terrain) : [];
                $data['materiel_pose'] = !empty($rawV1->materiel_pose) ? (is_string($rawV1->materiel_pose) ? json_decode($rawV1->materiel_pose, true) : $rawV1->materiel_pose) : [];
                $data['client_nom'] = $rawV1->nom_client ?: $rawV1->nom_dossier ?: 'Client';
                $data['client_tel'] = $rawV1->telephone_ligne ?: $rawV1->mobile ?: '';
                $data['adresse'] = $rawV1->adresse_zone ?: '';
                $data['notes'] = $rawV1->remarque_libre ?: '';
                return response()->json($data);
            }
            abort(404, 'Dossier intervention non trouvé.');
        }

        $this->assertAccesIntervention($intervention);

        // Enrichissement systématique depuis la table interventions terrain
        try {
            $rawV1 = DB::table('interventions')->where('id', $id)->first();
            if ($rawV1) {
                // 1. Métriques et paramètres techniques
                if (empty($intervention->client_repere) && !empty($rawV1->client_repere)) {
                    $intervention->client_repere = $rawV1->client_repere;
                }
                if (!empty($rawV1->port)) {
                    $intervention->port = $rawV1->port;
                }
                if (!empty($rawV1->ports_disponibles)) {
                    $intervention->ports_disponibles = $rawV1->ports_disponibles;
                }
                if (!empty($rawV1->port_disponible)) {
                    $intervention->port_disponible = $rawV1->port_disponible;
                }
                if (!empty($rawV1->fat_ref)) {
                    $intervention->fat_ref = $rawV1->fat_ref;
                }
                if (!empty($rawV1->msan)) {
                    $intervention->msan = $rawV1->msan;
                }
                if (!empty($rawV1->type_cable)) {
                    $intervention->type_cable = $rawV1->type_cable;
                }
                if (!empty($rawV1->depart_m)) {
                    $intervention->depart_m = $rawV1->depart_m;
                }
                if (!empty($rawV1->arrivee_m)) {
                    $intervention->arrivee_m = $rawV1->arrivee_m;
                }
                if (!empty($rawV1->lineaire_m)) {
                    $intervention->lineaire_m = $rawV1->lineaire_m;
                }
                if (!empty($rawV1->puissance_fat_dbm)) {
                    $intervention->puissance_fat_dbm = $rawV1->puissance_fat_dbm;
                }
                if (!empty($rawV1->puissance_pto_dbm)) {
                    $intervention->puissance_pto_dbm = $rawV1->puissance_pto_dbm;
                }
                if (!empty($rawV1->ont_sn)) {
                    $intervention->ont_sn = $rawV1->ont_sn;
                }
                if (!empty($rawV1->mac)) {
                    $intervention->mac = $rawV1->mac;
                }
                if (!empty($rawV1->sn)) {
                    $intervention->sn = $rawV1->sn;
                }
                if (!empty($rawV1->nb_poteaux_traverses)) {
                    $intervention->nb_poteaux_traverses = $rawV1->nb_poteaux_traverses;
                }
                if (!empty($rawV1->nb_poteaux_implantes)) {
                    $intervention->nb_poteaux_implantes = $rawV1->nb_poteaux_implantes;
                }
                if (!empty($rawV1->nb_poteaux_armes)) {
                    $intervention->nb_poteaux_armes = $rawV1->nb_poteaux_armes;
                }
                if (!empty($rawV1->materiel_pose)) {
                    $intervention->materiel_pose = is_string($rawV1->materiel_pose) ? json_decode($rawV1->materiel_pose, true) : $rawV1->materiel_pose;
                }
                if (!empty($rawV1->signature_client)) {
                    $intervention->signature_client = $rawV1->signature_client;
                }
                if (!empty($rawV1->signature_technicien)) {
                    $intervention->signature_technicien = $rawV1->signature_technicien;
                }
                if (!empty($rawV1->duree_texte)) {
                    $intervention->duree_texte = $rawV1->duree_texte;
                }
                if (!empty($rawV1->duree_minutes)) {
                    $intervention->duree_minutes = $rawV1->duree_minutes;
                }
                if (!empty($rawV1->debit_descendant)) {
                    $intervention->debit_descendant = $rawV1->debit_descendant;
                }
                if (!empty($rawV1->debit_montant)) {
                    $intervention->debit_montant = $rawV1->debit_montant;
                }
                if (!empty($rawV1->debit_ping)) {
                    $intervention->debit_ping = $rawV1->debit_ping;
                }
                if (!empty($rawV1->remarque_libre)) {
                    $intervention->remarque_libre = $rawV1->remarque_libre;
                    if (empty($intervention->notes)) {
                        $intervention->notes = $rawV1->remarque_libre;
                    }
                }
                if (!empty($rawV1->videos_terrain)) {
                    $intervention->videos_terrain = is_string($rawV1->videos_terrain) ? json_decode($rawV1->videos_terrain, true) : $rawV1->videos_terrain;
                }

                // 2. Fusion et dédoublonnage de TOUTES les photos (CelPros + WhatsApp + Poteaux)
                $allPhotos = [];
                $seenUrls = [];

                // A. Photos CelPros de la table interventions (contient les slots réels : mesure_fat, fat, cable, pto, ont_sn, contrat...)
                if (!empty($rawV1->whatsapp_photos)) {
                    $waList = is_string($rawV1->whatsapp_photos) ? json_decode($rawV1->whatsapp_photos, true) : $rawV1->whatsapp_photos;
                    if (is_array($waList)) {
                        foreach ($waList as $w) {
                            $url = $w['url'] ?? $w['fichier'] ?? '';
                            if ($url && !isset($seenUrls[$url])) {
                                $seenUrls[$url] = true;
                                $allPhotos[] = $w;
                            }
                        }
                    }
                }

                // B. Photos de ct_photos qui ne sont pas déjà incluses
                if (!empty($intervention->photos)) {
                    foreach ($intervention->photos as $cp) {
                        $url = $cp['fichier'] ?? $cp['url'] ?? '';
                        if ($url && !isset($seenUrls[$url])) {
                            // Ignorer les photos qui sont de simples doublons de poteaux
                            $nom = strtolower($cp['nom'] ?? '');
                            $seenUrls[$url] = true;
                            $allPhotos[] = $cp;
                        }
                    }
                }

                $intervention->setRelation('photos', collect($allPhotos));
                $intervention->photos = $allPhotos;
                $intervention->whatsapp_photos = $allPhotos;

                // 3. Fusion et Dédoublonnage strict des Poteaux & Points GPS par numéro (P1, P2, P3...)
                $rawPts = !empty($rawV1->points_gps) ? (is_string($rawV1->points_gps) ? json_decode($rawV1->points_gps, true) : $rawV1->points_gps) : [];
                if (empty($rawPts) && !empty($intervention->pointsGps)) {
                    $rawPts = $intervention->pointsGps->toArray();
                }

                $cleanPts = [];
                $seenPoles = [];
                if (is_array($rawPts)) {
                    foreach ($rawPts as $pt) {
                        $type = strtolower($pt['type'] ?? '');
                        $num = $pt['numero'] ?? null;
                        if (str_contains($type, 'poteau') && $num !== null && $num !== '') {
                            if (isset($seenPoles[$num])) continue; // Évite les doublons P1, P1, P3, P3
                            $seenPoles[$num] = true;
                        }
                        $cleanPts[] = $pt;
                    }
                }

                $intervention->setRelation('pointsGps', collect($cleanPts));
                $intervention->points_gps = $cleanPts;

                // Persister la synchronisation dans ct_interventions si des champs ont été mis à jour
                try {
                    if ($intervention->isDirty()) {
                        $intervention->save();
                    }
                } catch (\Throwable $eSave) {}
            }
        } catch (\Throwable $e) {
            // Silencieux
        }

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

        try {
            $pdo = DB::connection()->getPdo();
            $teamId = $equipe
                ? (((int)$equipe->id === 1) ? 'team_telecom_btp_001' : ('ct_team_' . $equipe->id))
                : '__unassigned__';
            $now = date('Y-m-d H:i:s');
            $pdo->prepare("INSERT INTO interventions (id, team_id, date, statut, etape_terrain, nom_technicien, nom_equipe, nom_client, nom_dossier, telephone_ligne, mobile, adresse_zone, remarque_libre, tournee_du_jour, modifie_le) VALUES (?, ?, ?, 'en_attente', 'a_faire', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE team_id = VALUES(team_id), nom_equipe = VALUES(nom_equipe), modifie_le = VALUES(modifie_le)")
                ->execute([
                    $intervention->id,
                    $teamId,
                    $now,
                    $equipe?->chef?->nom ?? '',
                    $equipe?->nom ?? '',
                    $intervention->client_nom,
                    '[SAV] ' . $intervention->client_nom,
                    $intervention->client_tel ?? '',
                    $intervention->mobile ?? '',
                    $intervention->adresse ?? '',
                    'SAV : ' . $intervention->motif_sav . ($intervention->notes ? ' — ' . $intervention->notes : ''),
                    date('Y-m-d'),
                    $now,
                ]);
        } catch (\Throwable $e) {}

        return response()->json($intervention->load(['ville:id,nom,code', 'equipe:id,nom']), 201);
    }

    /**
     * GET /api/v1/interventions/export-celtiis — Export conforme au format CelPros (Celtiis).
     * Accessible aux admins, coordonnateurs, superviseurs et conformité.
     */
    public function exportCeltiis(Request $request)
    {
        $compte = Tenant::compte();
        $query = Intervention::with(['equipe:id,nom', 'ville:id,nom,code', 'pointsGps'])
            ->orderByDesc('updated_at');

        if (in_array($compte->role, ['chef', 'technicien'], true)) {
            $equipeIds = array_values(array_unique(array_filter(array_merge(
                [$compte->equipe_id],
                $compte->role === 'chef'
                    ? Equipe::where('chef_compte_id', $compte->id)->whereNull('deleted_at')->pluck('id')->all()
                    : []
            ))));
            $query->whereIn('equipe_id', $equipeIds ?: [0]);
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
        } else {
            // Par défaut pour les exports de clôture et points d'activité : dossiers terminés uniquement
            $query->whereIn('statut', ['termine', 'cloture', 'valide']);
        }
        if ($request->filled('date')) {
            $query->whereDate('date_dossier', $request->date);
        }
        if ($request->filled('updated_since')) {
            $query->where('updated_at', '>', $request->query('updated_since'));
        }
        if ($request->filled('mois')) {
            $mois = $request->mois;
            $query->where(function ($q) use ($mois) {
                $q->where('date_dossier', 'like', "{$mois}%")
                  ->orWhere(function ($sq) use ($mois) {
                      $sq->whereNull('date_dossier')->where('date', 'like', "{$mois}%");
                  });
            });
        }

        $interventions = $query->get();

        if ($request->query('format') === 'json') {
            return response()->json([
                'total' => $interventions->count(),
                'donnees' => $interventions->map(function ($i) {
                    $gps = $i->pointsGps?->first();
                    $nbImplantes = (int)($i->nb_poteaux_implantes ?? 0);
                    $nbArmes = (int)($i->nb_poteaux_armes ?? 0);
                    $nbTraverses = (int)($i->nb_poteaux_traverses ?? 0);
                    return [
                        'dossier_id' => $i->id,
                        'date' => $i->date ? $i->date->format('Y-m-d H:i') : null,
                        'ville' => $i->ville?->nom ?? '—',
                        'client_nom' => $i->client_nom ?? '—',
                        'numero_ligne' => $i->client_tel ?? $i->telephone_ligne ?? '—',
                        'client_tel' => $i->client_tel ?? '—',
                        'mobile' => $i->mobile ?? '—',
                        'telephone' => $i->mobile ?? $i->client_tel ?? '—',
                        'adresse' => $i->adresse ?? '—',
                        'fat_ref' => $i->fat_ref ?? '—',
                        'port' => $i->port ?? '—',
                        'puissance_fat_dbm' => $i->puissance_fat_dbm ?? '—',
                        'puissance_pto_dbm' => $i->puissance_pto_dbm ?? '—',
                        'sn_ont' => $i->ont_sn ?? $i->sn ?? '—',
                        'mac' => $i->mac ?? '—',
                        'lineaire_m' => $i->lineaire_m ?? 0,
                        'nb_poteaux_implantes' => $nbImplantes,
                        'nb_poteaux_armes' => $nbArmes,
                        'nb_poteaux_traverses' => $nbTraverses,
                        'poteau_implante' => $nbImplantes > 0 ? "Oui ({$nbImplantes})" : 'Non',
                        'poteau_arme' => $nbArmes > 0 ? "Oui ({$nbArmes})" : 'Non',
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
            'Numero Ligne Client',
            'Telephone Mobile Client',
            'Adresse Client',
            'Reference FAT',
            'Port FAT',
            'Puissance FAT (dBm)',
            'Puissance PTO (dBm)',
            'SN ONT',
            'MAC ONT',
            'Metrage Cable Drop (m)',
            'Poteau Implante (Oui/Non)',
            'Nb Poteaux Implantes',
            'Poteau Arme (Oui/Non)',
            'Nb Poteaux Armes',
            'Poteaux Traverses',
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
            $nbImplantes = (int)($i->nb_poteaux_implantes ?? 0);
            $nbArmes = (int)($i->nb_poteaux_armes ?? 0);
            $nbTraverses = (int)($i->nb_poteaux_traverses ?? 0);
            $poteauImp = $nbImplantes > 0 ? "Oui ($nbImplantes)" : 'Non';
            $poteauArm = $nbArmes > 0 ? "Oui ($nbArmes)" : 'Non';

            $lignes[] = implode(';', [
                '"' . str_replace('"', '""', $i->id) . '"',
                '"' . ($i->date ? $i->date->format('Y-m-d H:i') : '') . '"',
                '"' . str_replace('"', '""', $i->ville?->nom ?? '') . '"',
                '"' . str_replace('"', '""', $i->client_nom ?? '') . '"',
                '"' . str_replace('"', '""', $i->client_tel ?? $i->telephone_ligne ?? '') . '"',
                '"' . str_replace('"', '""', $i->mobile ?? $i->client_tel ?? '') . '"',
                '"' . str_replace('"', '""', $i->adresse ?? '') . '"',
                '"' . str_replace('"', '""', $i->fat_ref ?? '') . '"',
                '"' . str_replace('"', '""', (string)$i->port) . '"',
                '"' . str_replace('"', '""', (string)$i->puissance_fat_dbm) . '"',
                '"' . str_replace('"', '""', (string)$i->puissance_pto_dbm) . '"',
                '"' . str_replace('"', '""', $i->ont_sn ?? $i->sn ?? '') . '"',
                '"' . str_replace('"', '""', $i->mac ?? '') . '"',
                (string)($i->lineaire_m ?? 0),
                '"' . $poteauImp . '"',
                (string)$nbImplantes,
                '"' . $poteauArm . '"',
                (string)$nbArmes,
                (string)$nbTraverses,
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

        try {
            $pdo = DB::connection()->getPdo();
            $pdo->prepare("UPDATE interventions SET statut = 'a_corriger', motif_non_traite = ?, modifie_le = NOW() WHERE id = ?")
                ->execute([trim($data['motif']), $intervention->id]);
        } catch (\Throwable $e) {}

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

    /**
     * POST /api/v1/interventions/{id}/geofence-derogation
     * Autorise exceptionnellement un technicien à démarrer/clôturer hors rayon GPS (ex. GPS client erroné).
     */
    public function geofenceDerogation(Request $request, string $id)
    {
        $compte = Tenant::compte();
        $intervention = Intervention::findOrFail($id);
        $data = $request->validate([
            'motif' => 'nullable|string|max:255',
        ]);

        $intervention->forceFill([
            'geofence_derogation' => true,
            'geofence_derogation_par' => $compte->id,
            'geofence_derogation_le' => now(),
            'geofence_derogation_motif' => trim((string) ($data['motif'] ?? 'Dérogation superviseur')),
        ])->save();

        AuditLog::ecrire('geofence_derogation', 'intervention', $intervention->id, [
            'superviseur' => $compte->nom,
            'client' => $intervention->client_nom,
            'motif' => $intervention->geofence_derogation_motif,
        ]);

        return response()->json([
            'ok' => true,
            'message' => 'Dérogation GPS accordée pour ce dossier.',
            'intervention' => $intervention->fresh(),
        ]);
    }
}
