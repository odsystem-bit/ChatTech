<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Intervention;
use App\Models\ReferentielFat;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;

class FatController extends Controller
{
    /**
     * Normalise une référence FAT pour regrouper proprement "FAT-04", "FAT 04", "FAT4" -> "FAT4".
     */
    public static function normaliserCleFat(?string $raw): string
    {
        if (!$raw) return '';
        $clean = strtoupper(trim($raw));
        $clean = preg_replace('/[\s\-_]+/', '', $clean);
        if (preg_match('/^([A-Z]+)0*(\d+)([A-Z]*)$/', (string) $clean, $m)) {
            return $m[1] . $m[2] . $m[3];
        }
        return (string) $clean;
    }

    /**
     * Format d'affichage propre (ex: "FAT04", "FAT114").
     */
    public static function formaterRefAffichage(?string $raw): string
    {
        $trim = strtoupper(trim((string) $raw));
        if ($trim === '') return '';
        $sansEsp = preg_replace('/[\s_]+/', '-', $trim);
        if (preg_match('/^FAT-?(\d+)$/', (string) $sansEsp, $m)) {
            $num = (int) $m[1];
            return $num < 10 ? sprintf('FAT%02d', $num) : "FAT{$num}";
        }
        return (string) $sansEsp;
    }

    /**
     * GET /api/v1/fats — Liste complète des boîtiers FAT avec ports utilisés et restants EXACTS issus des fiches d'intervention.
     */
    public function index(Request $request)
    {
        $fats = $this->chargerFatsEnrichisDepuisFiches($request->query('ville'), $request->query('q'));

        return response()->json([
            'total' => $fats->count(),
            'fats' => $fats->values(),
        ]);
    }

    /**
     * GET /api/v1/fats/proches — Recherche Haversine avec ports utilisés et restants EXACTS issus des fiches.
     */
    public function proches(Request $request)
    {
        $lat = (float) $request->query('lat');
        $lng = (float) $request->query('lng');
        $rayon = min(max((int) $request->query('rayon', 1500), 100), 25000);

        if (!$lat || !$lng) {
            return response()->json([
                'error' => 'Coordonnées GPS requises (lat, lng)',
            ], 400);
        }

        $tous = $this->chargerFatsEnrichisDepuisFiches();
        $proches = $tous
            ->filter(fn ($fat) => !empty($fat['latitude']) && !empty($fat['longitude']))
            ->map(function ($fat) use ($lat, $lng) {
                $dist = $this->calculerDistanceHaversine($lat, $lng, (float) $fat['latitude'], (float) $fat['longitude']);
                $fat['distance_m'] = round($dist, 1);
                return $fat;
            })
            ->filter(fn ($fat) => $fat['distance_m'] <= $rayon)
            ->sortBy('distance_m')
            ->values();

        return response()->json([
            'centre' => ['lat' => $lat, 'lng' => $lng],
            'rayon_m' => $rayon,
            'total' => $proches->count(),
            'fats' => $proches,
        ]);
    }

    /**
     * POST /api/v1/fats — Enregistre ou met à jour un boîtier FAT.
     */
    public function store(Request $request)
    {
        $data = $request->validate([
            'reference' => 'required|string|max:100',
            'latitude' => 'required|numeric',
            'longitude' => 'required|numeric',
            'nom' => 'nullable|string|max:150',
            'ville' => 'nullable|string|max:100',
            'quartier' => 'nullable|string|max:150',
            'capacite_ports' => 'nullable|integer|min:1|max:64',
            'ports_occupes' => 'nullable|integer|min:0|max:64',
            'photo_url' => 'nullable|string',
            'derniere_intervention_id' => 'nullable|string|max:64',
            'dernier_technicien' => 'nullable|string|max:150',
        ]);

        $cle = self::normaliserCleFat($data['reference']);
        $entId = Tenant::entrepriseId() ?: 1;
        $hasEntCol = \Illuminate\Support\Facades\Schema::hasColumn('referentiel_fats', 'entreprise_id');
        $existant = ReferentielFat::query()
            ->when($hasEntCol, fn ($q) => $q->where('entreprise_id', $entId))
            ->get()
            ->first(fn ($f) => self::normaliserCleFat($f->reference) === $cle);

        $attributs = [
            'reference' => $existant ? $existant->reference : self::formaterRefAffichage($data['reference']),
            'ville' => $data['ville'] ?? ($existant?->ville ?: 'Cotonou'),
            'quartier' => $data['quartier'] ?? $existant?->quartier,
            'latitude' => (float) $data['latitude'],
            'longitude' => (float) $data['longitude'],
            'capacite_ports' => (int) ($data['capacite_ports'] ?? ($existant?->capacite_ports ?: 8)),
            'photo_url' => $data['photo_url'] ?? $existant?->photo_url,
            'dernier_technicien' => $data['dernier_technicien'] ?? (Tenant::compte()?->nom ?: ($existant?->dernier_technicien ?: 'Technicien')),
            'derniere_equipe' => Tenant::compte()?->equipe?->nom ?? ($existant?->derniere_equipe ?: 'Entreprise'),
            'derniere_maj_at' => now(),
        ];
        if ($hasEntCol) {
            $attributs['entreprise_id'] = $entId;
        }
        if (isset($data['ports_occupes'])) {
            $attributs['ports_occupes'] = (int) $data['ports_occupes'];
        }

        if ($existant) {
            $existant->update($attributs);
            $fat = $existant;
        } else {
            $fat = ReferentielFat::create($attributs);
        }

        return response()->json([
            'message' => 'Boîtier FAT enregistré avec succès dans le référentiel.',
            'fat' => $fat,
        ]);
    }

