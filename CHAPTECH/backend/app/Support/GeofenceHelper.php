<?php

namespace App\Support;

use App\Models\Intervention;

class GeofenceHelper
{
    public const RAYON_MAX_METRES = 200;

    public static function distanceMetres(float $lat1, float $lng1, float $lat2, float $lng2): float
    {
        $r = 6371000.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLng = deg2rad($lng2 - $lng1);
        $a = sin($dLat / 2) * sin($dLat / 2)
            + cos(deg2rad($lat1)) * cos(deg2rad($lat2))
            * sin($dLng / 2) * sin($dLng / 2);
        return $r * 2 * atan2(sqrt($a), sqrt(1 - $a));
    }

    /**
     * Retourne null si OK, ou un message d'erreur explicite si hors zone (> 200 m).
     */
    public static function verifierPosition(Intervention $interv, float $lat, float $lng, string $phase = 'demarrage'): ?string
    {
        if ($interv->geofence_derogation) {
            return null;
        }

        $cibleLat = null;
        $cibleLng = null;

        if ($interv->client_lat !== null && $interv->client_lng !== null && ($interv->client_lat != 0 || $interv->client_lng != 0)) {
            $cibleLat = (float) $interv->client_lat;
            $cibleLng = (float) $interv->client_lng;
        } elseif ($interv->latitude_fat !== null && $interv->longitude_fat !== null && ($interv->latitude_fat != 0 || $interv->longitude_fat != 0)) {
            $cibleLat = (float) $interv->latitude_fat;
            $cibleLng = (float) $interv->longitude_fat;
        } elseif ($phase === 'cloture' && $interv->start_lat !== null && $interv->start_lng !== null && ($interv->start_lat != 0 || $interv->start_lng != 0)) {
            $cibleLat = (float) $interv->start_lat;
            $cibleLng = (float) $interv->start_lng;
        }

        if ($cibleLat === null || $cibleLng === null) {
            return null;
        }

        $dist = (int) round(self::distanceMetres($lat, $lng, $cibleLat, $cibleLng));
        if ($dist > self::RAYON_MAX_METRES) {
            $action = $phase === 'cloture' ? 'clôturer' : 'démarrer';
            $distTxt = $dist >= 1000 ? number_format($dist / 1000, 1, ',', ' ') . ' km' : $dist . ' m';
            return "Hors zone d'intervention : vous êtes à {$distTxt} du site (rayon autorisé : " . self::RAYON_MAX_METRES . " m). Rendez-vous sur place pour {$action}.";
        }

        return null;
    }
}
