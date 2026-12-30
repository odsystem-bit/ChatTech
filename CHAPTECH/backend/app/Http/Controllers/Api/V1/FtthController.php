<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Compte;
use App\Models\FtthCable;
use App\Models\FtthEquipement;
use App\Models\FtthJoint;
use App\Models\FtthParametre;
use App\Models\FtthRoutingFibre;
use App\Models\FtthStockTampon;
use App\Models\FtthTicketMaintenance;
use App\Models\FtthZone;
use App\Services\Ftth\FtthImportService;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

class FtthController extends Controller
{
    private function ftthCacheVersion(): int
    {
        $entId = Tenant::entrepriseId() ?: 0;
        return (int) Cache::get("ftth:ver:ent:{$entId}", 1);
    }

    private function bumpFtthCache(): void
    {
        $entId = Tenant::entrepriseId() ?: 0;
        $key = "ftth:ver:ent:{$entId}";
        $next = ((int) Cache::get($key, 1)) + 1;
        Cache::forever($key, $next);
    }

    /**
     * GET /api/v1/ftth/live-version
     * Endpoint ultra-léger sur Redis (~1 ms) pour synchroniser Console & APK en temps réel sans F5.
     */
    public function liveVersion()
    {
        $entId = Tenant::entrepriseId() ?: 0;
        return response()->json([
            'version' => (int) Cache::get("ftth:ver:ent:{$entId}", 1),
            'ts' => now()->timestamp,
        ]);
    }

    /**
     * Notifie instantanément l'agent / prestataire lors de l'attribution d'un ticket (ChatTech + Push mobile).
     */
    private function notifierAssignationTicket(FtthTicketMaintenance $ticket, ?int $prestataireId, ?int $technicienId): void
    {
        $destIds = array_values(array_unique(array_filter([(int) $prestataireId, (int) $technicienId])));
        if (empty($destIds)) {
            return;
        }
        try {
            $destComptes = Compte::withoutGlobalScopes()->whereIn('id', $destIds)->where('actif', true)->get();
            if ($destComptes->isEmpty()) {
                return;
            }
            $noms = $destComptes->pluck('nom')->filter()->implode(' / ');
            $brinTxt = $ticket->fibre_assignee
                ? " · Brin T" . ($ticket->tube_assigne ?: (int) ceil($ticket->fibre_assignee / 12)) . "/F{$ticket->fibre_assignee}"
                : ($ticket->port_assigne ? " · Port P{$ticket->port_assigne}" : '');
            $elem = $ticket->element_code ?: $ticket->titre;
            $msgChat = "Nouvelle mission assignée à {$noms} : #TKT-{$ticket->reference} [{$elem}]{$brinTxt} — {$ticket->titre}";

            MessagerieController::publierMessageGeneral((int) $ticket->entreprise_id, $msgChat, Tenant::compte()?->id);

            $tokens = $destComptes->pluck('fcm_token')->filter()->unique()->values()->all();
            if (!empty($tokens)) {
                \App\Services\NotificationPushService::envoyerNotification(
                    $tokens,
                    "Mission {$ticket->reference} assignée",
                    "{$elem}{$brinTxt} — {$ticket->titre}",
                    [
                        'type' => 'ticket_gfo_assigne',
                        'ticket_id' => (string) $ticket->id,
                        'reference' => (string) $ticket->reference,
                        'element_code' => (string) $elem,
                    ]
                );
            }
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('Notification ticket GFO: ' . $e->getMessage());
        }
    }
    public const COULEURS_FIBRES = [
        1 => ['nom' => 'Bleu', 'hex' => '#2563EB', 'texte' => '#FFFFFF'],
        2 => ['nom' => 'Orange', 'hex' => '#F97316', 'texte' => '#FFFFFF'],
        3 => ['nom' => 'Vert', 'hex' => '#16A34A', 'texte' => '#FFFFFF'],
        4 => ['nom' => 'Marron', 'hex' => '#92400E', 'texte' => '#FFFFFF'],
        5 => ['nom' => 'Gris', 'hex' => '#64748B', 'texte' => '#FFFFFF'],
        6 => ['nom' => 'Blanc', 'hex' => '#F8FAFC', 'texte' => '#0F172A'],
        7 => ['nom' => 'Rouge', 'hex' => '#DC2626', 'texte' => '#FFFFFF'],
        8 => ['nom' => 'Noir', 'hex' => '#0F172A', 'texte' => '#FFFFFF'],
        9 => ['nom' => 'Jaune', 'hex' => '#EAB308', 'texte' => '#0F172A'],
        10 => ['nom' => 'Violet', 'hex' => '#9333EA', 'texte' => '#FFFFFF'],
        11 => ['nom' => 'Rose', 'hex' => '#EC4899', 'texte' => '#FFFFFF'],
        12 => ['nom' => 'Turquoise', 'hex' => '#06B6D4', 'texte' => '#0F172A'],
    ];

    private function getParametres(): FtthParametre
    {
        $entId = Tenant::entrepriseId();
        if (!$entId) {
            return new FtthParametre([
                'seuil_alerte_joints' => 3,
                'seuil_alerte_pannes' => 5,
                'garantie_jours_defaut' => 60,
                'mode_materiel_defaut' => 'stock_tampon',
            ]);
        }
        return FtthParametre::firstOrCreate(
            ['entreprise_id' => $entId],
            [
                'seuil_alerte_joints' => 3,
                'seuil_alerte_pannes' => 5,
                'garantie_jours_defaut' => 60,
                'mode_materiel_defaut' => 'stock_tampon',
            ]
        );
    }

    public function dashboard(Request $request)
    {
        $compte = Tenant::compte();
        $entId = Tenant::entrepriseId() ?: 0;
        $ville = trim((string) $request->query('ville_zone', ''));
        $roleKey = $compte ? ($compte->role . ':' . $compte->id) : 'anon';
        $ver = $this->ftthCacheVersion();
        $cacheKey = "ftth:v{$ver}:ent:{$entId}:dash:" . md5("{$ville}|{$roleKey}");

        $payload = Cache::remember($cacheKey, 180, function () use ($compte, $ville) {
            $params = $this->getParametres();

            $ticketsQuery = FtthTicketMaintenance::query()
                ->when($ville !== '', fn ($q) => $q->where('ville_zone', $ville));
            if ($compte && $compte->role === 'prestataire') {
                $ticketsQuery->where('prestataire_compte_id', $compte->id);
            } elseif ($compte && $compte->role === 'technicien') {
                $ticketsQuery->where('technicien_compte_id', $compte->id);
            }

            $cablesQ = FtthCable::query()->when($ville !== '', fn ($q) => $q->where('ville_zone', $ville));
            $eqQ = FtthEquipement::query()->when($ville !== '', fn ($q) => $q->where('ville_zone', $ville));
            $ziQ = FtthZone::where('type', 'zi')->when($ville !== '', fn ($q) => $q->where('ville_zone', $ville));
            $rtQ = FtthRoutingFibre::query()->when($ville !== '', fn ($q) => $q->where('ville_zone', $ville));

            $stats = [
                'cables' => (clone $cablesQ)->count(),
                'spc' => (clone $eqQ)->where('type', 'spc')->count(),
                'pbo' => (clone $eqQ)->whereIn('type', ['pbo', 'pbi'])->count(),
                'poteaux' => (clone $eqQ)->where('type', 'poteau')->count(),
                'zi' => $ziQ->count(),
                'routing_lignes' => $rtQ->count(),
                'joints' => FtthJoint::count(),
                'tickets_ouverts' => (clone $ticketsQuery)->whereIn('statut', ['ouvert', 'assigne', 'en_route', 'sur_place', 'diagnostique'])->count(),
                'tickets_repares' => (clone $ticketsQuery)->where('statut', 'repare')->count(),
                'tickets_clotures' => (clone $ticketsQuery)->where('statut', 'cloture')->count(),
                'tickets_sous_garantie' => (clone $ticketsQuery)->where('est_sous_garantie', true)->whereNotIn('statut', ['cloture', 'rejete'])->count(),
            ];

            $avancementCables = (clone $cablesQ)
                ->selectRaw('statut, COUNT(*) as total, ROUND(SUM(longueur_m), 1) as longueur_totale_m')
                ->groupBy('statut')
                ->get();

            // BOQ automatique par capacité FO (remplace BOQ_ENCO&SONFONIA.xlsx)
            $boqCables = (clone $cablesQ)
                ->selectRaw('COALESCE(capacite, 12) as capacite, COALESCE(fonction, "DISTRIBUTION") as fonction, COUNT(*) as nb_cables, ROUND(SUM(COALESCE(longueur_m, 0)), 1) as longueur_m, SUM(CASE WHEN LOWER(COALESCE(statut, "")) LIKE "%install%" OR LOWER(COALESCE(statut, "")) LIKE "%pos%" OR LOWER(COALESCE(statut, "")) LIKE "%tir%" THEN 1 ELSE 0 END) as nb_installes')
                ->groupBy('capacite', 'fonction')
                ->orderByDesc('capacite')
                ->get();

            // Planning & avancement par SRO (remplace PLANNING.xlsx)
            $planningSros = (clone $cablesQ)
                ->whereNotNull('sro_code')
                ->where('sro_code', '!=', '')
                ->selectRaw('sro_code, COUNT(*) as nb_cables, ROUND(SUM(COALESCE(longueur_m, 0))/1000, 2) as km_total, SUM(COALESCE(nb_joints, 0)) as nb_joints, SUM(COALESCE(nb_pannes, 0)) as nb_pannes')
                ->groupBy('sro_code')
                ->orderBy('sro_code')
                ->limit(40)
                ->get();

            $perfPrestataires = (clone $ticketsQuery)
                ->whereNotNull('prestataire_compte_id')
                ->selectRaw("prestataire_compte_id, COUNT(*) as total_tickets, SUM(CASE WHEN statut = 'cloture' THEN 1 ELSE 0 END) as clotures, SUM(CASE WHEN est_sous_garantie = 1 THEN 1 ELSE 0 END) as reprises_garantie")
                ->groupBy('prestataire_compte_id')
                ->get();

            $villesZones = collect()
                ->merge(FtthZone::whereNotNull('ville_zone')->distinct()->pluck('ville_zone'))
                ->merge(FtthCable::whereNotNull('ville_zone')->distinct()->pluck('ville_zone'))
                ->merge(FtthEquipement::whereNotNull('ville_zone')->distinct()->pluck('ville_zone'))
                ->filter()
                ->unique()
                ->sort()
                ->values();

            $alertesMultiJoints = (clone $cablesQ)->where('nb_joints', '>=', $params->seuil_alerte_joints)
                ->orderByDesc('nb_joints')
                ->limit(30)
                ->get(['id', 'code_cable', 'ville_zone', 'sro_code', 'trunk', 'capacite', 'longueur_m', 'nb_joints', 'nb_pannes', 'statut']);

            $alertesPannesCables = (clone $cablesQ)->where('nb_pannes', '>=', $params->seuil_alerte_pannes)
                ->orderByDesc('nb_pannes')
                ->limit(20)
                ->get(['id', 'code_cable', 'ville_zone', 'sro_code', 'trunk', 'nb_pannes', 'nb_joints']);

            $alertesPannesEquipements = (clone $eqQ)->where('nb_pannes', '>=', $params->seuil_alerte_pannes)
                ->orderByDesc('nb_pannes')
                ->limit(20)
                ->get(['id', 'type', 'code', 'ville_zone', 'sro_code', 'nb_pannes', 'pole_id']);

            $pboSatures = (clone $eqQ)->whereIn('type', ['pbo', 'pbi'])
                ->whereRaw('ports_utilises >= GREATEST(COALESCE(NULLIF(ports_total, 0), NULLIF(capacite, 0), 8), 1)')
                ->limit(50)
                ->get(['id', 'code', 'ville_zone', 'sro_code', 'cable_code', 'capacite', 'ports_utilises', 'ports_total', 'zi_code', 'latitude', 'longitude']);

            $sros = collect()
                ->merge((clone $cablesQ)->whereNotNull('sro_code')->distinct()->pluck('sro_code'))
                ->merge((clone $eqQ)->whereNotNull('sro_code')->distinct()->pluck('sro_code'))
                ->merge($rtQ->whereNotNull('sro_code')->distinct()->pluck('sro_code'))
                ->filter()
                ->unique()
                ->sort()
                ->values();

            $prestataires = Compte::where('role', 'prestataire')
                ->where('actif', true)
                ->orderBy('nom')
                ->get(['id', 'identifiant', 'nom', 'role']);

            $techniciens = Compte::whereIn('role', ['technicien', 'chef'])
                ->where('actif', true)
                ->when($compte && $compte->role === 'prestataire', fn ($q) => $q->where('prestataire_compte_id', $compte->id))
                ->orderBy('nom')
                ->get(['id', 'identifiant', 'nom', 'role', 'prestataire_compte_id', 'equipe_id']);

            return [
                'entreprise_id' => Tenant::entrepriseId(),
                'parametres' => $params ? $params->toArray() : null,
                'stats' => $stats,
                'villes_zones' => $villesZones->values()->all(),
                'sros' => $sros->values()->all(),
                'prestataires' => $prestataires->values()->toArray(),
                'techniciens' => $techniciens->values()->toArray(),
                'direction' => [
                    'avancement_cables' => $avancementCables->values()->toArray(),
                    'performance_prestataires' => $perfPrestataires->values()->toArray(),
                    'boq_cables' => $boqCables->values()->toArray(),
                    'planning_sros' => $planningSros->values()->toArray(),
                ],
                'alertes' => [
                    'multi_joints' => $alertesMultiJoints->values()->toArray(),
                    'pannes_cables' => $alertesPannesCables->values()->toArray(),
                    'pannes_equipements' => $alertesPannesEquipements->values()->toArray(),
                    'pbo_satures' => $pboSatures->values()->toArray(),
                ],
                'couleurs_fibres' => self::COULEURS_FIBRES,
            ];
        });

        return response()->json($payload);
    }