    /**
     * POST /api/v1/fats/maj-ports — Enregistre les ports cochés comme LIBRES depuis la Console Web
     * (tout port non coché est automatiquement compté comme utilisé).
     */
    public function majPorts(Request $request)
    {
        $data = $request->validate([
            'reference' => 'required|string|max:100',
            'capacite_ports' => 'nullable|integer|min:2|max:32',
            'ports_libres_liste' => 'required|array',
            'ports_libres_liste.*' => 'integer|min:1|max:32',
        ]);

        $cle = self::normaliserCleFat($data['reference']);
        if ($cle === '') {
            return response()->json(['error' => 'Référence FAT invalide'], 422);
        }

        $cap = (int) ($data['capacite_ports'] ?? 8);
        $libres = array_values(array_unique(array_filter(array_map('intval', $data['ports_libres_liste']), fn ($p) => $p >= 1 && $p <= $cap)));
        sort($libres);
        $occupes = max(0, $cap - count($libres));

        $entId = Tenant::entrepriseId() ?: 1;
        $hasEntCol = \Illuminate\Support\Facades\Schema::hasColumn('referentiel_fats', 'entreprise_id');
        $existant = ReferentielFat::query()
            ->when($hasEntCol, fn ($q) => $q->where('entreprise_id', $entId))
            ->get()
            ->first(fn ($f) => self::normaliserCleFat($f->reference) === $cle);
        $meta = [];
        if ($existant && !empty($existant->notes)) {
            $dec = json_decode((string) $existant->notes, true);
            if (is_array($dec)) $meta = $dec;
        }
        $meta['ports_libres_liste'] = $libres;
        $meta['ports_libres_explicite'] = true;
        $meta['ports_updated_at'] = now()->toIso8601String();
        $meta['ports_updated_by'] = Tenant::compte()?->nom ?? 'Console';

        if ($existant) {
            $existant->update([
                'capacite_ports' => $cap,
                'ports_occupes' => $occupes,
                'notes' => json_encode($meta, JSON_UNESCAPED_UNICODE),
                'derniere_maj_at' => now(),
            ]);
        } else {
            $createPayload = [
                'reference' => self::formaterRefAffichage($data['reference']),
                'ville' => 'Cotonou',
                'quartier' => 'Zone terrain',
                'latitude' => 0,
                'longitude' => 0,
                'capacite_ports' => $cap,
                'ports_occupes' => $occupes,
                'notes' => json_encode($meta, JSON_UNESCAPED_UNICODE),
                'dernier_technicien' => Tenant::compte()?->nom ?? 'Console',
                'derniere_equipe' => 'Administration',
                'derniere_maj_at' => now(),
            ];
            if ($hasEntCol) $createPayload['entreprise_id'] = $entId;
            ReferentielFat::create($createPayload);
        }

        $fatsEnrichis = $this->chargerFatsEnrichisDepuisFiches();
        $fatMaj = $fatsEnrichis->first(fn ($f) => self::normaliserCleFat($f['reference'] ?? '') === $cle);

        return response()->json([
            'ok' => true,
            'message' => 'État des ports du boîtier FAT mis à jour.',
            'fat' => $fatMaj,
        ]);
    }

