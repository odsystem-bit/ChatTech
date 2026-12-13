<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Article;
use App\Models\AuthToken;
use App\Models\Compte;
use App\Models\Intervention;
use App\Models\MouvementStock;
use App\Models\Photo;
use App\Models\PointGps;
use App\Models\Stock;
use App\Services\Stock\StockService;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class LegacyFibreTrackController extends Controller
{
    /**
     * Point d'entrée unique pour la compatibilité avec l'app mobile FibreTrack (/api/index.php).
     * Partage la même base de données que la console ChapTech (§9 PLAN.md, §17.3 ARCHITECTURE.md).
     */
    public function handle(Request $request)
    {
        $action = $request->query('action') ?? $request->input('action') ?? '';

        switch ($action) {
            case 'account_validate':
                return $this->accountValidate($request);

            case 'auth_login':
                return $this->authLogin($request);

            case 'accounts_list':
                return $this->accountsList($request);

            case 'team_info':
                return response()->json([
                    'id' => 'team_telecom_btp_001',
                    'nom_equipe' => 'TELECOM BTP Services',
                    'chef_nom' => 'Rodolpho',
                ]);

            case 'interventions_list':
            case 'interventions_list_light':
                return $this->interventionsList($request);

            case 'intervention_get':
            case 'intervention_get_light':
                return $this->interventionGet($request);

            case 'intervention_updated_at':
                return $this->interventionUpdatedAt($request);

            case 'intervention_save':
                return $this->interventionSave($request);

            case 'intervention_etape':
                return $this->interventionEtape($request);

            case 'intervention_delete':
                return $this->interventionDelete($request);

            case 'deleted_interventions_list':
                return $this->deletedInterventionsList($request);

            case 'stock_list':
                return $this->stockList($request);

            case 'stock_save':
                return $this->stockSave($request);

            case 'stock_move':
                return $this->stockMove($request);

            case 'stock_movements':
                return $this->stockMovements($request);

            case 'stock_deduct':
                return $this->stockDeduct($request);

            case 'media_upload':
                return $this->mediaUpload($request);

            case 'app_version':
                return response()->json([
                    'version' => '3.2.0',
                    'min_version' => '3.0.0',
                    'force_update' => false,
                ]);

            case 'save_fcm_token':
                return $this->saveFcmToken($request);

            default:
                return response()->json(['error' => "Action non reconnue : {$action}"], 400);
        }
    }

    private function accountValidate(Request $request)
    {
        $code = trim((string)($request->input('code') ?? $request->query('code') ?? ''));
        if ($code === '') {
            return response()->json(['error' => 'Code requis'], 400);
        }

        // Correspondance code PIN -> compte
        $codeMap = [
            '9999' => 'admin',
            '4040' => 'rodolfo',
            '1010' => 'stanislas',
            '6060' => 'steve',
            '8080' => 'harold',
            '5050' => 'roldy',
        ];

        $identifiant = $codeMap[$code] ?? null;
        $compte = null;
        if ($identifiant) {
            $compte = Compte::withoutGlobalScopes()->where('identifiant', $identifiant)->first();
        } else {
            $compte = Compte::withoutGlobalScopes()->where('identifiant', $code)->first();
        }

        if (!$compte || !$compte->actif) {
            return response()->json([
                'error' => 'Code technicien invalide ou compte désactivé. Demandez un compte à votre administrateur.',
            ], 401);
        }

        $plainToken = Str::random(64);
        AuthToken::create([
            'compte_id' => $compte->id,
            'token_hash' => hash('sha256', $plainToken),
            'appareil' => $request->header('User-Agent'),
            'expires_at' => now()->addDays(90),
        ]);

        $isAdmin = in_array($compte->role, ['chef', 'admin', 'super_admin'], true);

        return response()->json([
            'id' => (string)$compte->id,
            'nom' => $compte->nom,
            'code' => $code,
            'role' => $compte->role === 'chef' ? 'chef_equipe' : $compte->role,
            'isAdmin' => $isAdmin,
            'team_id' => 'team_telecom_btp_001',
            'nom_equipe' => 'TELECOM BTP Services',
            'token' => $plainToken,
        ]);
    }

    private function saveFcmToken(Request $request)
    {
        [$compte, $equipe] = $this->resolveCompteAndEquipe($request);
        if (!$compte) {
            $userCode = $request->input('user_code') ?? $request->query('user_code');
            if ($userCode) {
                $codeMap = ['9999' => 'admin', '4040' => 'rodolfo', '1010' => 'stanislas', '6060' => 'steve', '8080' => 'harold', '5050' => 'roldy'];
                $ident = $codeMap[$userCode] ?? null;
                if ($ident) {
                    $compte = Compte::withoutGlobalScopes()->where('identifiant', $ident)->first();
                }
            }
        }

        if (!$compte) {
            return response()->json(['error' => 'Non authentifié'], 401);
        }

        $fcmToken = $request->input('fcm_token');
        if (!$fcmToken) {
            return response()->json(['error' => 'fcm_token requis'], 422);
        }

        $compte->update([
            'fcm_token' => $fcmToken,
            'fcm_platform' => $request->input('fcm_platform', 'android'),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Token FCM enregistré avec succès pour les alertes push',
            'compte_id' => $compte->id,
            'identifiant' => $compte->identifiant,
        ]);
    }

    private function authLogin(Request $request)
    {
        $idOrCode = trim((string)($request->input('identifiant') ?? $request->input('code') ?? ''));
        $pass = trim((string)($request->input('password') ?? ''));

        if ($idOrCode === '') {
            return response()->json(['error' => 'Identifiant requis'], 400);
        }

        $compte = Compte::withoutGlobalScopes()
            ->where(function ($q) use ($idOrCode) {
                $q->where('identifiant', $idOrCode)
                  ->orWhere('id', $idOrCode);
            })
            ->first();

        // Si non trouvé et ressemble à un code PIN
        if (!$compte && preg_match('/^\d{4}$/', $idOrCode)) {
            return $this->accountValidate($request);
        }

        if (!$compte) {
            return response()->json(['error' => 'Compte introuvable'], 401);
        }

        $plainToken = Str::random(64);
        AuthToken::create([
            'compte_id' => $compte->id,
            'token_hash' => hash('sha256', $plainToken),
            'appareil' => $request->header('User-Agent'),
            'expires_at' => now()->addDays(90),
        ]);

        $isAdmin = in_array($compte->role, ['chef', 'admin', 'super_admin'], true);

        return response()->json([
            'id' => (string)$compte->id,
            'nom' => $compte->nom,
            'code' => $idOrCode,
            'role' => $compte->role === 'chef' ? 'chef_equipe' : $compte->role,
            'isAdmin' => $isAdmin,
            'team_id' => 'team_telecom_btp_001',
            'nom_equipe' => 'TELECOM BTP Services',
            'token' => $plainToken,
        ]);
    }

    private function accountsList(Request $request)
    {
        $comptes = Compte::withoutGlobalScopes()
            ->where('entreprise_id', 1)
            ->get();

        $codeMap = [
            'admin' => '9999',
            'rodolfo' => '4040',
            'stanislas' => '1010',
            'steve' => '6060',
            'harold' => '8080',
            'roldy' => '5050',
        ];

        $res = $comptes->map(function ($c) use ($codeMap) {
            return [
                'id' => (string)$c->id,
                'team_id' => 'team_telecom_btp_001',
                'nom' => $c->nom,
                'identifiant' => $c->identifiant,
                'telephone' => null,
                'code' => $codeMap[$c->identifiant] ?? '0000',
                'role' => $c->role === 'chef' ? 'chef_equipe' : $c->role,
                'actif' => $c->actif ? 1 : 0,
                'created_at' => $c->created_at ? $c->created_at->format('Y-m-d H:i:s') : null,
            ];
        });

        return response()->json($res);
    }

    private function interventionUpdatedAt(Request $request)
    {
        $id = $request->input('id');
        if (!$id) {
            return response()->json(['success' => false, 'error' => 'id required'], 400);
        }

        $i = Intervention::withoutGlobalScopes()
            ->where('entreprise_id', 1)
            ->where('id', $id)
            ->first();

        if (!$i) {
            return response()->json(['updated_at' => '', 'signature' => '']);
        }

        $updatedAt = $i->updated_at ? $i->updated_at->toISOString() : '';
        return response()->json([
            'updated_at' => $updatedAt,
            'signature' => $updatedAt,
        ]);
    }

    private function interventionsList(Request $request)
    {
        $query = Intervention::withoutGlobalScopes()
            ->where('entreprise_id', 1)
            ->whereNull('deleted_at')
            ->with(['pointsGps'])
            ->orderByDesc('date');

        $interventions = $query->get();

        $rows = $interventions->map(function ($i) {
            return $this->formatInterventionForMobile($i);
        });

        if ($request->filled('since_updated')) {
            return response()->json([
                'delta' => true,
                'server_time' => now()->toIso8601String(),
                'rows' => $rows,
            ]);
        }

        return response()->json($rows);
    }

    private function interventionGet(Request $request)
    {
        $id = $request->query('id') ?? $request->input('id');
        if (!$id) {
            return response()->json(['error' => 'Identifiant requis'], 400);
        }

        $i = Intervention::withoutGlobalScopes()
            ->where('entreprise_id', 1)
            ->with(['pointsGps', 'photos'])
            ->find($id);

        if (!$i) {
            return response()->json(['error' => 'Intervention introuvable'], 404);
        }

        return response()->json($this->formatInterventionForMobile($i));
    }

    private function interventionSave(Request $request)
    {
        $d = $request->json()->all();
        $id = $d['id'] ?? (string)Str::uuid();

        $client = trim((string)($d['nom_client'] ?? $d['nom_dossier'] ?? 'Client Sans Nom'));
        $tech = trim((string)($d['nom_technicien'] ?? 'Rodolpho'));
        $rawStatut = strtolower(trim((string)($d['statut'] ?? 'en_cours')));
        $isVerrouille = !empty($d['tournee_verrouille']) || in_array($rawStatut, ['en_attente', 'planifie', 'planifiee', 'a_faire'], true);

        $statut = 'en_cours';
        $statutDistribution = 'en_cours';
        if (in_array($rawStatut, ['termine', 'terminee'], true)) {
            $statut = 'termine';
            $statutDistribution = 'termine';
        } elseif (in_array($rawStatut, ['non_traite', 'non_traitee', 'annule'], true) || !empty($d['motif_non_traite'])) {
            $statut = 'non_traite';
            $statutDistribution = 'non_traite';
        } elseif ($isVerrouille) {
            $statut = 'en_cours';
            $statutDistribution = 'dispatche';
        }

        $date = !empty($d['date']) ? date('Y-m-d H:i:s', strtotime($d['date'])) : now();
        $dateDossier = !empty($d['tournee_du_jour'])
            ? substr((string)$d['tournee_du_jour'], 0, 10)
            : (!empty($d['date']) ? date('Y-m-d', strtotime($d['date'])) : date('Y-m-d'));

        $existingIntv = Intervention::withoutGlobalScopes()->find($id);

        $adr = strtolower($d['adresse_zone'] ?? $d['adresse'] ?? '');
        $villeId = $existingIntv?->ville_id ?? 4;
        if (str_contains($adr, 'calavi')) $villeId = 6;
        elseif (str_contains($adr, 'porto')) $villeId = 5;
        elseif (str_contains($adr, 'seme') || str_contains($adr, 'ekpe')) $villeId = 3;
        elseif (str_contains($adr, 'cotonou')) $villeId = 4;

        $equipeId = $existingIntv?->equipe_id ?? 1;

        $finalClotureA = !empty($existingIntv?->cloture_a)
            ? $existingIntv->cloture_a
            : (!empty($d['cloture_a']) ? date('Y-m-d H:i:s', strtotime($d['cloture_a'])) : ($statut === 'termine' ? now() : null));

        $intv = Intervention::withoutGlobalScopes()->updateOrCreate(
            ['id' => $id],
            [
                'entreprise_id' => $existingIntv?->entreprise_id ?? 1,
                'ville_id' => $villeId,
                'equipe_id' => $equipeId,
                'chef_nom' => $tech,
                'client_nom' => $client,
                'client_tel' => $d['telephone_ligne'] ?? ($d['client_tel'] ?? null),
                'mobile' => $d['mobile'] ?? null,
                'adresse' => $d['adresse_zone'] ?? ($d['adresse'] ?? 'Bénin'),
                'statut' => $statut,
                'statut_distribution' => $statutDistribution,
                'motif_non_traite' => $d['motif_non_traite'] ?? null,
                'date' => $date,
                'date_dossier' => $dateDossier,
                'notes' => $d['remarque_libre'] ?? ($d['notes'] ?? null),
                'msan' => $d['msan'] ?? null,
                'fat_ref' => $d['fat_ref'] ?? null,
                'port' => isset($d['port']) ? (int)$d['port'] : null,
                'ports_disponibles' => $d['ports_disponibles'] ?? null,
                'port_disponible' => isset($d['port_disponible']) ? (int)$d['port_disponible'] : null,
                'type_cable' => $d['type_cable'] ?? null,
                'lineaire_m' => isset($d['lineaire_m']) ? (int)$d['lineaire_m'] : null,
                'puissance_fat_dbm' => isset($d['puissance_fat_dbm']) ? (float)$d['puissance_fat_dbm'] : null,
                'puissance_pto_dbm' => isset($d['puissance_pto_dbm']) ? (float)$d['puissance_pto_dbm'] : null,
                'mac' => $d['mac'] ?? null,
                'sn' => $d['sn'] ?? null,
                'ont_sn' => $d['ont_sn'] ?? ($d['sn'] ?? null),
                'pto_qte' => isset($d['pto_qte']) ? (int)$d['pto_qte'] : 1,
                'nb_poteaux_traverses' => isset($d['nb_poteaux_traverses']) ? (int)$d['nb_poteaux_traverses'] : 0,
                'nb_poteaux_implantes' => isset($d['nb_poteaux_implantes']) ? (int)$d['nb_poteaux_implantes'] : 0,
                'nb_poteaux_armes' => isset($d['nb_poteaux_armes']) ? (int)$d['nb_poteaux_armes'] : 0,
                'offre_souscrite' => $d['offre_souscrite'] ?? 'FTTH',
                'type_intervention' => $d['type_intervention'] ?? 'raccordement',
                'motif_sav' => $d['motif_sav'] ?? null,
                'statut_sav' => $d['statut_sav'] ?? 'ouvert',
                'dossier_origine_id' => $d['dossier_origine_id'] ?? null,
                'materiel_pose' => is_array($d['materiel_pose'] ?? null) ? $d['materiel_pose'] : [],
                'etape_terrain' => $d['etape_terrain'] ?? ($statut === 'termine' ? 'cloture' : 'accepte'),
                'accepte_a' => !empty($d['accepte_a']) ? date('Y-m-d H:i:s', strtotime($d['accepte_a'])) : null,
                'en_route_a' => !empty($d['en_route_a']) ? date('Y-m-d H:i:s', strtotime($d['en_route_a'])) : null,
                'sur_place_a' => !empty($d['sur_place_a']) ? date('Y-m-d H:i:s', strtotime($d['sur_place_a'])) : null,
                'cloture_a' => $finalClotureA,
            ]
        );

        // Sauvegarde des points GPS
        if (!empty($d['points_gps']) && is_array($d['points_gps'])) {
            PointGps::withoutGlobalScopes()->where('intervention_id', $id)->delete();
            foreach ($d['points_gps'] as $pt) {
                if (isset($pt['lat']) && isset($pt['lng'])) {
                    PointGps::withoutGlobalScopes()->create([
                        'id' => (string)Str::uuid(),
                        'intervention_id' => $id,
                        'entreprise_id' => 1,
                        'ajoute_par' => 3, // Rodolpho
                        'type' => $pt['type'] ?? 'client',
                        'lat' => (float)$pt['lat'],
                        'lng' => (float)$pt['lng'],
                        'precision_m' => (float)($pt['precision_m'] ?? 10.0),
                        'horodatage' => now(),
                    ]);
                }
            }
        }

        // Sauvegarde des photos
        $photosArray = $d['whatsapp_photos'] ?? ($d['photos'] ?? []);
        if (!empty($photosArray) && is_array($photosArray)) {
            foreach ($photosArray as $p) {
                if (empty($p['url']) && empty($p['fichier'])) continue;
                $url = $p['url'] ?? $p['fichier'];
                $pNom = $p['nom'] ?? basename($url);
                Photo::withoutGlobalScopes()->updateOrCreate(
                    ['intervention_id' => $id, 'nom' => $pNom],
                    [
                        'id' => $p['id'] ?? (string)Str::uuid(),
                        'entreprise_id' => 1,
                        'ajoute_par' => 3,
                        'type' => $p['type'] ?? 'terrain',
                        'fichier' => $url,
                        'lat' => isset($p['lat']) ? (float)$p['lat'] : null,
                        'lng' => isset($p['lng']) ? (float)$p['lng'] : null,
                        'horodatage' => now(),
                    ]
                );
            }
        }

        return response()->json([
            'ok' => true,
            'id' => $intv->id,
            'modifie_le' => now()->format('Y-m-d H:i:s'),
            'updated_at' => now()->format('Y-m-d H:i:s'),
        ]);
    }

    private function interventionEtape(Request $request)
    {
        $id = $request->input('id') ?? $request->query('id');
        $etape = trim((string)($request->input('etape') ?? $request->query('etape') ?? ''));

        if (!$id || !$etape) {
            return response()->json(['error' => 'id et etape requis'], 400);
        }

        $intv = Intervention::withoutGlobalScopes()->where('id', $id)->first();
        if (!$intv) {
            return response()->json(['error' => 'Intervention introuvable'], 404);
        }

        $now = now();
        $updates = ['etape_terrain' => $etape];

        if ($etape === 'accepte') {
            $updates['accepte_a'] = $now;
        } elseif ($etape === 'en_route') {
            $updates['en_route_a'] = $now;
        } elseif ($etape === 'sur_place') {
            $updates['sur_place_a'] = $now;
        } elseif ($etape === 'cloture') {
            $updates['cloture_a'] = $now;
            $updates['statut'] = 'termine';
            $updates['statut_distribution'] = 'termine';
        }

        // Traçabilité GPS Suivi Terrain de l'étape
        $lat = $request->input('lat') ?? $request->query('lat');
        $lng = $request->input('lng') ?? $request->query('lng');
        $precision = $request->input('precision') ?? $request->input('accuracy');

        if ($lat !== null && $lng !== null && is_numeric($lat) && is_numeric($lng)) {
            try {
                \App\Models\PointGps::withoutGlobalScopes()->create([
                    'id' => (string) \Illuminate\Support\Str::uuid(),
                    'entreprise_id' => $intv->entreprise_id ?: 1,
                    'intervention_id' => $intv->id,
                    'type' => 'etape_' . $etape,
                    'lat' => (float)$lat,
                    'lng' => (float)$lng,
                    'precision_m' => $precision ? (float)$precision : null,
                    'horodatage' => $now,
                ]);
            } catch (\Throwable $t) {
                \Log::warning("Erreur enregistrement PointGps etape {$etape}: " . $t->getMessage());
            }
        }

        $intv->update($updates);

        return response()->json([
            'ok' => true,
            'id' => $intv->id,
            'etape_terrain' => $etape,
            'statut' => $intv->statut,
            'accepte_a' => $intv->accepte_a ? $intv->accepte_a->format('Y-m-d H:i:s') : null,
            'en_route_a' => $intv->en_route_a ? $intv->en_route_a->format('Y-m-d H:i:s') : null,
            'sur_place_a' => $intv->sur_place_a ? $intv->sur_place_a->format('Y-m-d H:i:s') : null,
            'cloture_a' => $intv->cloture_a ? $intv->cloture_a->format('Y-m-d H:i:s') : null,
            'updated_at' => $now->format('Y-m-d H:i:s'),
        ]);
    }

    private function resolveCompteAndEquipe(Request $request): array
    {
        $compte = null;
        $token = $request->bearerToken();
        if ($token) {
            $authToken = AuthToken::where('token_hash', hash('sha256', $token))
                ->whereNull('revoked_at')
                ->where('expires_at', '>', now())
                ->first();
            if ($authToken) {
                $compte = Compte::withoutGlobalScopes()->find($authToken->compte_id);
            }
        }

        if (!$compte) {
            $code = trim((string)($request->header('X-User-Code') ?? $request->query('user_code') ?? $request->input('user_code') ?? ''));
            if ($code !== '') {
                $codeMap = [
                    '9999' => 'admin',
                    '4040' => 'rodolfo',
                    '1010' => 'stanislas',
                    '6060' => 'steve',
                    '8080' => 'harold',
                    '5050' => 'roldy',
                ];
                $identifiant = $codeMap[$code] ?? $code;
                $compte = Compte::withoutGlobalScopes()
                    ->where(function ($q) use ($identifiant, $code) {
                        $q->whereRaw('LOWER(identifiant) = ?', [strtolower($identifiant)])
                          ->orWhereRaw('LOWER(nom) = ?', [strtolower($code)])
                          ->orWhere('id', $code);
                    })
                    ->first();
            }
        }

        $equipeId = $compte?->equipe_id;
        if (!$equipeId) {
            $teamHeader = $request->header('X-Team-Id') ?? $request->query('team_id') ?? $request->input('team_id');
            if ($teamHeader === 'team_telecom_btp_001' || $teamHeader === 'equipe_1' || $teamHeader === '1' || $teamHeader === 'equipe_3' || $teamHeader === '3') {
                $equipeId = 1;
            } elseif ($teamHeader === 'equipe_4' || $teamHeader === '4') {
                $equipeId = 4;
            } else {
                $equipeId = 1; // Équipe A par défaut
            }
        }

        $entrepriseId = $compte?->entreprise_id ?: 1;
        return [$compte, $equipeId, $entrepriseId];
    }

    private function interventionDelete(Request $request)
    {
        $id = $request->input('id') ?? $request->query('id');
        if (!$id) {
            return response()->json(['error' => 'ID requis'], 400);
        }

        [$compte] = $this->resolveCompteAndEquipe($request);
        $role = $compte?->role ?? '';
        if (!in_array($role, ['admin', 'super_admin', 'coordonnateur', 'superviseur'], true)) {
            return response()->json([
                'error' => 'Action refusée : seuls les administrateurs, coordinateurs et superviseurs peuvent supprimer une intervention.'
            ], 403);
        }

        Intervention::withoutGlobalScopes()->where('id', $id)->delete();
        PointGps::withoutGlobalScopes()->where('intervention_id', $id)->delete();
        Photo::withoutGlobalScopes()->where('intervention_id', $id)->delete();

        return response()->json(['ok' => true]);
    }

    private function deletedInterventionsList(Request $request)
    {
        $deletedIds = Intervention::withoutGlobalScopes()
            ->where('entreprise_id', 1)
            ->whereNotNull('deleted_at')
            ->pluck('id');

        return response()->json($deletedIds);
    }

    private function stockList(Request $request)
    {
        [$compte, $equipeId, $entrepriseId] = $this->resolveCompteAndEquipe($request);

        // 1. S'assurer que tous les articles du catalogue de l'entreprise existent dans le stock de cette équipe
        $catalogArticles = Article::withoutGlobalScopes()->where('entreprise_id', $entrepriseId)->get();
        foreach ($catalogArticles as $art) {
            Stock::withoutGlobalScopes()->firstOrCreate([
                'entreprise_id' => $entrepriseId,
                'article_id' => $art->id,
                'proprietaire_type' => 'equipe',
                'proprietaire_id' => $equipeId,
            ], ['quantite' => 0]);
        }

        // 2. Charger le stock réel de l'équipe
        $stocks = Stock::withoutGlobalScopes()
            ->where('entreprise_id', $entrepriseId)
            ->where('proprietaire_type', 'equipe')
            ->where('proprietaire_id', $equipeId)
            ->with('article')
            ->get();

        $mapCodes = [
            'ONT' => 'ont',
            'ONT-HUAWEI' => 'ont',
            'PTO' => 'pto',
            'PTO-1FO' => 'pto',
            'JAR' => 'jarretiere',
            'JAR-SC-APC' => 'jarretiere',
            '1FO' => 'fibre_1fo',
            'CAB-FO-1FO' => 'fibre_1fo',
            'CRO' => 'crochets',
            'CROCHET-IS' => 'crochets',
            'CHE' => 'cheville',
            'CHEVILLE-M6' => 'cheville',
            'PIT' => 'piton',
            'PITON-8' => 'piton',
            'CLOSER' => 'closer',
            'CLOSER-4FO' => 'closer',
            'CONN' => 'connecteur',
            'CONN-MEC' => 'connecteur',
            'CT_13' => 'traverse_13t',
            'TRAV-13T' => 'traverse_13t',
            'CT_15' => 'traverse_15t',
            'TRAV-15T' => 'traverse_15t',
            'PINCE' => 'pince',
            'PINCE-ANC' => 'pince',
            'SUSP' => 'susp',
            'SUSPENTE' => 'susp',
            'CPC_50' => 'cpc_50',
            'CPC_100' => 'cpc_100',
            'CPC_150' => 'cpc_150',
            'CPC_200' => 'cpc_200',
            'CPC_250' => 'cpc_250',
            'CPC_300' => 'cpc_300',
            'CPC_350' => 'cpc_350',
        ];

        $stockDict = [
            'cheville' => 0,
            'closer' => 0,
            'connecteur' => 0,
            'cpc_100' => 0,
            'cpc_150' => 0,
            'cpc_200' => 0,
            'cpc_250' => 0,
            'cpc_300' => 0,
            'cpc_350' => 0,
            'cpc_50' => 0,
            'crochets' => 0,
            'fibre_1fo' => 0,
            'jarretiere' => 0,
            'ont' => 0,
            'pince' => 0,
            'piton' => 0,
            'pto' => 0,
            'susp' => 0,
            'traverse_13t' => 0,
            'traverse_15t' => 0,
        ];

        $articlesMeta = [];

        foreach ($stocks as $s) {
            $code = $s->article?->code;
            $libelle = $s->article?->libelle;
            $quantite = (int)$s->quantite;

            if ($code) {
                // Alias canonique
                $alias = $mapCodes[$code] ?? null;
                if ($alias) {
                    $stockDict[$alias] = $quantite;
                }
                $stockDict[$code] = $quantite;
                $stockDict[strtolower($code)] = $quantite;
            }

            $articlesMeta[] = [
                'id' => $s->article_id,
                'code' => $code ? mb_convert_encoding($code, 'UTF-8', 'UTF-8') : '',
                'libelle' => $libelle ? mb_convert_encoding($libelle, 'UTF-8', 'UTF-8') : $code,
                'unite' => $s->article?->unite,
                'quantite' => $quantite,
            ];
        }

        $stockDict['_articles'] = $articlesMeta;
        $stockDict['_team_id'] = $equipeId;

        return response()->json($stockDict);
    }

    private function resolveArticle(string $designation, int $entrepriseId): ?Article
    {
        $codeMap = [
            'ont' => 'ONT',
            'pto' => 'PTO',
            'jarretiere' => 'JAR',
            'fibre_1fo' => '1FO',
            'crochets' => 'CRO',
            'cheville' => 'CHE',
            'piton' => 'PIT',
            'closer' => 'CLOSER',
            'connecteur' => 'CONN',
            'traverse_13t' => 'CT_13',
            'traverse_15t' => 'CT_15',
            'pince' => 'PINCE',
            'susp' => 'SUSP',
            'cpc_50' => 'CPC_50',
            'cpc_100' => 'CPC_100',
            'cpc_150' => 'CPC_150',
            'cpc_200' => 'CPC_200',
            'cpc_250' => 'CPC_250',
            'cpc_300' => 'CPC_300',
            'cpc_350' => 'CPC_350',
        ];

        $targetCode = $codeMap[strtolower(trim($designation))] ?? trim($designation);

        $article = Article::withoutGlobalScopes()
            ->where('entreprise_id', $entrepriseId)
            ->where(function ($q) use ($targetCode, $designation) {
                $q->whereRaw('LOWER(code) = ?', [strtolower($targetCode)])
                  ->orWhereRaw('LOWER(code) = ?', [strtolower($designation)])
                  ->orWhereRaw('LOWER(libelle) = ?', [strtolower($designation)]);
            })
            ->first();

        if (!$article) {
            // Création automatique dans le catalogue si article inconnu
            $article = Article::withoutGlobalScopes()->create([
                'entreprise_id' => $entrepriseId,
                'code' => strtoupper(preg_replace('/[^a-zA-Z0-9_-]/', '', $targetCode)) ?: 'ART-' . time(),
                'libelle' => ucfirst(str_replace('_', ' ', $designation)),
                'unite' => 'u',
            ]);
        }

        return $article;
    }

    private function createStockOperation(int $entrepriseId, int $compteId, string $motif, int $quantite): int
    {
        $op = \App\Models\Operation::withoutGlobalScopes()->create([
            'uuid' => (string)\Illuminate\Support\Str::uuid(),
            'entreprise_id' => $entrepriseId,
            'compte_id' => $compteId,
            'type' => 'mouvement_stock',
            'payload' => ['motif' => $motif, 'quantite' => $quantite],
            'applique_le' => now(),
        ]);
        return $op->id;
    }

    private function stockSave(Request $request)
    {
        [$compte, $equipeId, $entrepriseId] = $this->resolveCompteAndEquipe($request);
        $payload = $request->json()->all();
        $designation = trim((string)($payload['designation'] ?? $request->input('designation') ?? ''));
        $quantite = isset($payload['quantite']) ? (int)$payload['quantite'] : (int)$request->input('quantite', 0);

        if (!$designation) {
            return response()->json(['error' => 'Désignation requise'], 400);
        }

        $article = $this->resolveArticle($designation, $entrepriseId);

        $stock = Stock::withoutGlobalScopes()->firstOrCreate([
            'entreprise_id' => $entrepriseId,
            'article_id' => $article->id,
            'proprietaire_type' => 'equipe',
            'proprietaire_id' => $equipeId,
        ], ['quantite' => 0]);

        $ancien = $stock->quantite;
        $delta = $quantite - $ancien;
        $stock->quantite = $quantite;
        $stock->save();

        if ($delta != 0) {
            $opId = $this->createStockOperation($entrepriseId, $compte?->id ?: 12, 'Ajustement direct', abs($delta));
            MouvementStock::withoutGlobalScopes()->create([
                'entreprise_id' => $entrepriseId,
                'article_id' => $article->id,
                'de_type' => $delta > 0 ? 'central' : 'equipe',
                'de_id' => $delta > 0 ? 0 : $equipeId,
                'vers_type' => $delta > 0 ? 'equipe' : 'exterieur',
                'vers_id' => $delta > 0 ? $equipeId : 0,
                'quantite' => abs($delta),
                'motif' => 'Ajustement de stock solde direct',
                'par' => $compte?->id ?: 12,
                'operation_id' => $opId,
            ]);
        }

        return $this->stockList($request);
    }

    private function stockMove(Request $request)
    {
        [$compte, $equipeId, $entrepriseId] = $this->resolveCompteAndEquipe($request);
        $payload = $request->json()->all();
        $designation = trim((string)($payload['designation'] ?? $request->input('designation') ?? ''));
        $type = trim((string)($payload['type'] ?? $request->input('type') ?? 'entree'));
        $quantite = abs((int)($payload['quantite'] ?? $request->input('quantite', 1)));
        $motif = trim((string)($payload['motif'] ?? $request->input('motif') ?? 'Mouvement manuel'));

        if (!$designation || $quantite <= 0) {
            return response()->json(['error' => 'Désignation et quantité requises'], 400);
        }

        $article = $this->resolveArticle($designation, $entrepriseId);

        $stock = Stock::withoutGlobalScopes()->firstOrCreate([
            'entreprise_id' => $entrepriseId,
            'article_id' => $article->id,
            'proprietaire_type' => 'equipe',
            'proprietaire_id' => $equipeId,
        ], ['quantite' => 0]);

        $delta = ($type === 'entree') ? $quantite : -$quantite;
        $stock->quantite = max(0, $stock->quantite + $delta);
        $stock->save();

        $opId = $this->createStockOperation($entrepriseId, $compte?->id ?: 12, $motif, $quantite);

        MouvementStock::withoutGlobalScopes()->create([
            'entreprise_id' => $entrepriseId,
            'article_id' => $article->id,
            'de_type' => $type === 'entree' ? 'central' : 'equipe',
            'de_id' => $type === 'entree' ? 0 : $equipeId,
            'vers_type' => $type === 'entree' ? 'equipe' : 'intervention',
            'vers_id' => $type === 'entree' ? $equipeId : 0,
            'quantite' => $quantite,
            'motif' => $motif,
            'par' => $compte?->id ?: 12,
            'operation_id' => $opId,
        ]);

        return $this->stockList($request);
    }

    private function stockDeduct(Request $request)
    {
        [$compte, $equipeId, $entrepriseId] = $this->resolveCompteAndEquipe($request);
        $payload = $request->json()->all();
        $articles = $payload['articles'] ?? $payload['materiel_pose'] ?? [];

        foreach ($articles as $designation => $qte) {
            $quantite = (int)$qte;
            if ($quantite <= 0) continue;

            $article = $this->resolveArticle((string)$designation, $entrepriseId);
            $stock = Stock::withoutGlobalScopes()->firstOrCreate([
                'entreprise_id' => $entrepriseId,
                'article_id' => $article->id,
                'proprietaire_type' => 'equipe',
                'proprietaire_id' => $equipeId,
            ], ['quantite' => 0]);

            $stock->quantite = max(0, $stock->quantite - $quantite);
            $stock->save();

            $opId = $this->createStockOperation($entrepriseId, $compte?->id ?: 12, 'Pose materiel terrain', $quantite);

            MouvementStock::withoutGlobalScopes()->create([
                'entreprise_id' => $entrepriseId,
                'article_id' => $article->id,
                'de_type' => 'equipe',
                'de_id' => $equipeId,
                'vers_type' => 'intervention',
                'vers_id' => 0,
                'quantite' => $quantite,
                'motif' => 'Pose matériel intervention terrain',
                'par' => $compte?->id ?: 12,
                'operation_id' => $opId,
            ]);
        }

        // Sauvegarde des photos
        $photosArray = $d['whatsapp_photos'] ?? ($d['photos'] ?? []);
        if (!empty($photosArray) && is_array($photosArray)) {
            foreach ($photosArray as $p) {
                if (empty($p['url']) && empty($p['fichier'])) continue;
                $url = $p['url'] ?? $p['fichier'];
                $pNom = $p['nom'] ?? basename($url);
                Photo::withoutGlobalScopes()->updateOrCreate(
                    ['intervention_id' => $id, 'nom' => $pNom],
                    [
                        'id' => $p['id'] ?? (string)Str::uuid(),
                        'entreprise_id' => 1,
                        'ajoute_par' => 3,
                        'type' => $p['type'] ?? 'terrain',
                        'fichier' => $url,
                        'lat' => isset($p['lat']) ? (float)$p['lat'] : null,
                        'lng' => isset($p['lng']) ? (float)$p['lng'] : null,
                        'horodatage' => now(),
                    ]
                );
            }
        }

        return response()->json(['ok' => true, 'message' => 'Stock mis à jour']);
    }

    private function stockMovements(Request $request)
    {
        [$compte, $equipeId, $entrepriseId] = $this->resolveCompteAndEquipe($request);
        $limit = min(200, max(10, (int)$request->input('limit', 100)));

        $mouvements = MouvementStock::withoutGlobalScopes()
            ->where('entreprise_id', $entrepriseId)
            ->where(function ($q) use ($equipeId) {
                $q->where(fn($q2) => $q2->where('de_type', 'equipe')->where('de_id', $equipeId))
                  ->orWhere(fn($q3) => $q3->where('vers_type', 'equipe')->where('vers_id', $equipeId));
            })
            ->with(['article', 'auteur'])
            ->orderByDesc('id')
            ->limit($limit)
            ->get();

        $rows = $mouvements->map(function ($m) use ($equipeId) {
            $isEntree = $m->vers_type === 'equipe' && (int)$m->vers_id === (int)$equipeId;
            return [
                'id' => $m->id,
                'designation' => $m->article?->code ?: 'article',
                'label' => $m->article?->libelle ?: $m->article?->code,
                'type' => $isEntree ? 'entree' : 'sortie',
                'quantite' => (int)$m->quantite,
                'motif' => $m->motif,
                'auteur' => $m->auteur?->nom ?: 'Équipe',
                'date' => $m->created_at ? $m->created_at->format('Y-m-d H:i:s') : now()->format('Y-m-d H:i:s'),
                'created_at' => $m->created_at ? $m->created_at->format('Y-m-d H:i:s') : now()->format('Y-m-d H:i:s'),
            ];
        });

        return response()->json($rows);
    }

    private function mediaUpload(Request $request)
    {
        $interventionId = $request->input('intervention_id', 'general');
        $type = $request->input('type', 'photo');
        $file = $request->file('file');

        if (!$file) {
            return response()->json(['error' => 'Fichier requis'], 400);
        }

        $localPath = $file->store("uploads/1/{$interventionId}", 'public');
        $filename = basename($localPath);
        $finalUrl = "/storage/{$localPath}";

        try {
            $r2Key = "uploads/1/{$interventionId}/{$filename}";
            $content = file_get_contents($file->getRealPath());
            $mime = $file->getClientMimeType() ?: 'image/jpeg';
            $r2Url = \App\Services\CloudflareR2::upload($r2Key, $content, $mime);
            if ($r2Url) {
                $finalUrl = $r2Url;
            }
        } catch (\Throwable $e) {
            \Log::warning("Cloudflare R2 upload fallback to local: " . $e->getMessage());
        }

        return response()->json([
            'ok' => true,
            'url' => $finalUrl,
            'filename' => $filename,
        ]);
    }

    private function formatInterventionForMobile(Intervention $i): array
    {
        $ptsGps = $i->pointsGps?->map(function ($p) use ($i) {
            return [
                'id' => (string)$p->id,
                'type' => $p->type ?: 'Poteau',
                'lat' => $p->lat,
                'lng' => $p->lng,
                'precision_m' => $p->precision_m,
                'repere' => $p->repere,
                'ajoute_par' => $i->chef_nom,
            ];
        })->toArray() ?? [];

        $isCorrection = ($i->statut === 'a_corriger');
        $isTourneeWait = in_array($i->statut_distribution, ['a_dispatcher', 'dispatche'], true)
            && !in_array($i->statut, ['termine', 'non_traite', 'a_corriger'], true);

        $mobileStatut = $isCorrection ? 'a_corriger' : ($isTourneeWait ? 'en_attente' : ($i->statut ?: 'en_cours'));
        $dateDossierStr = $i->date_dossier
            ? $i->date_dossier->format('Y-m-d')
            : ($i->date ? $i->date->format('Y-m-d') : null);

        return [
            'id' => $i->id,
            'team_id' => 'team_telecom_btp_001',
            'date' => $i->date ? $i->date->format('Y-m-d H:i:s') : ($dateDossierStr ? "{$dateDossierStr} 08:00:00" : null),
            'tournee_du_jour' => ($isTourneeWait || $isCorrection) ? $dateDossierStr : null,
            'tournee_verrouille' => $isTourneeWait && !$isCorrection,
            'statut' => $mobileStatut,
            'etape_terrain' => $i->etape_terrain ?: ($i->statut === 'termine' ? 'cloture' : 'accepte'),
            'accepte_a' => $i->accepte_a ? $i->accepte_a->format('Y-m-d H:i:s') : null,
            'en_route_a' => $i->en_route_a ? $i->en_route_a->format('Y-m-d H:i:s') : null,
            'sur_place_a' => $i->sur_place_a ? $i->sur_place_a->format('Y-m-d H:i:s') : null,
            'cloture_a' => $i->cloture_a ? $i->cloture_a->format('Y-m-d H:i:s') : null,
            'motif_non_traite' => $i->motif_non_traite,
            'motif_correction' => $isCorrection ? ($i->motif_non_traite ?: ($i->notes ?: 'Veuillez corriger le dossier')) : null,
            'type_intervention' => $i->type_intervention ?: 'raccordement',
            'motif_sav' => $i->motif_sav,
            'statut_sav' => $i->statut_sav ?: 'ouvert',
            'dossier_origine_id' => $i->dossier_origine_id,
            'offre_souscrite' => $i->offre_souscrite ?: 'FTTH',
            'nom_technicien' => $i->chef_nom ?: 'Rodolpho',
            'nom_equipe' => 'TELECOM BTP Services',
            'nom_client' => $i->client_nom ?: $i->id,
            'nom_dossier' => $i->client_nom ?: $i->id,
            'adresse_zone' => $i->adresse ?: 'Bénin',
            'telephone_ligne' => $i->client_tel,
            'mobile' => $i->mobile,
            'msan' => $i->msan,
            'fat_ref' => $i->fat_ref,
            'port' => $i->port,
            'ports_disponibles' => $i->ports_disponibles,
            'port_disponible' => $i->port_disponible,
            'type_cable' => $i->type_cable,
            'lineaire_m' => $i->lineaire_m,
            'puissance_fat_dbm' => $i->puissance_fat_dbm,
            'puissance_pto_dbm' => $i->puissance_pto_dbm,
            'mac' => $i->mac,
            'sn' => $i->sn,
            'ont_sn' => $i->ont_sn,
            'pto_qte' => $i->pto_qte,
            'nb_poteaux_traverses' => $i->nb_poteaux_traverses ?? 0,
            'nb_poteaux_implantes' => $i->nb_poteaux_implantes ?? 0,
            'nb_poteaux_armes' => $i->nb_poteaux_armes ?? 0,
            'materiel_pose' => $i->materiel_pose ?? [],
            'points_gps' => $ptsGps,
            'whatsapp_photos' => $i->photos?->map(function ($p) {
                return [
                    'id' => (string)$p->id,
                    'url' => $p->fichier,
                    'type' => $p->type,
                    'nom' => $p->nom,
                    'lat' => $p->lat,
                    'lng' => $p->lng,
                    'precision_m' => $p->precision_m,
                    'horodatage' => $p->horodatage,
                ];
            })->toArray() ?? [],
            'remarque_libre' => $i->notes,
            'created_at' => $i->created_at ? $i->created_at->format('Y-m-d H:i:s') : null,
            'updated_at' => $i->updated_at ? $i->updated_at->format('Y-m-d H:i:s') : null,
            'modifie_le' => $i->updated_at ? $i->updated_at->format('Y-m-d H:i:s') : null,
        ];
    }
}