    public function updateParametres(Request $request)
    {
        $data = $request->validate([
            'seuil_alerte_joints' => 'sometimes|integer|min:1|max:50',
            'seuil_alerte_pannes' => 'sometimes|integer|min:1|max:100',
            'garantie_jours_defaut' => 'sometimes|integer|min:7|max:365',
            'mode_materiel_defaut' => 'sometimes|in:stock_tampon,requisition',
        ]);
        $params = $this->getParametres();
        $params->update($data);
        return response()->json($params->fresh());
    }

    public function carte(Request $request)
    {
        $compte = Tenant::compte();
        $estExterne = $compte && in_array($compte->role, ['prestataire', 'technicien'], true);

        // Sécurité Prestataire : ne voit JAMAIS tout le réseau GFO, uniquement les éléments assignés à ses tickets !
        if ($estExterne) {
            $ticketsQ = FtthTicketMaintenance::with(['prestataire:id,nom', 'technicien:id,nom'])
                ->whereNotIn('statut', ['cloture', 'rejete']);
            if ($compte->role === 'prestataire') {
                $ticketsQ->where('prestataire_compte_id', $compte->id);
            } else {
                $ticketsQ->where('technicien_compte_id', $compte->id);
            }
            $ticketsActifs = $ticketsQ->orderByDesc('created_at')->limit(100)->get([
                'id', 'reference', 'sro_code', 'element_type', 'element_code', 'statut', 'priorite',
                'cause', 'titre', 'tube_assigne', 'fibre_assignee', 'tube_reel', 'fibre_reelle',
                'port_assigne', 'brin_valide_gfo', 'motif_changement_brin',
                'latitude', 'longitude', 'distance_otdr_m', 'poteau_proche_code',
                'prestataire_compte_id', 'technicien_compte_id',
            ]);

            $codes = $ticketsActifs->pluck('element_code')->filter()->unique()->values()->all();
            $poteauxCodes = $ticketsActifs->pluck('poteau_proche_code')->filter()->unique()->values()->all();

            $cables = empty($codes) ? collect() : FtthCable::whereIn('code_cable', $codes)->get([
                'id', 'ville_zone', 'code_cable', 'sro_code', 'trunk', 'fonction', 'capacite',
                'longueur_m', 'marqueur_debut', 'marqueur_fin', 'statut', 'nb_joints', 'nb_pannes', 'geometrie_json',
            ]);
            $equipements = empty($codes) ? collect() : FtthEquipement::whereIn('code', $codes)->get([
                'id', 'ville_zone', 'type', 'code', 'sro_code', 'trunk', 'capacite', 'ports_total',
                'ports_utilises', 'cable_code', 'fibre_range', 'pole_id', 'zi_code', 'latitude',
                'longitude', 'statut', 'nb_pannes', 'rot_image_path', 'attributes_json',
            ]);
            $poteaux = empty($poteauxCodes) ? collect() : FtthEquipement::where('type', 'poteau')
                ->whereIn('code', $poteauxCodes)
                ->get(['id', 'type', 'code', 'ville_zone', 'pole_id', 'latitude', 'longitude', 'statut', 'attributes_json']);
            $joints = FtthJoint::with('prestataire:id,nom')
                ->where('prestataire_compte_id', $compte->id)
                ->orderByDesc('pose_le')
                ->limit(50)
                ->get();

            return response()->json([
                'cables' => $cables->values()->toArray(),
                'equipements' => $equipements->values()->toArray(),
                'poteaux' => $poteaux->values()->toArray(),
                'zis' => [],
                'joints' => $joints->values()->toArray(),
                'tickets_actifs' => $ticketsActifs->values()->toArray(),
                'mode_restreint_prestataire' => true,
            ]);
        }

        $ville = trim((string) $request->query('ville_zone', ''));
        $sro = trim((string) $request->query('sro', ''));
        $q = trim((string) $request->query('q', ''));
        $avecPoteaux = $request->boolean('avec_poteaux', false);
        $avecZi = $request->boolean('avec_zi', false);

        $entId = Tenant::entrepriseId() ?: 0;
        $ver = $this->ftthCacheVersion();
        $cacheKey = "ftth:v{$ver}:ent:{$entId}:carte:" . md5("{$ville}|{$sro}|{$q}|" . ($avecPoteaux ? '1' : '0') . '|' . ($avecZi ? '1' : '0'));

        $payload = Cache::remember($cacheKey, 240, function () use ($ville, $sro, $q, $avecPoteaux, $avecZi) {
            $cables = FtthCable::query()
                ->when($ville !== '', fn ($qr) => $qr->where('ville_zone', $ville))
                ->when($sro !== '', fn ($qr) => $qr->where('sro_code', $sro))
                ->when($q !== '', fn ($qr) => $qr->where('code_cable', 'like', "%{$q}%"))
                ->limit(1500)
                ->get(['id', 'ville_zone', 'code_cable', 'sro_code', 'trunk', 'fonction', 'capacite', 'longueur_m', 'marqueur_debut', 'marqueur_fin', 'statut', 'nb_joints', 'nb_pannes', 'geometrie_json']);

            $equipements = FtthEquipement::query()
                ->whereIn('type', ['spc', 'pbo', 'pbi', 'point_difficulte', 'croix'])
                ->when($ville !== '', fn ($qr) => $qr->where('ville_zone', $ville))
                ->when($sro !== '', fn ($qr) => $qr->where('sro_code', $sro))
                ->when($q !== '', fn ($qr) => $qr->where(function ($sub) use ($q) {
                    $sub->where('code', 'like', "%{$q}%")
                        ->orWhere('pole_id', 'like', "%{$q}%")
                        ->orWhere('cable_code', 'like', "%{$q}%");
                }))
                ->limit(2500)
                ->get(['id', 'ville_zone', 'type', 'code', 'sro_code', 'trunk', 'capacite', 'ports_total', 'ports_utilises', 'cable_code', 'fibre_range', 'pole_id', 'zi_code', 'latitude', 'longitude', 'statut', 'nb_pannes', 'rot_image_path', 'attributes_json'])
                ->map(function ($e) {
                    $arr = $e->toArray();
                    // Ne transmettre sur la carte globale que ports_etat (évite d'alourdir le JSON de 2 500 équipements)
                    if (!empty($arr['attributes_json']) && is_array($arr['attributes_json'])) {
                        $arr['attributes_json'] = isset($arr['attributes_json']['ports_etat'])
                            ? ['ports_etat' => $arr['attributes_json']['ports_etat']]
                            : null;
                    } else {
                        $arr['attributes_json'] = null;
                    }
                    return $arr;
                });

            $poteaux = [];
            if ($avecPoteaux) {
                $ptQuery = FtthEquipement::where('type', 'poteau')
                    ->when($ville !== '', fn ($qr) => $qr->where('ville_zone', $ville))
                    ->when($q !== '', fn ($qr) => $qr->where('code', 'like', "%{$q}%"))
                    ->whereNotNull('latitude')
                    ->whereNotNull('longitude');

                $eqCoords = $equipements->filter(fn ($e) => !empty($e->latitude) && !empty($e->longitude));
                if ($q === '' && $eqCoords->isNotEmpty()) {
                    $minLat = (float) $eqCoords->min('latitude') - 0.004;
                    $maxLat = (float) $eqCoords->max('latitude') + 0.004;
                    $minLng = (float) $eqCoords->min('longitude') - 0.004;
                    $maxLng = (float) $eqCoords->max('longitude') + 0.004;
                    $ptQuery->whereBetween('latitude', [$minLat, $maxLat])
                        ->whereBetween('longitude', [$minLng, $maxLng]);
                }

                $poteaux = $ptQuery
                    ->limit(1500)
                    ->get(['id', 'type', 'code', 'ville_zone', 'pole_id', 'latitude', 'longitude', 'statut', 'attributes_json']);
            }

            $zis = $avecZi
                ? FtthZone::where('type', 'zi')
                    ->when($ville !== '', fn ($qr) => $qr->where('ville_zone', $ville))
                    ->when($sro !== '', fn ($qr) => $qr->where('parent_code', $sro))
                    ->limit(400)
                    ->get(['id', 'code', 'parent_code', 'nb_el_zone', 'valide', 'geometrie_json'])
                : [];

            $joints = FtthJoint::with('prestataire:id,nom')
                ->orderByDesc('pose_le')
                ->limit(400)
                ->get();

            $ticketsActifs = FtthTicketMaintenance::with(['prestataire:id,nom', 'technicien:id,nom'])
                ->whereNotIn('statut', ['cloture', 'rejete'])
                ->when($sro !== '', fn ($qr) => $qr->where('sro_code', $sro))
                ->orderByDesc('created_at')
                ->limit(200)
                ->get([
                    'id', 'reference', 'sro_code', 'element_type', 'element_code', 'statut', 'priorite',
                    'cause', 'titre', 'tube_assigne', 'fibre_assignee', 'tube_reel', 'fibre_reelle',
                    'port_assigne', 'brin_valide_gfo', 'motif_changement_brin',
                    'latitude', 'longitude', 'distance_otdr_m', 'poteau_proche_code',
                    'prestataire_compte_id', 'technicien_compte_id',
                ]);

            return [
                'cables' => $cables->values()->toArray(),
                'equipements' => $equipements->values()->all(),
                'poteaux' => is_array($poteaux) ? $poteaux : $poteaux->values()->toArray(),
                'zis' => is_array($zis) ? $zis : $zis->values()->toArray(),
                'joints' => $joints->values()->toArray(),
                'tickets_actifs' => $ticketsActifs->values()->toArray(),
            ];
        });

        return response()->json($payload);
    }