    /**
     * Synchronise immédiatement un FAT dans referentiel_fats dès qu'une fiche d'intervention est modifiée/clôturée.
     */
    public static function synchroniserUnFatDepuisIntervention(Intervention $inter): void
    {
        try {
            $refRaw = trim((string) $inter->fat_ref);
            if ($refRaw === '') return;

            $cle = self::normaliserCleFat($refRaw);
            if ($cle === '') return;

            $entId = $inter->entreprise_id ?: 1;
            $hasEntCol = \Illuminate\Support\Facades\Schema::hasColumn('referentiel_fats', 'entreprise_id');
            $tousInterv = Intervention::withoutGlobalScopes()
                ->where('entreprise_id', $entId)
                ->whereNotNull('fat_ref')
                ->where('fat_ref', '!=', '')
                ->get([
                    'id', 'fat_ref', 'port', 'ports_disponibles', 'port_disponible',
                    'statut', 'adresse', 'ville_id', 'chef_nom', 'equipe_id',
                    'latitude_fat', 'longitude_fat', 'fat_photo_url', 'fiches_custom_json', 'updated_at',
                ])
                ->filter(fn ($iv) => self::normaliserCleFat($iv->fat_ref) === $cle);

            $existant = ReferentielFat::query()
                ->when($hasEntCol, fn ($q) => $q->where('entreprise_id', $entId))
                ->get()
                ->first(fn ($f) => self::normaliserCleFat($f->reference) === $cle);
            $bilan = self::calculerEtatPortsPourGroupe($tousInterv, $existant?->capacite_ports ?: 8);

            $lat = (float) ($inter->latitude_fat ?: 0);
            $lng = (float) ($inter->longitude_fat ?: 0);
            if ((!$lat || !$lng) && method_exists($inter, 'pointsGps')) {
                $pt = $inter->pointsGps()->whereIn('type', ['FAT', 'PBO', 'fat', 'pbo'])->first();
                if ($pt) {
                    $lat = (float) $pt->lat;
                    $lng = (float) $pt->lng;
                }
            }

            if ($existant) {
                $maj = [
                    'capacite_ports' => $bilan['capacite_ports'],
                    'ports_occupes' => $bilan['ports_occupes'],
                    'derniere_maj_at' => now(),
                ];
                if ($lat && $lng && (!$existant->latitude || !$existant->longitude)) {
                    $maj['latitude'] = $lat;
                    $maj['longitude'] = $lng;
                }
                if (!empty($inter->chef_nom)) {
                    $maj['dernier_technicien'] = $inter->chef_nom;
                }
                if (!empty($inter->fat_photo_url) && empty($existant->photo_url)) {
                    $maj['photo_url'] = $inter->fat_photo_url;
                }
                $existant->update($maj);
            } elseif ($lat && $lng) {
                $createPayload = [
                    'reference' => self::formaterRefAffichage($refRaw),
                    'ville' => $inter->ville?->nom ?: 'Cotonou',
                    'quartier' => $inter->adresse ?: 'Zone terrain',
                    'latitude' => $lat,
                    'longitude' => $lng,
                    'capacite_ports' => $bilan['capacite_ports'],
                    'ports_occupes' => $bilan['ports_occupes'],
                    'photo_url' => $inter->fat_photo_url ?: null,
                    'dernier_technicien' => $inter->chef_nom ?: 'Technicien terrain',
                    'derniere_equipe' => $inter->equipe?->nom ?: 'Équipe terrain',
                    'derniere_maj_at' => now(),
                ];
                if ($hasEntCol) $createPayload['entreprise_id'] = $entId;
                ReferentielFat::create($createPayload);
            }
        } catch (\Throwable) {
        }
    }

