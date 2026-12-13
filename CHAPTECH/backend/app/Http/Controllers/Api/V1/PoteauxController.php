<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Intervention;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Conformité §3 — suivi des poteaux : implantés / armés / traversés.
 * Réservé à admin et conformité (route) : toute l'entreprise, ou une équipe.
 * Le chef d'équipe n'y a pas accès. Règle héritée de FibreTrack : par fiche, on retient le plus grand
 * entre le compteur déclaré et le nombre de points GPS correspondants.
 */
class PoteauxController extends Controller
{
    private const SOUS_TYPE_IMPLANTE = 'Implanté';
    private const SOUS_TYPE_ARME = 'Armé';

    /** GET /api/v1/poteaux?equipe=N&debut=YYYY-MM-DD&fin=YYYY-MM-DD */
    public function index(Request $request)
    {
        $lignes = $this->lignes($request);

        return response()->json([
            'lignes' => $lignes,
            'totaux' => [
                'implantes' => array_sum(array_column($lignes, 'implantes')),
                'armes' => array_sum(array_column($lignes, 'armes')),
                'traverses' => array_sum(array_column($lignes, 'traverses')),
            ],
        ]);
    }

    /** GET /api/v1/poteaux/export — même filtre, en CSV ouvrable dans Excel. */
    public function export(Request $request)
    {
        $lignes = $this->lignes($request);
        $nom = 'poteaux_' . now()->format('Ymd_His') . '.csv';

        return response()->streamDownload(function () use ($lignes) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF"); // BOM : Excel lit l'UTF-8 correctement
            fputcsv($out, [
                'Date', 'Équipe', 'Chef', 'Client', 'Téléphone', 'Adresse',
                'Poteaux implantés', 'Poteaux armés', 'Poteaux traversés',
                'GPS implantés', 'GPS armés',
            ], ';');

            foreach ($lignes as $l) {
                fputcsv($out, array_map([$this, 'neutraliser'], [
                    $l['date'], $l['equipe'], $l['chef_nom'], $l['client_nom'],
                    $l['client_tel'], $l['adresse'],
                    $l['implantes'], $l['armes'], $l['traverses'],
                    implode(' | ', $l['gps_implantes']),
                    implode(' | ', $l['gps_armes']),
                ]), ';');
            }
            fclose($out);
        }, $nom, ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    private function lignes(Request $request): array
    {
        $data = $request->validate([
            'equipe' => [
                'nullable', 'integer',
                Rule::exists('equipes', 'id')
                    ->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'debut' => 'nullable|date_format:Y-m-d',
            'fin' => 'nullable|date_format:Y-m-d|after_or_equal:debut',
        ]);

        $query = Intervention::with([
            'equipe:id,nom',
            'pointsGps' => fn ($q) => $q->where('type', 'Poteau')
                ->select('id', 'intervention_id', 'sous_type', 'lat', 'lng'),
            'photos' => fn ($q) => $q->where(function ($sub) {
                $sub->where('type', 'gps')
                    ->orWhere('type', 'poteau')
                    ->orWhere('nom', 'like', '%poteau%');
            })->select('id', 'intervention_id', 'type', 'nom', 'fichier', 'lat', 'lng', 'horodatage'),
        ])->orderByRaw('COALESCE(cloture_a, date) DESC')->orderByDesc('id');

        if (!empty($data['equipe'])) {
            $query->where('equipe_id', $data['equipe']);
        }
        if (!empty($data['debut'])) {
            $query->whereRaw('DATE(COALESCE(cloture_a, date)) >= ?', [$data['debut']]);
        }
        if (!empty($data['fin'])) {
            $query->whereRaw('DATE(COALESCE(cloture_a, date)) <= ?', [$data['fin']]);
        }

        $lignes = [];
        foreach ($query->get() as $i) {
            $implantes = $i->pointsGps->filter(fn ($p) => str_contains($p->sous_type ?? '', 'Implant') || $p->sous_type === self::SOUS_TYPE_IMPLANTE);
            $armes = $i->pointsGps->filter(fn ($p) => str_contains($p->sous_type ?? '', 'Arm') || $p->sous_type === self::SOUS_TYPE_ARME);

            $nbImplantes = max((int) $i->nb_poteaux_implantes, $implantes->count());
            $nbArmes = max((int) $i->nb_poteaux_armes, $armes->count());
            $nbTraverses = (int) $i->nb_poteaux_traverses;

            if ($nbImplantes + $nbArmes + $nbTraverses === 0) {
                continue;
            }

            // Récupération dédoublonnée et exhaustive de toutes les photos de poteaux
            $photosPoteaux = [];
            $seenUrls = [];

            foreach ($i->photos as $p) {
                $url = str_starts_with($p->fichier, 'http') ? $p->fichier : "https://fibretrack.mantota.com/api/uploads/photos/{$i->id}/{$p->nom}";
                if (isset($seenUrls[$url])) continue;
                $seenUrls[$url] = true;
                $photosPoteaux[] = [
                    'id' => $p->id,
                    'nom' => $p->nom,
                    'url' => $url,
                    'lat' => $p->lat,
                    'lng' => $p->lng,
                    'horodatage' => $p->horodatage?->format('d/m/Y H:i') ?? ($i->cloture_a?->format('d/m/Y H:i') ?? '—'),
                ];
            }

            // Réconciliation avec les photos enregistrées dans interventions (whatsapp_photos / points_gps)
            try {
                $legacyRow = \Illuminate\Support\Facades\DB::table('interventions')
                    ->where('id', $i->id)
                    ->select('points_gps', 'whatsapp_photos')
                    ->first();

                if ($legacyRow) {
                    $wa = json_decode($legacyRow->whatsapp_photos ?? '[]', true);
                    if (is_array($wa)) {
                        foreach ($wa as $wp) {
                            $slot = (string)($wp['slot'] ?? '');
                            $url = (string)($wp['url'] ?? '');
                            if (!empty($url) && preg_match('/^poteau_(\d+)$/i', $slot, $sm)) {
                                if (isset($seenUrls[$url])) continue;
                                $seenUrls[$url] = true;
                                $photosPoteaux[] = [
                                    'id' => $wp['id'] ?? ('wa_' . $sm[1]),
                                    'nom' => "Poteau {$sm[1]}",
                                    'url' => $url,
                                    'lat' => $wp['lat'] ?? null,
                                    'lng' => $wp['lng'] ?? null,
                                    'horodatage' => !empty($wp['horodatage']) ? date('d/m/Y H:i', strtotime($wp['horodatage'])) : ($i->cloture_a?->format('d/m/Y H:i') ?? '—'),
                                ];
                            }
                        }
                    }

                    $pts = json_decode($legacyRow->points_gps ?? '[]', true);
                    if (is_array($pts)) {
                        foreach ($pts as $pt) {
                            $pType = strtolower(trim((string)($pt['type'] ?? '')));
                            $url = (string)($pt['photo'] ?? '');
                            $num = (int)($pt['numero'] ?? 0);
                            if ($pType === 'poteau' && !empty($url) && $num > 0) {
                                if (isset($seenUrls[$url])) continue;
                                $seenUrls[$url] = true;
                                $photosPoteaux[] = [
                                    'id' => $pt['id'] ?? ('gps_' . $num),
                                    'nom' => "Poteau {$num}",
                                    'url' => $url,
                                    'lat' => $pt['lat'] ?? null,
                                    'lng' => $pt['lng'] ?? null,
                                    'horodatage' => !empty($pt['horodatage']) ? date('d/m/Y H:i', strtotime($pt['horodatage'])) : ($i->cloture_a?->format('d/m/Y H:i') ?? '—'),
                                ];
                            }
                        }
                    }
                }
            } catch (\Throwable $e) {}

            $lignes[] = [
                'id' => $i->id,
                'date' => $i->cloture_a ? $i->cloture_a->format('d/m/Y') : ($i->date ? $i->date->format('d/m/Y') : '—'),
                'equipe_id' => $i->equipe_id,
                'equipe' => $i->equipe?->nom,
                'chef_nom' => trim((string) $i->chef_nom),
                'client_nom' => trim((string) $i->client_nom),
                'client_tel' => $i->client_tel,
                'adresse' => trim((string) $i->adresse),
                'implantes' => $nbImplantes,
                'armes' => $nbArmes,
                'traverses' => $nbTraverses,
                'gps_implantes' => $implantes->map(fn ($p) => "{$p->lat},{$p->lng}")->values()->all(),
                'gps_armes' => $armes->map(fn ($p) => "{$p->lat},{$p->lng}")->values()->all(),
                'photos_poteaux' => $photosPoteaux,
            ];
        }

        return $lignes;
    }

    /** Anti-injection de formule Excel (= + - @) sur les textes saisis par les utilisateurs. */
    private function neutraliser(mixed $valeur): mixed
    {
        if (is_string($valeur) && $valeur !== '' && str_contains('=+-@', $valeur[0])) {
            return "'" . $valeur;
        }
        return $valeur;
    }
}