    public function planBoite(string $code)
    {
        $compte = Tenant::compte();
        if ($compte && in_array($compte->role, ['prestataire', 'technicien'], true)) {
            $autorise = FtthTicketMaintenance::where('element_code', $code)
                ->where(function ($q) use ($compte) {
                    if ($compte->role === 'prestataire') {
                        $q->where('prestataire_compte_id', $compte->id);
                    } else {
                        $q->where('technicien_compte_id', $compte->id);
                    }
                })
                ->exists();
            if (!$autorise) {
                return response()->json([
                    'message' => 'Accès restreint : vous ne pouvez consulter que les boîtiers et câbles liés à vos tickets assignés.',
                ], 403);
            }
        }

        $equipement = FtthEquipement::where('code', $code)->first();
        $cable = !$equipement ? FtthCable::where('code_cable', $code)->first() : null;

        $colsRouting = [
            'id', 'cable_entrant', 'tube_entrant', 'fibre_entrant', 'action',
            'objet_nom', 'cable_sortant', 'tube_sortant', 'fibre_sortant',
            'pbo_destination', 'olt_name', 'olt_carte', 'olt_port', 'splitter_name', 'splitter_output',
        ];

        if ($cable) {
            // Dédupliquer à 1 ligne max par brin (évite 2 500+ lignes multi-sauts sur un câble Trunk 144FO!)
            $rawCableRows = FtthRoutingFibre::where(function ($q) use ($code) {
                $q->where('objet_nom', $code)
                  ->orWhere('cable_entrant', $code)
                  ->orWhere('cable_sortant', $code);
            })
                ->orderByRaw('CASE WHEN objet_nom = ? THEN 0 WHEN action IN ("Splice","Joint","HS") THEN 1 ELSE 2 END', [$code])
                ->orderBy('tube_entrant')
                ->orderBy('fibre_entrant')
                ->limit(600)
                ->get($colsRouting);

            $seenFibres = [];
            $dedup = [];
            foreach ($rawCableRows as $row) {
                $fKey = (int) $row->fibre_entrant;
                if (!isset($seenFibres[$fKey])) {
                    $seenFibres[$fKey] = true;
                    $dedup[] = $row;
                }
            }
            $lignesObjet = collect($dedup);
        } else {
            $lignesObjet = FtthRoutingFibre::where('objet_nom', $code)
                ->orderBy('tube_entrant')
                ->orderBy('fibre_entrant')
                ->limit(300)
                ->get($colsRouting);
        }

        $lignesPbo = $lignesObjet->isEmpty()
            ? FtthRoutingFibre::where('pbo_destination', $code)->orderBy('ordre_saut')->get()
            : collect();

        $lignes = $lignesObjet->isNotEmpty() ? $lignesObjet : $lignesPbo;

        $tickets = FtthTicketMaintenance::with(['prestataire:id,nom', 'technicien:id,nom'])
            ->where('element_code', $code)
            ->orderByDesc('created_at')
            ->limit(25)
            ->get();

        return response()->json([
            'code' => $code,
            'equipement' => $equipement,
            'cable' => $cable,
            'routing' => $lignes,
            'tickets' => $tickets,
            'couleurs_fibres' => self::COULEURS_FIBRES,
        ]);
    }

    /**
     * POST /api/v1/ftth/occuper-brin
     * Permet à GFO d'occuper, réserver en joint, marquer HS ou libérer directement un brin sur un SPC, Joint ou Câble.
     */
    public function occuperBrin(Request $request)
    {
        $data = $request->validate([
            'objet_nom' => 'required|string|max:140',
            'cable_code' => 'nullable|string|max:140',
            'sro_code' => 'nullable|string|max:80',
            'ville_zone' => 'nullable|string|max:80',
            'tube' => 'required|integer|min:1|max:24',
            'fibre' => 'required|integer|min:1|max:288',
            'etat' => 'required|in:occupe,libre,hs,joint',
            'destination' => 'nullable|string|max:160',
        ]);

        $eid = Tenant::entrepriseId();
        $objet = trim($data['objet_nom']);
        $fibre = (int) $data['fibre'];
        $tube = (int) $data['tube'];
        $eq = FtthEquipement::where('code', $objet)->first();
        $cableIn = !empty($data['cable_code']) ? trim($data['cable_code']) : ($eq?->cable_code ?: $objet);

        if ($data['etat'] === 'libre') {
            $existing = FtthRoutingFibre::where('objet_nom', $objet)->where('fibre_entrant', $fibre)->first();
            if ($existing) {
                $existing->update([
                    'action' => 'En attente',
                    'pbo_destination' => null,
                    'source' => 'console',
                ]);
            }
        } else {
            $action = match ($data['etat']) {
                'joint' => 'Joint',
                'hs' => 'HS',
                default => 'Splice',
            };
            $destDefault = match ($data['etat']) {
                'joint' => 'Joint de réparation actif',
                'hs' => 'Brin HS / Défectueux',
                default => 'Occupé (GFO)',
            };
            FtthRoutingFibre::updateOrCreate(
                [
                    'entreprise_id' => $eid,
                    'objet_nom' => $objet,
                    'fibre_entrant' => $fibre,
                ],
                [
                    'ville_zone' => $data['ville_zone'] ?? $eq?->ville_zone,
                    'sro_code' => $data['sro_code'] ?? $eq?->sro_code,
                    'cable_entrant' => $cableIn,
                    'tube_entrant' => $tube,
                    'action' => $action,
                    'cable_sortant' => $cableIn,
                    'tube_sortant' => $tube,
                    'fibre_sortant' => $fibre,
                    'pbo_destination' => !empty($data['destination']) ? trim($data['destination']) : $destDefault,
                    'source' => 'console_gfo',
                ]
            );
        }

        $this->bumpFtthCache();
        return $this->planBoite($objet);
    }