    /**
     * Calcule l'état EXACT des ports utilisés et restants d'un FAT à partir des fiches d'intervention
     * et des cases "ports libres" cochées sur l'APK ou la Console :
     * - `ports_utilises_liste` = les ports exacts attribués sur nos fiches ChapTech (ex: P6).
     * - Si les ports libres ont été cochés explicitement (`ports_libres_liste`, ex: [3, 7]), tout port
     *   NON coché devient automatiquement occupé (`ports_tous_occupes_liste` et `ports_autres_occupes_liste`).
     * - Sinon (cas historique avec uniquement un compteur `port_disponible`), on conserve le décompte exact
     *   sans inventer les numéros libres.
     */
    public static function calculerEtatPortsPourGroupe(
        $interventionsCollection,
        int $capaciteBase = 8,
        ?array $consoleMeta = null
    ): array {
        $actives = collect($interventionsCollection)->filter(function ($iv) {
            return !in_array(strtolower((string) $iv->statut), ['non_traite', 'echec', 'annule'], true);
        })->sortBy(fn ($iv) => $iv->updated_at ? strtotime((string) $iv->updated_at) : 0)->values();

        $portsUtilisesMap = [];
        $nbFichesRaccordeesSansNumPort = 0;
        $maxPortVu = 0;

        $derniereFicheRestants = null;
        $restantsDeclares = null;
        $portsLibresDeclares = [];
        $hasExplicitChecklist = false;
        $indexDerniereFiche = -1;
        $tsDerniereFicheListe = 0;

        foreach ($actives as $idx => $iv) {
            $portRaw = trim((string) ($iv->port ?? ''));
            $numPort = 0;
            if ($portRaw !== '' && preg_match('/(\d+)/', $portRaw, $pm)) {
                $numPort = (int) $pm[1];
            }

            $estActiveOuTerminee = in_array(strtolower((string) $iv->statut), ['termine', 'cloture', 'valide', 'en_cours'], true);
            if ($numPort > 0 && $numPort <= 64 && ($estActiveOuTerminee || $portRaw !== '')) {
                $portsUtilisesMap[$numPort] = [
                    'port' => $numPort,
                    'intervention_id' => $iv->id,
                    'client_nom' => $iv->client_nom ?? null,
                    'statut' => $iv->statut,
                ];
                if ($numPort > $maxPortVu) $maxPortVu = $numPort;
            } elseif (in_array(strtolower((string) $iv->statut), ['termine', 'cloture', 'valide'], true)) {
                $nbFichesRaccordeesSansNumPort++;
            }

            $custom = [];
            if (!empty($iv->fiches_custom_json)) {
                $decoded = is_array($iv->fiches_custom_json)
                    ? $iv->fiches_custom_json
                    : json_decode((string) $iv->fiches_custom_json, true);
                if (is_array($decoded)) $custom = $decoded;
            }

            $valRestantsFiche = null;
            $listeLibreFiche = null;
            if (array_key_exists('ports_libres_liste', $custom) && is_array($custom['ports_libres_liste'])) {
                $listeLibreFiche = array_values(array_unique(array_map('intval', $custom['ports_libres_liste'])));
                $valRestantsFiche = count($listeLibreFiche);
            } elseif (array_key_exists('ports_restants_explicit', $custom) && $custom['ports_restants_explicit'] !== null && $custom['ports_restants_explicit'] !== '') {
                $valRestantsFiche = max(0, (int) $custom['ports_restants_explicit']);
            } elseif ($iv->port_disponible !== null && (int) $iv->port_disponible >= 0 && ($iv->ports_disponibles === null || (int) $iv->ports_disponibles === 0)) {
                if ((int) $iv->port_disponible > 0 || ($iv->ports_disponibles === 0 && $numPort >= 8)) {
                    $valRestantsFiche = (int) $iv->port_disponible;
                }
            } elseif ($iv->ports_disponibles !== null && (int) $iv->ports_disponibles > 0) {
                $valRestantsFiche = (int) $iv->ports_disponibles;
            }

            if ($valRestantsFiche !== null) {
                $derniereFicheRestants = $iv;
                $restantsDeclares = $valRestantsFiche;
                $indexDerniereFiche = $idx;
                $tsDerniereFicheListe = $iv->updated_at ? strtotime((string) $iv->updated_at) : 0;
                if ($listeLibreFiche !== null) {
                    $portsLibresDeclares = $listeLibreFiche;
                    $hasExplicitChecklist = true;
                } else {
                    $portsLibresDeclares = [];
                    $hasExplicitChecklist = false;
                }
            }
        }

        // Vérifier si la Console a saisi des cases "ports libres" plus récentes que la dernière fiche
        $consoleChecklistActive = false;
        if (is_array($consoleMeta) && !empty($consoleMeta['ports_libres_explicite']) && is_array($consoleMeta['ports_libres_liste'] ?? null)) {
            $tsConsole = !empty($consoleMeta['ports_updated_at']) ? strtotime((string) $consoleMeta['ports_updated_at']) : 0;
            if ($tsConsole >= $tsDerniereFicheListe) {
                $portsLibresDeclares = array_values(array_unique(array_map('intval', $consoleMeta['ports_libres_liste'])));
                $hasExplicitChecklist = true;
                $consoleChecklistActive = true;
                $tsDerniereFicheListe = $tsConsole;
            }
        }

        $portsUtilisesNumeros = array_keys($portsUtilisesMap);
        sort($portsUtilisesNumeros);

        $capacite = max($capaciteBase ?: 8, $maxPortVu > 8 ? 16 : 8);
        if ($restantsDeclares !== null && !$hasExplicitChecklist && (count($portsUtilisesNumeros) + $restantsDeclares) > $capacite && (count($portsUtilisesNumeros) + $restantsDeclares) <= 16) {
            $capacite = 16;
        }

        $nbConnusParFiches = count($portsUtilisesNumeros) + $nbFichesRaccordeesSansNumPort;

        if ($hasExplicitChecklist) {
            // Exclure tout port libre coché si utilisé par nos fiches (soit la fiche courante, soit une fiche postérieure à la coche)
            $portsPrisApres = $consoleChecklistActive
                ? $actives->filter(fn ($iv) => ($iv->updated_at ? strtotime((string) $iv->updated_at) : 0) > $tsDerniereFicheListe)
                : $actives->slice($indexDerniereFiche + 1);

            $portsAExclure = $portsUtilisesNumeros;
            foreach ($portsPrisApres as $ivAp) {
                $pStr = trim((string) ($ivAp->port ?? ''));
                if ($pStr !== '' && preg_match('/(\d+)/', $pStr, $m)) {
                    $portsAExclure[] = (int) $m[1];
                }
            }
            $portsAExclure = array_values(array_unique($portsAExclure));

            $portsLibres = array_values(array_filter(
                $portsLibresDeclares,
                fn ($p) => $p >= 1 && $p <= $capacite && !in_array($p, $portsAExclure, true)
            ));
            sort($portsLibres);

            // RÈGLE DEMANDÉE : tout port NON coché libre est considéré comme UTILISÉ
            $tousPorts = range(1, $capacite);
            $portsTousOccupes = array_values(array_diff($tousPorts, $portsLibres));
            $portsAutresOccupes = array_values(array_diff($portsTousOccupes, $portsUtilisesNumeros));

            $portsRestants = count($portsLibres);
            $portsOccupes = count($portsTousOccupes);
            $nbAutresOccupes = count($portsAutresOccupes);
        } elseif ($restantsDeclares !== null && $indexDerniereFiche >= 0) {
            // Cas historique (compteur numérique seul, ex: FAT04 port=6 + port_disponible=2)
            $portsAvantOuMeme = [];
            for ($i = 0; $i <= $indexDerniereFiche; $i++) {
                $pStr = trim((string) ($actives[$i]->port ?? ''));
                if ($pStr !== '' && preg_match('/(\d+)/', $pStr, $m)) {
                    $portsAvantOuMeme[(int) $m[1]] = true;
                }
            }
            $nouveauxApres = 0;
            for ($i = $indexDerniereFiche + 1; $i < $actives->count(); $i++) {
                $ivApres = $actives[$i];
                if (!in_array(strtolower((string) $ivApres->statut), ['termine', 'cloture', 'valide', 'en_cours'], true)) continue;
                $pStr = trim((string) ($ivApres->port ?? ''));
                if ($pStr !== '' && preg_match('/(\d+)/', $pStr, $m)) {
                    $pNum = (int) $m[1];
                    if (!isset($portsAvantOuMeme[$pNum])) {
                        $portsAvantOuMeme[$pNum] = true;
                        $nouveauxApres++;
                    }
                } else {
                    $nouveauxApres++;
                }
            }

            $portsRestants = max(0, min($capacite, $restantsDeclares - $nouveauxApres));
            $portsOccupes = max($nbConnusParFiches, $capacite - $portsRestants);
            $portsOccupes = min($capacite, max(0, $portsOccupes));
            $portsRestants = max(0, $capacite - $portsOccupes);

            $nbAutresOccupes = max(0, $portsOccupes - count($portsUtilisesNumeros));
            if ($nbAutresOccupes === 0) {
                $portsLibres = array_values(array_diff(range(1, $capacite), $portsUtilisesNumeros));
                $portsTousOccupes = $portsUtilisesNumeros;
                $portsAutresOccupes = [];
            } else {
                // On connaît nos ports fiches (ex: P6) et le total restant (ex: 2), sans inventer quels ports précis restent
                $portsLibres = [];
                $portsTousOccupes = $portsUtilisesNumeros;
                $portsAutresOccupes = [];
            }
        } else {
            // Uniquement des fiches ChapTech (pas de compteur externe saisi)
            $portsOccupes = min($capacite, max(0, $nbConnusParFiches));
            $portsRestants = max(0, $capacite - $portsOccupes);
            $nbAutresOccupes = max(0, $portsOccupes - count($portsUtilisesNumeros));
            $portsTousOccupes = $portsUtilisesNumeros;
            $portsAutresOccupes = [];
            $portsLibres = $nbAutresOccupes === 0
                ? array_values(array_diff(range(1, $capacite), $portsUtilisesNumeros))
                : [];
        }

        $derniereInterv = $actives->last();
        $dernierPort = !empty($portsUtilisesNumeros) ? end($portsUtilisesNumeros) : null;

        return [
            'capacite_ports' => $capacite,
            'ports_occupes' => $portsOccupes,
            'ports_restants' => $portsRestants,
            'ports_disponibles' => $portsRestants,
            'ports_utilises_liste' => $portsUtilisesNumeros,
            'ports_utilises_details' => array_values($portsUtilisesMap),
            'ports_autres_occupes_liste' => $portsAutresOccupes,
            'ports_tous_occupes_liste' => $portsTousOccupes,
            'nb_autres_occupes' => $nbAutresOccupes,
            'ports_libres_liste' => $portsLibres,
            'ports_libres_explicite' => $hasExplicitChecklist,
            'nb_interventions' => $actives->count(),
            'dernier_port_utilise' => $dernierPort,
            'source_calcul' => $hasExplicitChecklist
                ? 'cases_ports_libres_et_fiches'
                : ($derniereFicheRestants ? 'fiche_ports_restants_et_ports_utilises' : 'fiches_ports_utilises'),
            'derniere_fiche_at' => $derniereInterv?->updated_at ? (string) $derniereInterv->updated_at : null,
        ];
    }