    /**
     * POST /api/v1/ftth/equipements/{id}/port
     * Gestion individuelle de chaque port SC/APC d'un PBO (Occupé, Libre, Défectueux/Sali).
     */
    public function majPortPbo(Request $request, int $id)
    {
        $eq = FtthEquipement::findOrFail($id);
        $data = $request->validate([
            'port' => 'required|integer|min:1|max:64',
            'etat' => 'required|in:occupe,libre,defectueux',
            'client' => 'nullable|string|max:140',
        ]);

        $portsTotal = max(1, (int) ($eq->ports_total ?: $eq->capacite ?: 8));
        $port = min($portsTotal, (int) $data['port']);
        $attrs = is_array($eq->attributes_json) ? $eq->attributes_json : [];
        $portsEtat = isset($attrs['ports_etat']) && is_array($attrs['ports_etat']) ? $attrs['ports_etat'] : [];

        // Initialiser à partir de l'ancien compteur ports_utilises si la carte individuelle est encore vide
        if (empty($portsEtat) && (int) $eq->ports_utilises > 0) {
            for ($p = 1; $p <= min($portsTotal, (int) $eq->ports_utilises); $p++) {
                $portsEtat[(string) $p] = ['etat' => 'occupe', 'client' => 'Abonné actif'];
            }
        }

        if ($data['etat'] === 'libre') {
            unset($portsEtat[(string) $port]);
        } else {
            $portsEtat[(string) $port] = [
                'etat' => $data['etat'],
                'client' => !empty($data['client']) ? trim($data['client']) : ($data['etat'] === 'defectueux' ? 'Port HS / Sali' : 'Abonné raccordé'),
                'updated_at' => now()->format('Y-m-d H:i'),
            ];
        }

        $nbOccupes = 0;
        foreach ($portsEtat as $info) {
            if (($info['etat'] ?? '') === 'occupe') {
                $nbOccupes++;
            }
        }

        $attrs['ports_etat'] = $portsEtat;
        $eq->attributes_json = $attrs;
        $eq->ports_total = $portsTotal;
        $eq->ports_utilises = $nbOccupes;
        $eq->save();

        $this->bumpFtthCache();

        return response()->json([
            'equipement' => $eq->fresh(),
            'ports_utilises' => $nbOccupes,
            'ports_total' => $portsTotal,
            'sature' => $nbOccupes >= $portsTotal,
        ]);
    }

    public function storeRouting(Request $request)
    {
        $data = $request->validate([
            'sro_code' => 'nullable|string|max:80',
            'olt_name' => 'nullable|string|max:100',
            'olt_carte' => 'nullable|string|max:40',
            'olt_port' => 'nullable|string|max:40',
            'splitter_name' => 'nullable|string|max:120',
            'splitter_output' => 'nullable|string|max:30',
            'cable_entrant' => 'required|string|max:140',
            'tube_entrant' => 'required|integer|min:1|max:24',
            'fibre_entrant' => 'required|integer|min:1|max:288',
            'action' => 'required|in:Splice,No Cut,En attente,Joint',
            'objet_nom' => 'required|string|max:140',
            'cable_sortant' => 'nullable|string|max:140',
            'tube_sortant' => 'nullable|integer|min:1|max:24',
            'fibre_sortant' => 'nullable|integer|min:1|max:288',
            'pbo_destination' => 'nullable|string|max:140',
        ]);

        $row = FtthRoutingFibre::create(array_merge($data, [
            'entreprise_id' => Tenant::entrepriseId(),
            'source' => 'console',
        ]));
        $this->bumpFtthCache();

        return response()->json($row, 201);
    }

    public function storeEquipement(Request $request)
    {
        $data = $request->validate([
            'ville_zone' => 'nullable|string|max:80',
            'type' => 'required|in:spc,pbo,pbi,poteau,point_difficulte,croix',
            'code' => 'required|string|max:140',
            'sro_code' => 'nullable|string|max:80',
            'trunk' => 'nullable|string|max:60',
            'capacite' => 'nullable|integer|min:0|max:576',
            'ports_total' => 'nullable|integer|min:0|max:64',
            'ports_utilises' => 'nullable|integer|min:0|max:64',
            'cable_code' => 'nullable|string|max:140',
            'fibre_range' => 'nullable|string|max:60',
            'pole_id' => 'nullable|string|max:100',
            'zi_code' => 'nullable|string|max:100',
            'latitude' => 'nullable|numeric|between:-90,90',
            'longitude' => 'nullable|numeric|between:-180,180',
            'statut' => 'nullable|string|max:40',
            'attributes_json' => 'nullable|array',
            'source' => 'nullable|in:console,terrain_apk,import_gpkg',
        ]);

        $eq = FtthEquipement::updateOrCreate(
            [
                'entreprise_id' => Tenant::entrepriseId(),
                'type' => $data['type'],
                'code' => trim($data['code']),
            ],
            array_merge($data, [
                'entreprise_id' => Tenant::entrepriseId(),
                'source' => $data['source'] ?? 'console',
                'created_by_compte_id' => Tenant::compte()?->id,
            ])
        );

        $this->bumpFtthCache();

        return response()->json($eq, 201);
    }

    public function updateEquipement(Request $request, int $id)
    {
        $eq = FtthEquipement::findOrFail($id);
        $data = $request->validate([
            'sro_code' => 'sometimes|nullable|string|max:80',
            'trunk' => 'sometimes|nullable|string|max:60',
            'capacite' => 'sometimes|integer|min:0|max:576',
            'ports_total' => 'sometimes|integer|min:0|max:64',
            'ports_utilises' => 'sometimes|integer|min:0|max:64',
            'cable_code' => 'sometimes|nullable|string|max:140',
            'fibre_range' => 'sometimes|nullable|string|max:60',
            'pole_id' => 'sometimes|nullable|string|max:100',
            'zi_code' => 'sometimes|nullable|string|max:100',
            'latitude' => 'sometimes|nullable|numeric|between:-90,90',
            'longitude' => 'sometimes|nullable|numeric|between:-180,180',
            'statut' => 'sometimes|string|max:40',
            'attributes_json' => 'sometimes|array',
        ]);
        $eq->update($data);
        $eq->refresh();
        $this->bumpFtthCache();

        // Contrôle Zone d'Influence (ZI) si déplacement GPS d'un PBO/PBI
        $horsZi = null;
        if (in_array($eq->type, ['pbo', 'pbi'], true) && $eq->zi_code && $eq->latitude && $eq->longitude) {
            $zi = FtthZone::where('type', 'zi')->where('code', $eq->zi_code)->first();
            if ($zi && $zi->geometrie_json) {
                $poly = json_decode($zi->geometrie_json, true);
                if (is_array($poly) && count($poly) >= 3) {
                    $horsZi = !$this->pointInPolygon((float) $eq->latitude, (float) $eq->longitude, $poly);
                }
            }
        }

        return response()->json([
            'equipement' => $eq,
            'hors_zi' => $horsZi,
        ]);
    }

    private function pointInPolygon(float $lat, float $lng, array $polygon): bool
    {
        $inside = false;
        $n = count($polygon);
        for ($i = 0, $j = $n - 1; $i < $n; $j = $i++) {
            $yi = (float) ($polygon[$i][0] ?? 0);
            $xi = (float) ($polygon[$i][1] ?? 0);
            $yj = (float) ($polygon[$j][0] ?? 0);
            $xj = (float) ($polygon[$j][1] ?? 0);
            $intersect = (($yi > $lat) !== ($yj > $lat))
                && ($lng < ($xj - $xi) * ($lat - $yi) / (($yj - $yi) ?: 1e-12) + $xi);
            if ($intersect) {
                $inside = !$inside;
            }
        }
        return $inside;
    }

    public function storeCable(Request $request)
    {
        $data = $request->validate([
            'ville_zone' => 'nullable|string|max:80',
            'code_cable' => 'required|string|max:140',
            'sro_code' => 'nullable|string|max:80',
            'trunk' => 'nullable|string|max:60',
            'fonction' => 'nullable|in:TRANSPORT,TRUNK,DISTRIBUTION',
            'capacite' => 'nullable|integer|min:1|max:576',
            'longueur_m' => 'nullable|numeric|min:0',
            'marqueur_debut' => 'nullable|string|max:60',
            'marqueur_fin' => 'nullable|string|max:60',
            'statut' => 'nullable|string|max:40',
            'commentaires' => 'nullable|string|max:1000',
            'geometrie_json' => 'nullable|string',
            'source' => 'nullable|in:console,terrain_apk,import_gpkg',
        ]);

        $cable = FtthCable::updateOrCreate(
            [
                'entreprise_id' => Tenant::entrepriseId(),
                'code_cable' => trim($data['code_cable']),
            ],
            array_merge($data, [
                'entreprise_id' => Tenant::entrepriseId(),
                'fonction' => $data['fonction'] ?? 'DISTRIBUTION',
                'capacite' => $data['capacite'] ?? 12,
                'source' => $data['source'] ?? 'console',
                'created_by_compte_id' => Tenant::compte()?->id,
            ])
        );

        $this->bumpFtthCache();

        return response()->json($cable, 201);
    }

    public function importGpkg(Request $request, FtthImportService $importer)
    {
        $request->validate([
            'fichier' => 'required|file|max:102400',
            'inclure_poteaux' => 'nullable|boolean',
        ]);

        @set_time_limit(180);
        $file = $request->file('fichier');
        $stats = $importer->importGpkg(
            $file->getRealPath(),
            Tenant::entrepriseId(),
            Tenant::compte()?->id,
            $request->boolean('inclure_poteaux', false)
        );

        return response()->json([
            'message' => 'Import GeoPackage terminé avec succès.',
            'stats' => $stats,
        ]);
    }

    public function importRoutingXlsx(Request $request, FtthImportService $importer)
    {
        $request->validate([
            'fichier' => 'required|file|max:51200',
        ]);

        @set_time_limit(180);
        $file = $request->file('fichier');
        $stats = $importer->importRoutingXlsx($file->getRealPath(), Tenant::entrepriseId());

        return response()->json([
            'message' => 'Import Table de Routage Excel terminé avec succès.',
            'stats' => $stats,
        ]);
    }

    public function importRotImages(Request $request)
    {
        $request->validate([
            'fichiers' => 'required|array|min:1',
            'fichiers.*' => 'file|mimes:jpg,jpeg,png,webp|max:10240',
        ]);

        $entrepriseId = Tenant::entrepriseId();
        $destDir = storage_path("app/public/ftth/rot/{$entrepriseId}");
        if (!is_dir($destDir)) {
            @mkdir($destDir, 0775, true);
        }

        $linked = 0;
        $uploaded = 0;
        foreach ($request->file('fichiers') as $file) {
            $origName = $file->getClientOriginalName();
            $code = pathinfo($origName, PATHINFO_FILENAME);
            $safeBase = preg_replace('/[^a-zA-Z0-9._-]/', '_', $code);
            $savedName = \App\Support\ImageOptimizer::saveOptimized($file, $destDir, $safeBase, 1800, 82);
            $publicPath = "/storage/ftth/rot/{$entrepriseId}/{$savedName}";
            $uploaded++;

            $updated = FtthEquipement::where('code', $code)->update(['rot_image_path' => $publicPath]);
            if ($updated > 0) {
                $linked += $updated;
            }
        }

        return response()->json([
            'message' => "{$uploaded} image(s) RoT importée(s), {$linked} boîte(s) associée(s).",
            'uploaded' => $uploaded,
            'linked' => $linked,
        ]);
    }

    public function tickets(Request $request)
    {
        $compte = Tenant::compte();
        $query = FtthTicketMaintenance::with(['prestataire:id,nom,identifiant', 'technicien:id,nom,identifiant', 'createur:id,nom'])
            ->orderByDesc('created_at');

        if ($compte && $compte->role === 'prestataire') {
            $query->where('prestataire_compte_id', $compte->id);
        } elseif ($compte && $compte->role === 'technicien') {
            $query->where('technicien_compte_id', $compte->id);
        }

        if ($statut = $request->query('statut')) {
            $query->where('statut', $statut);
        }
        if ($sro = $request->query('sro')) {
            $query->where('sro_code', $sro);
        }
        if ($prestataireId = $request->query('prestataire_id')) {
            $query->where('prestataire_compte_id', (int) $prestataireId);
        }

        return response()->json($query->limit(200)->get());
    }

    public function storeTicket(Request $request)
    {
        $data = $request->validate([
            'ville_zone' => 'nullable|string|max:80',
            'sro_code' => 'nullable|string|max:80',
            'element_type' => 'required|in:cable,spc,pbo,poteau,autre',
            'element_id' => 'nullable|integer',
            'element_code' => 'nullable|string|max:140',
            'tube_assigne' => 'nullable|integer|min:1|max:24',
            'fibre_assignee' => 'nullable|integer|min:1|max:288',
            'port_assigne' => 'nullable|integer|min:1|max:64',
            'priorite' => 'nullable|in:critique,haute,normale',
            'cause' => 'required|in:cable_brule,cable_coupe,cable_vandalise,pbo_sature,poteau_endommage,defaut_soudure,densification,autre',
            'titre' => 'required|string|max:200',
            'description' => 'nullable|string|max:2000',
            'latitude' => 'nullable|numeric|between:-90,90',
            'longitude' => 'nullable|numeric|between:-180,180',
            'distance_otdr_m' => 'nullable|numeric|min:0|max:100000',
            'poteau_proche_code' => 'nullable|string|max:100',
            'prestataire_compte_id' => 'nullable|integer',
            'mode_materiel' => 'nullable|in:stock_tampon,requisition',
        ]);

        $params = $this->getParametres();
        $entrepriseId = Tenant::entrepriseId();
        $compte = Tenant::compte();

        // Vérification automatique de garantie sur le même élément
        $parentGarantie = null;
        if (!empty($data['element_code'])) {
            $parentGarantie = FtthTicketMaintenance::where('element_code', $data['element_code'])
                ->where('statut', 'cloture')
                ->whereDate('garantie_jusqu_au', '>=', now()->toDateString())
                ->orderByDesc('cloture_at')
                ->first();
        }

        $seq = FtthTicketMaintenance::count() + 1;
        $ref = sprintf('MNT-%s-%04d', now()->format('Y'), $seq);

        $ticket = FtthTicketMaintenance::create([
            'entreprise_id' => $entrepriseId,
            'ville_zone' => $data['ville_zone'] ?? null,
            'reference' => $ref,
            'sro_code' => $data['sro_code'] ?? null,
            'element_type' => $data['element_type'],
            'element_id' => $data['element_id'] ?? null,
            'element_code' => $data['element_code'] ?? null,
            'tube_assigne' => $data['tube_assigne'] ?? null,
            'fibre_assignee' => $data['fibre_assignee'] ?? null,
            'port_assigne' => $data['port_assigne'] ?? null,
            'brin_valide_gfo' => true,
            'priorite' => $data['priorite'] ?? 'haute',
            'statut' => !empty($data['prestataire_compte_id']) ? 'assigne' : 'ouvert',
            'cause' => $data['cause'],
            'titre' => $data['titre'],
            'description' => $data['description'] ?? null,
            'latitude' => $data['latitude'] ?? null,
            'longitude' => $data['longitude'] ?? null,
            'distance_otdr_m' => $data['distance_otdr_m'] ?? null,
            'poteau_proche_code' => $data['poteau_proche_code'] ?? null,
            'cree_par_compte_id' => $compte?->id,
            'prestataire_compte_id' => $data['prestataire_compte_id'] ?? ($parentGarantie?->prestataire_compte_id),
            'mode_materiel' => $data['mode_materiel'] ?? $params->mode_materiel_defaut,
            'est_sous_garantie' => $parentGarantie !== null,
            'ticket_garantie_parent_id' => $parentGarantie?->id,
            'garantie_jours' => $params->garantie_jours_defaut,
        ]);

        $this->bumpFtthCache();

        if ($ticket->prestataire_compte_id || $ticket->technicien_compte_id) {
            $this->notifierAssignationTicket($ticket, $ticket->prestataire_compte_id, $ticket->technicien_compte_id);
        }

        return response()->json($ticket->load(['prestataire:id,nom', 'technicien:id,nom']), 201);
    }