    /**
     * Charge, dédoublonne et enrichit tous les FAT (référentiel + interventions) avec les vrais ports utilisés & restants.
     */
    public function chargerFatsEnrichisDepuisFiches(?string $filtreVille = null, ?string $recherche = null)
    {
        // 1. Charger toutes les interventions ayant un fat_ref
        $interventions = Intervention::query()
            ->whereNotNull('fat_ref')
            ->where('fat_ref', '!=', '')
            ->with(['ville:id,nom', 'equipe:id,nom', 'pointsGps', 'photos'])
            ->get([
                'id', 'entreprise_id', 'ville_id', 'equipe_id', 'chef_nom', 'client_nom',
                'adresse', 'statut', 'fat_ref', 'port', 'ports_disponibles', 'port_disponible',
                'latitude_fat', 'longitude_fat', 'fat_photo_url', 'fiches_custom_json', 'updated_at',
            ]);

        $parCleInterv = [];
        foreach ($interventions as $iv) {
            $cle = self::normaliserCleFat($iv->fat_ref);
            if ($cle === '') continue;
            $parCleInterv[$cle][] = $iv;
        }

        // 2. Charger tous les boîtiers existants dans referentiel_fats (isolés par entreprise)
        $entId = Tenant::entrepriseId();
        $hasEntCol = \Illuminate\Support\Facades\Schema::hasColumn('referentiel_fats', 'entreprise_id');
        $existantsQuery = ReferentielFat::orderBy('id', 'asc');
        if ($entId !== null && $hasEntCol) {
            $existantsQuery->where('entreprise_id', $entId);
        } elseif ($entId !== null && !$hasEntCol && (int) $entId !== 1) {
            $existantsQuery->whereRaw('1 = 0');
        }
        $existants = $existantsQuery->get();
        $fatsUnifies = [];

        foreach ($existants as $f) {
            $cle = self::normaliserCleFat($f->reference);
            if ($cle === '') continue;
            if (!isset($fatsUnifies[$cle])) {
                $fatsUnifies[$cle] = $f;
            } else {
                // Enrichir l'entrée principale si la seconde a une photo ou de meilleures coordonnées
                $principal = $fatsUnifies[$cle];
                if (empty($principal->photo_url) && !empty($f->photo_url)) {
                    $principal->photo_url = $f->photo_url;
                }
                if ((!$principal->latitude || !$principal->longitude) && $f->latitude && $f->longitude) {
                    $principal->latitude = $f->latitude;
                    $principal->longitude = $f->longitude;
                }
            }
        }

        // 3. Ajouter automatiquement tout FAT présent dans les fiches d'intervention mais absent de referentiel_fats
        foreach ($parCleInterv as $cle => $groupe) {
            if (isset($fatsUnifies[$cle])) continue;

            $ivRef = collect($groupe)->last();
            $lat = 0.0;
            $lng = 0.0;
            $photoUrl = null;

            foreach ($groupe as $cand) {
                if (!$lat && $cand->latitude_fat && $cand->longitude_fat) {
                    $lat = (float) $cand->latitude_fat;
                    $lng = (float) $cand->longitude_fat;
                }
                if (!$lat && $cand->relationLoaded('pointsGps')) {
                    $ptFat = $cand->pointsGps->first(fn ($p) => in_array(strtoupper((string) $p->type), ['FAT', 'PBO'], true));
                    $ptAny = $ptFat ?: $cand->pointsGps->first();
                    if ($ptAny && $ptAny->lat && $ptAny->lng) {
                        $lat = (float) $ptAny->lat;
                        $lng = (float) $ptAny->lng;
                    }
                }
                if (!$photoUrl) {
                    if (!empty($cand->fat_photo_url)) {
                        $photoUrl = $cand->fat_photo_url;
                    } elseif ($cand->relationLoaded('photos')) {
                        $phFat = $cand->photos->first(function ($ph) {
                            $t = strtolower((string) ($ph->type ?? $ph->nom ?? $ph->fichier ?? ''));
                            return str_contains($t, 'fat') || str_contains($t, 'pbo');
                        });
                        if ($phFat) {
                            $photoUrl = $phFat->fichier ?? $phFat->nom;
                        }
                    }
                }
            }

            $bilanInit = self::calculerEtatPortsPourGroupe($groupe, 8);
            if ($lat && $lng) {
                try {
                    $createData = [
                        'reference' => self::formaterRefAffichage($ivRef->fat_ref),
                        'ville' => $ivRef->ville?->nom ?: 'Cotonou',
                        'quartier' => $ivRef->adresse ?: 'Zone terrain',
                        'latitude' => $lat,
                        'longitude' => $lng,
                        'capacite_ports' => $bilanInit['capacite_ports'],
                        'ports_occupes' => $bilanInit['ports_occupes'],
                        'photo_url' => $photoUrl,
                        'dernier_technicien' => $ivRef->chef_nom ?: 'Technicien terrain',
                        'derniere_equipe' => $ivRef->equipe?->nom ?: 'Équipe terrain',
                        'derniere_maj_at' => now(),
                    ];
                    if ($hasEntCol) $createData['entreprise_id'] = $ivRef->entreprise_id ?: ($entId ?: 1);
                    $cree = ReferentielFat::create($createData);
                    $fatsUnifies[$cle] = $cree;
                    continue;
                } catch (\Throwable) {
                }
            }

            // Même sans coordonnées GPS, exposer le FAT dans l'inventaire pour que ses ports soient visibles !
            $virtuel = new ReferentielFat([
                'reference' => self::formaterRefAffichage($ivRef->fat_ref),
                'ville' => $ivRef->ville?->nom ?: 'Cotonou',
                'quartier' => $ivRef->adresse ?: 'Zone terrain',
                'latitude' => $lat ?: null,
                'longitude' => $lng ?: null,
                'capacite_ports' => $bilanInit['capacite_ports'],
                'ports_occupes' => $bilanInit['ports_occupes'],
                'photo_url' => $photoUrl,
                'dernier_technicien' => $ivRef->chef_nom ?: 'Technicien terrain',
                'derniere_equipe' => $ivRef->equipe?->nom ?: 'TELECOM BTP Services',
            ]);
            $virtuel->id = 'virt_' . $cle;
            $fatsUnifies[$cle] = $virtuel;
        }

        // 4. Recalculer les ports exacts pour chaque FAT et synchroniser la base si différent
        $resultats = collect();
        foreach ($fatsUnifies as $cle => $fatModel) {
            $groupe = $parCleInterv[$cle] ?? [];
            $consoleMeta = null;
            if (!empty($fatModel->notes)) {
                $decNotes = json_decode((string) $fatModel->notes, true);
                if (is_array($decNotes)) $consoleMeta = $decNotes;
            }

            if (!empty($groupe)) {
                $bilan = self::calculerEtatPortsPourGroupe($groupe, (int) ($fatModel->capacite_ports ?: 8), $consoleMeta);
                $dernierIv = collect($groupe)->sortBy(fn ($x) => $x->updated_at ? strtotime((string) $x->updated_at) : 0)->last();

                // Mettre à jour le cache SQL referentiel_fats si l'occupation réelle a évolué
                if (is_numeric($fatModel->id) && (
                    (int) $fatModel->ports_occupes !== (int) $bilan['ports_occupes'] ||
                    (int) $fatModel->capacite_ports !== (int) $bilan['capacite_ports']
                )) {
                    try {
                        ReferentielFat::where('id', $fatModel->id)->update([
                            'capacite_ports' => $bilan['capacite_ports'],
                            'ports_occupes' => $bilan['ports_occupes'],
                            'derniere_maj_at' => now(),
                        ]);
                    } catch (\Throwable) {}
                }

                $arr = $fatModel->toArray();
                $arr['id'] = $fatModel->id;
                $arr['reference'] = self::formaterRefAffichage($fatModel->reference);
                $arr['capacite_ports'] = $bilan['capacite_ports'];
                $arr['ports_occupes'] = $bilan['ports_occupes'];
                $arr['ports_restants'] = $bilan['ports_restants'];
                $arr['ports_disponibles'] = $bilan['ports_restants'];
                $arr['ports_utilises_liste'] = $bilan['ports_utilises_liste'];
                $arr['ports_utilises_details'] = $bilan['ports_utilises_details'];
                $arr['ports_autres_occupes_liste'] = $bilan['ports_autres_occupes_liste'];
                $arr['ports_tous_occupes_liste'] = $bilan['ports_tous_occupes_liste'];
                $arr['nb_autres_occupes'] = $bilan['nb_autres_occupes'];
                $arr['ports_libres_liste'] = $bilan['ports_libres_liste'];
                $arr['ports_libres_explicite'] = $bilan['ports_libres_explicite'];
                $arr['nb_interventions'] = $bilan['nb_interventions'];
                $arr['dernier_port_utilise'] = $bilan['dernier_port_utilise'];
                $arr['source_calcul'] = $bilan['source_calcul'];
                if (!empty($dernierIv?->chef_nom)) {
                    $arr['dernier_technicien'] = $dernierIv->chef_nom;
                }
                if (!empty($dernierIv?->equipe?->nom)) {
                    $arr['derniere_equipe'] = $dernierIv->equipe->nom;
                }
            } else {
                $cap = (int) ($fatModel->capacite_ports ?: 8);
                if (is_array($consoleMeta) && !empty($consoleMeta['ports_libres_explicite']) && is_array($consoleMeta['ports_libres_liste'] ?? null)) {
                    $libres = array_values(array_filter(array_map('intval', $consoleMeta['ports_libres_liste']), fn ($p) => $p >= 1 && $p <= $cap));
                    sort($libres);
                    $occList = array_values(array_diff(range(1, $cap), $libres));
                    $occ = count($occList);
                    $rest = count($libres);
                    $explicite = true;
                } else {
                    $occ = min($cap, max(0, (int) ($fatModel->ports_occupes ?? 0)));
                    $rest = max(0, $cap - $occ);
                    $libres = $occ === 0 ? range(1, $cap) : [];
                    $occList = [];
                    $explicite = false;
                }
                $arr = $fatModel->toArray();
                $arr['id'] = $fatModel->id;
                $arr['reference'] = self::formaterRefAffichage($fatModel->reference);
                $arr['capacite_ports'] = $cap;
                $arr['ports_occupes'] = $occ;
                $arr['ports_restants'] = $rest;
                $arr['ports_disponibles'] = $rest;
                $arr['ports_utilises_liste'] = [];
                $arr['ports_utilises_details'] = [];
                $arr['ports_autres_occupes_liste'] = $occList;
                $arr['ports_tous_occupes_liste'] = $occList;
                $arr['nb_autres_occupes'] = $occ;
                $arr['ports_libres_liste'] = $libres;
                $arr['ports_libres_explicite'] = $explicite;
                $arr['nb_interventions'] = 0;
                $arr['source_calcul'] = $explicite ? 'cases_ports_libres_console' : 'referentiel';
            }

            // Filtres optionnels ville & recherche
            if ($filtreVille && trim($filtreVille) !== '') {
                if (stripos((string) ($arr['ville'] ?? ''), trim($filtreVille)) === false) {
                    continue;
                }
            }
            if ($recherche && trim($recherche) !== '') {
                $q = mb_strtolower(trim($recherche));
                $haystack = mb_strtolower(
                    ($arr['reference'] ?? '') . ' ' .
                    ($arr['quartier'] ?? '') . ' ' .
                    ($arr['ville'] ?? '') . ' ' .
                    ($arr['dernier_technicien'] ?? '')
                );
                if (!str_contains($haystack, $q)) {
                    continue;
                }
            }

            $resultats->push($arr);
        }

        return $resultats->sortBy('reference', SORT_NATURAL)->values();
    }

    private function calculerDistanceHaversine(float $lat1, float $lng1, float $lat2, float $lng2): float
    {
        $earthRadius = 6371000;
        $dLat = deg2rad($lat2 - $lat1);
        $dLng = deg2rad($lng2 - $lng1);
        $a = sin($dLat / 2) * sin($dLat / 2) +
             cos(deg2rad($lat1)) * cos(deg2rad($lat2)) *
             sin($dLng / 2) * sin($dLng / 2);
        $c = 2 * atan2(sqrt($a), sqrt(1 - $a));
        return $earthRadius * $c;
    }
}