    public function updateTicket(Request $request, int $id)
    {
        $ticket = FtthTicketMaintenance::findOrFail($id);
        $compte = Tenant::compte();

        if ($compte && $compte->role === 'prestataire' && (int) $ticket->prestataire_compte_id !== (int) $compte->id) {
            return response()->json(['message' => 'Ticket non assigné à ce prestataire.'], 403);
        }

        $data = $request->validate([
            'statut' => 'sometimes|in:ouvert,assigne,en_route,sur_place,diagnostique,repare,cloture,rejete',
            'priorite' => 'sometimes|in:critique,haute,normale',
            'cause' => 'sometimes|in:cable_brule,cable_coupe,cable_vandalise,pbo_sature,poteau_endommage,defaut_soudure,densification,autre',
            'prestataire_compte_id' => 'sometimes|nullable|integer',
            'technicien_compte_id' => 'sometimes|nullable|integer',
            'diagnostic' => 'sometimes|nullable|string|max:2000',
            'travaux_effectues' => 'sometimes|nullable|string|max:2000',
            'materiel_consomme_json' => 'sometimes|array',
            'requisition_statut' => 'sometimes|in:aucune,demandee,validee,livree,refusee',
            'garantie_jours' => 'sometimes|integer|min:7|max:365',
            'tube_assigne' => 'sometimes|nullable|integer|min:1|max:24',
            'fibre_assignee' => 'sometimes|nullable|integer|min:1|max:288',
            'tube_reel' => 'sometimes|nullable|integer|min:1|max:24',
            'fibre_reelle' => 'sometimes|nullable|integer|min:1|max:288',
            'motif_changement_brin' => 'sometimes|nullable|string|max:500',
            'brin_valide_gfo' => 'sometimes|boolean',
        ]);

        // Gestion double contrôle du brin de soudure (GFO vs changement terrain Prestataire)
        $estGfoOuAdmin = $compte && in_array($compte->role, ['super_admin', 'admin', 'gfo'], true);
        $aModifieBrinTerrain = (array_key_exists('fibre_reelle', $data) && $data['fibre_reelle'] !== null)
            || (array_key_exists('tube_reel', $data) && $data['tube_reel'] !== null);

        if ($aModifieBrinTerrain && !$estGfoOuAdmin) {
            if (empty(trim((string) ($data['motif_changement_brin'] ?? $ticket->motif_changement_brin ?? '')))) {
                return response()->json([
                    'message' => 'Un motif est obligatoire lorsque le prestataire modifie le brin de soudure sur le terrain.',
                ], 422);
            }
            $data['brin_change_par_compte_id'] = $compte?->id;
            $data['brin_valide_gfo'] = false;
        } elseif ($estGfoOuAdmin && !empty($data['brin_valide_gfo'])) {
            $data['brin_valide_gfo'] = true;
        }

        $ancienPrestataireId = $ticket->prestataire_compte_id;
        $ancienTechnicienId = $ticket->technicien_compte_id;
        $ancienStatut = $ticket->statut;
        $nouveauStatut = $data['statut'] ?? $ancienStatut;

        if ($nouveauStatut === 'en_route' && !$ticket->debut_route_at) {
            $data['debut_route_at'] = now();
        }
        if ($nouveauStatut === 'sur_place' && !$ticket->arrivee_site_at) {
            $data['arrivee_site_at'] = now();
        }
        if ($nouveauStatut === 'repare' && !$ticket->repare_at) {
            $data['repare_at'] = now();
        }

        if ($nouveauStatut === 'cloture' && $ancienStatut !== 'cloture') {
            if ($ticket->cause === 'densification' && empty($ticket->photo_jarretierage_sro)) {
                return response()->json([
                    'message' => 'La photo obligatoire du jarretiérage au SRO doit être jointe avant de clôturer un ticket de densification PBO.',
                ], 422);
            }
            $jours = (int) ($data['garantie_jours'] ?? $ticket->garantie_jours ?? 60);
            $data['cloture_at'] = now();
            $data['valide_par_compte_id'] = $compte?->id;
            $data['garantie_jusqu_au'] = now()->addDays($jours)->toDateString();

            // Incrémenter le compteur de pannes de l'élément pour l'alerte pannes récurrentes
            if ($ticket->element_type === 'cable' && $ticket->element_code) {
                FtthCable::where('code_cable', $ticket->element_code)->increment('nb_pannes');
            } elseif ($ticket->element_code) {
                FtthEquipement::where('code', $ticket->element_code)->increment('nb_pannes');
            }

            // Décrémenter automatiquement le stock tampon pour tout article non encore déduit en direct
            $materiels = $data['materiel_consomme_json'] ?? $ticket->materiel_consomme_json ?? [];
            if ($ticket->mode_materiel === 'stock_tampon' && is_array($materiels)) {
                foreach ($materiels as &$m) {
                    if (!empty($m['deduit_stock'])) {
                        continue;
                    }
                    $codeArt = trim((string) ($m['code_article'] ?? $m['article_code'] ?? $m['code'] ?? ''));
                    $qte = (float) ($m['quantite'] ?? 0);
                    if ($codeArt === '' || $qte <= 0) {
                        continue;
                    }
                    $qStock = FtthStockTampon::where('article_code', $codeArt);
                    if ($ticket->prestataire_compte_id) {
                        $qStock->where('prestataire_compte_id', $ticket->prestataire_compte_id);
                    }
                    $ligne = $qStock->orderByDesc('quantite_restante')->first();
                    if ($ligne) {
                        $ligne->quantite_consommee += $qte;
                        $ligne->quantite_restante = max(0, $ligne->quantite_dotee - $ligne->quantite_consommee);
                        $ligne->save();
                        $m['deduit_stock'] = true;
                        $m['stock_id'] = $ligne->id;
                    }
                }
                unset($m);
                $data['materiel_consomme_json'] = $materiels;
            }
        }

        $ticket->update($data);

        // Si un prestataire ou un technicien vient d'être assigné/changé, le notifier immédiatement
        $nouvPrest = (!empty($ticket->prestataire_compte_id) && (int) $ticket->prestataire_compte_id !== (int) $ancienPrestataireId)
            ? (int) $ticket->prestataire_compte_id
            : null;
        $nouvTech = (!empty($ticket->technicien_compte_id) && (int) $ticket->technicien_compte_id !== (int) $ancienTechnicienId)
            ? (int) $ticket->technicien_compte_id
            : null;
        if ($nouvPrest || $nouvTech) {
            $this->notifierAssignationTicket($ticket, $nouvPrest, $nouvTech);
        }

        // Si GFO clôture un ticket issu d'une escalade MOONA, résoudre automatiquement le ticket SAV MOONA + suivi abonné
        if ($nouveauStatut === 'cloture' && $ancienStatut !== 'cloture') {
            DB::table('moona_tickets_sav')
                ->where('ticket_gfo_id', $ticket->id)
                ->update(['statut' => 'resolu', 'resolu_at' => now(), 'updated_at' => now()]);
        }

        // Si le ticket est clôturé ou le brin terrain validé par GFO, synchroniser automatiquement la table de routage optique
        $brinFinalFibre = $ticket->fibre_reelle ?: $ticket->fibre_assignee;
        $brinFinalTube = $ticket->tube_reel ?: $ticket->tube_assigne ?: ($brinFinalFibre ? (int) ceil($brinFinalFibre / 12) : null);
        if (
            $brinFinalFibre && $ticket->element_code
            && (($nouveauStatut === 'cloture' && $ancienStatut !== 'cloture') || ($estGfoOuAdmin && !empty($data['brin_valide_gfo'])))
        ) {
            $eqCible = FtthEquipement::where('code', $ticket->element_code)->first();
            $cableRef = $eqCible?->cable_code ?: $ticket->element_code;
            FtthRoutingFibre::updateOrCreate(
                [
                    'entreprise_id' => Tenant::entrepriseId(),
                    'objet_nom' => $ticket->element_code,
                    'fibre_entrant' => (int) $brinFinalFibre,
                ],
                [
                    'ville_zone' => $ticket->ville_zone ?: $eqCible?->ville_zone,
                    'sro_code' => $ticket->sro_code ?: $eqCible?->sro_code,
                    'cable_entrant' => $cableRef,
                    'tube_entrant' => (int) $brinFinalTube,
                    'action' => $ticket->element_type === 'cable' ? 'Joint' : 'Splice',
                    'cable_sortant' => $cableRef,
                    'tube_sortant' => (int) $brinFinalTube,
                    'fibre_sortant' => (int) $brinFinalFibre,
                    'pbo_destination' => "Occupé · Ticket {$ticket->reference}" . ($ticket->motif_changement_brin ? " (Modifié terrain)" : ''),
                    'source' => 'ticket_valide',
                ]
            );
        }

        // Si le ticket sur PBO avec port_assigne est clôturé, marquer ce port PBO comme occupé
        if ($nouveauStatut === 'cloture' && $ancienStatut !== 'cloture' && $ticket->element_type === 'pbo' && $ticket->element_code && $ticket->port_assigne) {
            $pboEq = FtthEquipement::where('code', $ticket->element_code)->first();
            if ($pboEq) {
                $attrs = is_array($pboEq->attributes_json) ? $pboEq->attributes_json : [];
                $portsEtat = isset($attrs['ports_etat']) && is_array($attrs['ports_etat']) ? $attrs['ports_etat'] : [];
                $portsTotal = max(1, (int) ($pboEq->ports_total ?: $pboEq->capacite ?: 8));
                if (empty($portsEtat) && (int) $pboEq->ports_utilises > 0) {
                    for ($p = 1; $p <= min($portsTotal, (int) $pboEq->ports_utilises); $p++) {
                        $portsEtat[(string) $p] = ['etat' => 'occupe', 'client' => 'Abonné actif'];
                    }
                }
                $portsEtat[(string) min($portsTotal, (int) $ticket->port_assigne)] = [
                    'etat' => 'occupe',
                    'client' => "Ticket {$ticket->reference}",
                    'updated_at' => now()->format('Y-m-d H:i'),
                ];
                $nbOcc = count(array_filter($portsEtat, fn ($x) => ($x['etat'] ?? '') === 'occupe'));
                $attrs['ports_etat'] = $portsEtat;
                $pboEq->update(['attributes_json' => $attrs, 'ports_utilises' => $nbOcc]);
            }
        }

        $this->bumpFtthCache();

        return response()->json($ticket->fresh()->load(['prestataire:id,nom', 'technicien:id,nom']));
    }

    public function consommerStockTicket(Request $request, int $id)
    {
        $ticket = FtthTicketMaintenance::findOrFail($id);
        $compte = Tenant::compte();
        if ($compte && $compte->role === 'prestataire' && (int) $ticket->prestataire_compte_id !== (int) $compte->id) {
            return response()->json(['message' => 'Ticket non assigné à ce prestataire.'], 403);
        }

        $data = $request->validate([
            'stock_id' => 'required|integer',
            'quantite' => 'required|numeric|min:0.01',
        ]);

        $ligne = FtthStockTampon::findOrFail((int) $data['stock_id']);
        $qte = round((float) $data['quantite'], 2);

        if ($qte > (float) $ligne->quantite_restante) {
            return response()->json([
                'message' => "Stock insuffisant pour {$ligne->article_nom} (disponible : {$ligne->quantite_restante} {$ligne->unite}).",
            ], 422);
        }

        $ligne->quantite_consommee = round((float) $ligne->quantite_consommee + $qte, 2);
        $ligne->quantite_restante = max(0, round((float) $ligne->quantite_dotee - (float) $ligne->quantite_consommee, 2));
        $ligne->save();

        $mats = is_array($ticket->materiel_consomme_json) ? $ticket->materiel_consomme_json : [];
        $mats[] = [
            'uid' => uniqid('mat_'),
            'stock_id' => $ligne->id,
            'code_article' => $ligne->article_code,
            'article' => $ligne->article_nom,
            'quantite' => $qte,
            'unite' => $ligne->unite ?: 'u',
            'deduit_stock' => true,
            'date' => now()->format('Y-m-d H:i'),
        ];
        $ticket->materiel_consomme_json = $mats;
        $ticket->save();

        $this->bumpFtthCache();

        return response()->json([
            'ticket' => $ticket->fresh()->load(['prestataire:id,nom', 'technicien:id,nom']),
            'stock_item' => $ligne->fresh()->load('prestataire:id,nom'),
        ]);
    }

    public function retirerStockTicket(Request $request, int $id, string $uid)
    {
        $ticket = FtthTicketMaintenance::findOrFail($id);
        $compte = Tenant::compte();
        if ($compte && $compte->role === 'prestataire' && (int) $ticket->prestataire_compte_id !== (int) $compte->id) {
            return response()->json(['message' => 'Ticket non assigné à ce prestataire.'], 403);
        }

        $mats = is_array($ticket->materiel_consomme_json) ? $ticket->materiel_consomme_json : [];
        $kept = [];
        foreach ($mats as $idx => $m) {
            $matchUid = ($m['uid'] ?? (string) $idx) === $uid;
            if ($matchUid) {
                if (!empty($m['deduit_stock']) && !empty($m['stock_id'])) {
                    $ligne = FtthStockTampon::find((int) $m['stock_id']);
                    if ($ligne) {
                        $qte = (float) ($m['quantite'] ?? 0);
                        $ligne->quantite_consommee = max(0, round((float) $ligne->quantite_consommee - $qte, 2));
                        $ligne->quantite_restante = max(0, round((float) $ligne->quantite_dotee - (float) $ligne->quantite_consommee, 2));
                        $ligne->save();
                    }
                }
                continue;
            }
            $kept[] = $m;
        }

        $ticket->materiel_consomme_json = $kept;
        $ticket->save();
        $this->bumpFtthCache();

        return response()->json([
            'ticket' => $ticket->fresh()->load(['prestataire:id,nom', 'technicien:id,nom']),
        ]);
    }

    public function uploadTicketPhoto(Request $request, int $id)
    {
        $ticket = FtthTicketMaintenance::findOrFail($id);
        $request->validate([
            'type' => 'required|in:avant,apres,plan_soudure,jarretierage_sro',
            'photo' => 'required|file|max:15360',
        ]);

        $entrepriseId = Tenant::entrepriseId() ?: $ticket->entreprise_id;
        $file = $request->file('photo');
        $type = $request->input('type');
        $baseName = $type . '_' . time() . '_' . rand(100, 999);

        // 1. Optimiser l'image dans le dossier temporaire système (toujours accessible en écriture)
        $tmpDir = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'chaptech_ftth_photos';
        if (!is_dir($tmpDir)) {
            @mkdir($tmpDir, 0777, true);
        }
        $name = \App\Support\ImageOptimizer::saveOptimized($file, $tmpDir, $baseName, 1600, 78);
        $optimizedPath = $tmpDir . DIRECTORY_SEPARATOR . $name;
        $mime = str_ends_with(strtolower($name), '.webp') ? 'image/webp' : 'image/jpeg';

        // 2. Priorité CDN Cloudflare R2 (ultra-rapide, zéro souci de droits disque Docker) + fallback stockage local
        $url = null;
        if (is_file($optimizedPath)) {
            $binary = @file_get_contents($optimizedPath);
            if ($binary !== false && strlen($binary) > 0) {
                $r2Key = "ftth/tickets/{$entrepriseId}/{$ticket->id}/{$name}";
                $url = \App\Services\CloudflareR2::upload($r2Key, $binary, $mime);
            }
        }

        if (!$url) {
            $dir = storage_path("app/public/ftth/tickets/{$entrepriseId}/{$ticket->id}");
            if (!is_dir($dir)) {
                @mkdir($dir, 0777, true);
            }
            $destLocal = $dir . DIRECTORY_SEPARATOR . $name;
            if (is_file($optimizedPath) && @copy($optimizedPath, $destLocal)) {
                @chmod($destLocal, 0664);
                $url = "/storage/ftth/tickets/{$entrepriseId}/{$ticket->id}/{$name}";
            } else {
                @unlink($optimizedPath);
                return response()->json(['message' => 'Stockage photo indisponible sur le serveur.'], 500);
            }
        }
        @unlink($optimizedPath);

        if ($type === 'avant') {
            $arr = array_values(array_filter($ticket->photos_avant_json ?? [], fn ($u) => is_string($u) && $u !== ''));
            $arr[] = $url;
            $ticket->photos_avant_json = $arr;
        } elseif ($type === 'apres') {
            $arr = array_values(array_filter($ticket->photos_apres_json ?? [], fn ($u) => is_string($u) && $u !== ''));
            $arr[] = $url;
            $ticket->photos_apres_json = $arr;
        } elseif ($type === 'plan_soudure') {
            $ticket->photo_plan_soudure = $url;
        } elseif ($type === 'jarretierage_sro') {
            $ticket->photo_jarretierage_sro = $url;
        }
        $ticket->save();
        $this->bumpFtthCache();

        return response()->json([
            'url' => $url,
            'ticket' => $ticket->fresh()->load(['prestataire:id,nom', 'technicien:id,nom']),
        ], 201);
    }

    public function ajouterJoint(Request $request, int $ticketId)
    {
        $ticket = FtthTicketMaintenance::findOrFail($ticketId);
        $data = $request->validate([
            'ville_zone' => 'nullable|string|max:80',
            'code_cable' => 'required|string|max:140',
            'latitude' => 'nullable|numeric|between:-90,90',
            'longitude' => 'nullable|numeric|between:-180,180',
            'marqueur_cable' => 'nullable|string|max:60',
            'longueur_remplacee_m' => 'nullable|numeric|min:0',
            'notes' => 'nullable|string|max:1000',
        ]);

        $cable = FtthCable::where('code_cable', $data['code_cable'])->first();
        $num = FtthJoint::where('code_cable', $data['code_cable'])->count() + 1;
        $codeJoint = sprintf('JNT-%s-%02d', $data['code_cable'], $num);

        $params = $this->getParametres();
        $joint = FtthJoint::create([
            'entreprise_id' => Tenant::entrepriseId(),
            'cable_id' => $cable?->id,
            'code_cable' => $data['code_cable'],
            'ticket_id' => $ticket->id,
            'code_joint' => $codeJoint,
            'latitude' => $data['latitude'] ?? $ticket->latitude,
            'longitude' => $data['longitude'] ?? $ticket->longitude,
            'marqueur_cable' => $data['marqueur_cable'] ?? null,
            'longueur_remplacee_m' => $data['longueur_remplacee_m'] ?? 0,
            'cause' => $ticket->cause,
            'pose_par_compte_id' => Tenant::compte()?->id,
            'prestataire_compte_id' => $ticket->prestataire_compte_id,
            'pose_le' => now(),
            'garantie_jusqu_au' => now()->addDays($ticket->garantie_jours ?: $params->garantie_jours_defaut)->toDateString(),
            'notes' => $data['notes'] ?? null,
        ]);

        if ($cable) {
            $cable->increment('nb_joints');
            $cable->refresh();
        }

        $this->bumpFtthCache();

        return response()->json([
            'joint' => $joint,
            'cable_nb_joints' => $cable?->nb_joints ?? $num,
            'alerte_multi_joints' => ($cable?->nb_joints ?? $num) >= $params->seuil_alerte_joints,
        ], 201);
    }

    public function stockTampon(Request $request)
    {
        $compte = Tenant::compte();
        $mois = $request->query('mois');

        $query = FtthStockTampon::with('prestataire:id,nom,identifiant')
            ->when($mois, fn ($q) => $q->where('periode_mois', $mois), fn ($q) => $q->where(function ($sub) {
                $sub->where('quantite_restante', '>', 0)->orWhere('periode_mois', now()->format('Y-m'));
            }))
            ->orderBy('prestataire_compte_id')
            ->orderBy('article_nom');

        if ($compte && $compte->role === 'prestataire') {
            $query->where('prestataire_compte_id', $compte->id);
        } elseif ($compte && $compte->role === 'technicien' && $compte->prestataire_compte_id) {
            $query->where('prestataire_compte_id', $compte->prestataire_compte_id);
        } elseif ($pId = $request->query('prestataire_id')) {
            $query->where('prestataire_compte_id', (int) $pId);
        }

        return response()->json([
            'periode_mois' => $mois ?: now()->format('Y-m'),
            'lignes' => $query->get(),
        ]);
    }

    public function doterStockTampon(Request $request)
    {
        $data = $request->validate([
            'prestataire_compte_id' => 'required|integer',
            'article_code' => 'required|string|max:80',
            'article_nom' => 'required|string|max:180',
            'unite' => 'nullable|string|max:30',
            'quantite' => 'required|numeric|min:0.1',
            'seuil_alerte' => 'nullable|numeric|min:0',
            'periode_mois' => 'nullable|string|size:7',
        ]);

        $mois = $data['periode_mois'] ?? now()->format('Y-m');
        $ligne = FtthStockTampon::firstOrNew([
            'entreprise_id' => Tenant::entrepriseId(),
            'prestataire_compte_id' => (int) $data['prestataire_compte_id'],
            'article_code' => trim($data['article_code']),
            'periode_mois' => $mois,
        ]);

        $ligne->article_nom = trim($data['article_nom']);
        $ligne->unite = $data['unite'] ?? 'u';
        $ligne->quantite_dotee = ($ligne->quantite_dotee ?? 0) + (float) $data['quantite'];
        $ligne->quantite_consommee = $ligne->quantite_consommee ?? 0;
        $ligne->quantite_restante = max(0, $ligne->quantite_dotee - $ligne->quantite_consommee);
        $ligne->seuil_alerte = (float) ($data['seuil_alerte'] ?? 2);
        $ligne->updated_by_compte_id = Tenant::compte()?->id;
        $ligne->save();

        return response()->json($ligne->load('prestataire:id,nom'), 201);
    }

    public function storeVilleZone(Request $request)
    {
        $data = $request->validate([
            'nom' => 'required|string|max:80',
            'latitude' => 'nullable|numeric|between:-90,90',
            'longitude' => 'nullable|numeric|between:-180,180',
        ]);
        $nom = trim($data['nom']);
        $zone = FtthZone::updateOrCreate(
            [
                'entreprise_id' => Tenant::entrepriseId(),
                'type' => 'nro',
                'code' => strtoupper($nom),
            ],
            [
                'ville_zone' => $nom,
                'nom' => $nom,
                'valide' => true,
                'latitude' => $data['latitude'] ?? null,
                'longitude' => $data['longitude'] ?? null,
                'source' => 'console',
            ]
        );
        $this->bumpFtthCache();
        return response()->json($zone, 201);
    }

    public function autoGenererRouting(Request $request)
    {
        $data = $request->validate([
            'objet_nom' => 'required|string|max:140',
            'cable_entrant' => 'required|string|max:140',
            'capacite' => 'required|in:12,24,48,144',
            'ville_zone' => 'nullable|string|max:80',
            'sro_code' => 'nullable|string|max:80',
        ]);
        $entrepriseId = Tenant::entrepriseId();
        $now = now()->toDateTimeString();
        $capa = (int) $data['capacite'];
        $batch = [];
        for ($f = 1; $f <= $capa; $f++) {
            $tube = (int) ceil($f / 12);
            $batch[] = [
                'entreprise_id' => $entrepriseId,
                'ville_zone' => $data['ville_zone'] ?? null,
                'sro_code' => $data['sro_code'] ?? null,
                'projet' => 'FTTH',
                'cable_entrant' => trim($data['cable_entrant']),
                'tube_entrant' => $tube,
                'fibre_entrant' => $f,
                'action' => 'En attente',
                'objet_nom' => trim($data['objet_nom']),
                'cable_sortant' => trim($data['cable_entrant']),
                'tube_sortant' => $tube,
                'fibre_sortant' => $f,
                'pbo_destination' => null,
                'ordre_saut' => 1,
                'source' => 'studio_auto',
                'created_at' => $now,
                'updated_at' => $now,
            ];
        }
        FtthRoutingFibre::where('objet_nom', trim($data['objet_nom']))->delete();
        DB::table('ftth_routing_fibres')->insert($batch);
        $this->bumpFtthCache();
        return response()->json(['message' => "{$capa} fibres générées automatiquement pour {$data['objet_nom']}."], 201);
    }

    public function exportCablesCsv()
    {
        $cables = FtthCable::orderBy('sro_code')->orderBy('code_cable')->get();
        $lines = ["ID CABLE;SRO;TRUNK;Fonction;Capacite;Longueur_m;Marqueur_Debut;Marqueur_Fin;Statut;Nb_Joints;Nb_Pannes;Source"];
        foreach ($cables as $c) {
            $lines[] = implode(';', [
                $c->code_cable,
                $c->sro_code,
                $c->trunk,
                $c->fonction,
                $c->capacite,
                $c->longueur_m,
                $c->marqueur_debut,
                $c->marqueur_fin,
                $c->statut,
                $c->nb_joints,
                $c->nb_pannes,
                $c->source,
            ]);
        }

        return response(implode("\n", $lines), 200, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="reseau_ftth_cables.csv"',
        ]);
    }

    public function storeZone(Request $request)
    {
        $data = $request->validate([
            'ville_zone' => 'nullable|string|max:80',
            'type' => 'required|in:nro,sro,zi',
            'code' => 'required|string|max:100',
            'nom' => 'nullable|string|max:160',
            'parent_code' => 'nullable|string|max:100',
            'nb_el_zone' => 'nullable|integer|min:0',
            'latitude' => 'nullable|numeric|between:-90,90',
            'longitude' => 'nullable|numeric|between:-180,180',
            'geometrie_json' => 'nullable|string',
        ]);

        $zone = FtthZone::updateOrCreate(
            [
                'entreprise_id' => Tenant::entrepriseId(),
                'type' => $data['type'],
                'code' => trim($data['code']),
            ],
            array_merge($data, [
                'entreprise_id' => Tenant::entrepriseId(),
                'nom' => $data['nom'] ?? trim($data['code']),
                'valide' => true,
                'source' => 'studio_carte',
            ])
        );

        $this->bumpFtthCache();
        return response()->json($zone, 201);
    }

    public function exportRoutingCsv(Request $request)
    {
        $ville = trim((string) $request->query('ville_zone', ''));
        $sro = trim((string) $request->query('sro', ''));
        $rows = FtthRoutingFibre::query()
            ->when($ville !== '', fn ($q) => $q->where('ville_zone', $ville))
            ->when($sro !== '', fn ($q) => $q->where('sro_code', $sro))
            ->orderBy('sro_code')
            ->orderBy('objet_nom')
            ->orderBy('tube_entrant')
            ->orderBy('fibre_entrant')
            ->limit(15000)
            ->get();

        $lines = ["\xEF\xBB\xBFVille;SRO;OLT;Carte;Port;Splitter;Sortie;Cable_Entrant;Tube_In;Fibre_In;Action;Objet_SPC;Fibre_Out;Tube_Out;Cable_Sortant;PBO_Destination"];
        foreach ($rows as $r) {
            $lines[] = implode(';', [
                $r->ville_zone, $r->sro_code, $r->olt_name, $r->olt_carte, $r->olt_port,
                $r->splitter_name, $r->splitter_output, $r->cable_entrant, $r->tube_entrant,
                $r->fibre_entrant, $r->action, $r->objet_nom, $r->fibre_sortant,
                $r->tube_sortant, $r->cable_sortant, $r->pbo_destination,
            ]);
        }

        $fname = 'routing_table_' . ($ville ? strtolower($ville) : 'all') . '.csv';
        return response(implode("\n", $lines), 200, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => "attachment; filename=\"{$fname}\"",
        ]);
    }

    public function diagnosticPhotoIa(Request $request)
    {
        $request->validate([
            'photo' => 'required|file|mimes:jpg,jpeg,png,webp|max:10240',
            'contexte' => 'nullable|string|max:300',
        ]);

        $file = $request->file('photo');
        $mime = $file->getMimeType() ?: 'image/jpeg';
        $b64 = base64_encode(file_get_contents($file->getRealPath()));
        $apiKey = env('OPENAI_API_KEY') ?: config('services.openai.key');

        if (!$apiKey) {
            return response()->json([
                'cause' => 'cable_coupe',
                'priorite' => 'haute',
                'titre' => 'Anomalie terrain détectée sur photo',
                'diagnostic' => 'Clé IA Vision non configurée sur le serveur : vérifiez visuellement le câble/boîtier sur place.',
                'confiance' => 50,
            ]);
        }

        try {
            $resp = \Illuminate\Support\Facades\Http::withToken($apiKey)
                ->timeout(30)
                ->post('https://api.openai.com/v1/chat/completions', [
                    'model' => 'gpt-4o-mini',
                    'response_format' => ['type' => 'json_object'],
                    'messages' => [
                        [
                            'role' => 'system',
                            'content' => 'Tu es un ingénieur FTTH expert en maintenance réseau fibre optique. Analyse la photo terrain et réponds strictement en JSON avec les clés: cause (une valeur exacte parmi: cable_brule, cable_coupe, cable_vandalise, pbo_sature, poteau_endommage, defaut_soudure, densification, autre), priorite (critique, haute, normale), titre (max 80 caractères, français), diagnostic (2 phrases claires et techniques en français), confiance (entier 0-100).',
                        ],
                        [
                            'role' => 'user',
                            'content' => [
                                ['type' => 'text', 'text' => 'Analyse cet incident FTTH terrain. Contexte: ' . ($request->input('contexte') ?: 'Maintenance réseau FTTH')],
                                ['type' => 'image_url', 'image_url' => ['url' => "data:{$mime};base64,{$b64}"]],
                            ],
                        ],
                    ],
                ]);

            if ($resp->successful()) {
                $content = $resp->json('choices.0.message.content');
                $parsed = json_decode((string) $content, true);
                if (is_array($parsed) && !empty($parsed['cause'])) {
                    return response()->json($parsed);
                }
            }
        } catch (\Throwable $e) {
            // Repli gracieux
        }

        return response()->json([
            'cause' => 'cable_coupe',
            'priorite' => 'haute',
            'titre' => 'Incident fibre optique à vérifier sur site',
            'diagnostic' => 'Photo reçue. Analyse automatique indisponible temporairement : vérifiez l\'intégrité du câble, des soudures et du support.',
            'confiance' => 60,
        ]);
    }

    public function equipesLive()
    {
        $entrepriseId = Tenant::entrepriseId();
        $positions = [];

        // 1. Dernières positions GPS issues des tickets maintenance actifs
        $tickets = FtthTicketMaintenance::with(['technicien:id,nom,role', 'prestataire:id,nom'])
            ->whereNotIn('statut', ['cloture', 'rejete'])
            ->whereNotNull('latitude')
            ->whereNotNull('longitude')
            ->orderByDesc('updated_at')
            ->limit(40)
            ->get();

        foreach ($tickets as $t) {
            $positions[] = [
                'id' => 't-' . $t->id,
                'nom' => $t->technicien?->nom ?: ($t->prestataire?->nom ?: 'Équipe Maintenance'),
                'statut' => $t->statut,
                'mission' => $t->reference . ' · ' . ($t->element_code ?: $t->titre),
                'latitude' => (float) $t->latitude,
                'longitude' => (float) $t->longitude,
                'maj_le' => optional($t->updated_at)->toIso8601String(),
                'source' => 'maintenance_gfo',
            ];
        }

        // 2. Positions récentes des techniciens depuis les interventions terrain (si colonnes GPS présentes)
        try {
            if (\Illuminate\Support\Facades\Schema::hasTable('interventions')) {
                $latCol = \Illuminate\Support\Facades\Schema::hasColumn('interventions', 'latitude')
                    ? 'latitude'
                    : (\Illuminate\Support\Facades\Schema::hasColumn('interventions', 'gps_lat') ? 'gps_lat' : null);
                $lngCol = \Illuminate\Support\Facades\Schema::hasColumn('interventions', 'longitude')
                    ? 'longitude'
                    : (\Illuminate\Support\Facades\Schema::hasColumn('interventions', 'gps_lng') ? 'gps_lng' : null);
                if ($latCol && $lngCol) {
                    $intvs = DB::table('interventions')
                        ->where('entreprise_id', $entrepriseId)
                        ->whereNotNull($latCol)
                        ->whereNotNull($lngCol)
                        ->orderByDesc('updated_at')
                        ->limit(25)
                        ->get(['id', 'client_nom', 'statut', $latCol . ' as lat', $lngCol . ' as lng', 'updated_at']);
                    foreach ($intvs as $iv) {
                        $positions[] = [
                            'id' => 'iv-' . $iv->id,
                            'nom' => 'Équipe Terrain #' . $iv->id,
                            'statut' => $iv->statut ?? 'en_cours',
                            'mission' => $iv->client_nom ?: 'Intervention terrain',
                            'latitude' => (float) $iv->lat,
                            'longitude' => (float) $iv->lng,
                            'maj_le' => (string) $iv->updated_at,
                            'source' => 'terrain',
                        ];
                    }
                }
            }
        } catch (\Throwable $e) {
            // Repli silencieux si schéma différent
        }

        return response()->json(['equipes' => $positions]);
    }
}
