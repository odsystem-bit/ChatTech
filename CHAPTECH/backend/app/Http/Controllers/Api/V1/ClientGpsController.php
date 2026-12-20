<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Intervention;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class ClientGpsController extends Controller
{
    /**
     * POST /api/v1/dossiers/{id}/lien-gps
     * Génère (ou réutilise) le lien de localisation client pour un dossier.
     */
    public function genererLien(Request $request, string $id)
    {
        $intervention = Intervention::with('ville:id,nom')->findOrFail($id);

        if (empty($intervention->gps_client_token)) {
            $intervention->gps_client_token = Str::random(32);
            $intervention->save();
        }

        $baseUrl = rtrim(config('app.console_url', 'https://chaptech.fibretrack.mantota.com'), '/');
        $url = "{$baseUrl}/localisation/{$intervention->gps_client_token}";

        AuditLog::ecrire('lien_gps_client_genere', 'intervention', $intervention->id, [
            'client_nom' => $intervention->client_nom,
        ]);

        return response()->json([
            'token' => $intervention->gps_client_token,
            'url' => $url,
            'client_nom' => $intervention->client_nom,
            'client_tel' => $intervention->client_tel ?: $intervention->mobile,
            'deja_recu' => $intervention->client_lat !== null && $intervention->client_lng !== null,
            'client_lat' => $intervention->client_lat,
            'client_lng' => $intervention->client_lng,
        ]);
    }

    /**
     * GET /api/v1/localisation/{token} (Public)
     */
    public function afficherPublic(string $token)
    {
        $intervention = Intervention::withoutGlobalScopes()
            ->where('gps_client_token', $token)
            ->firstOrFail();

        $ville = $intervention->ville_id
            ? \App\Models\Ville::withoutGlobalScopes()->find($intervention->ville_id)
            : null;
        $entreprise = $intervention->entreprise_id
            ? \App\Models\Entreprise::find($intervention->entreprise_id)
            : null;

        return response()->json([
            'client_nom' => $intervention->client_nom,
            'adresse' => $intervention->adresse,
            'ville_nom' => $ville?->nom,
            'entreprise_nom' => $entreprise?->nom ?? 'ChapTech',
            'deja_recu' => $intervention->client_lat !== null && $intervention->client_lng !== null,
            'client_lat' => $intervention->client_lat,
            'client_lng' => $intervention->client_lng,
            'gps_client_recu_le' => $intervention->gps_client_recu_le?->toIso8601String(),
        ]);
    }

    /**
     * POST /api/v1/localisation/{token} (Public)
     */
    public function soumettrePublic(Request $request, string $token)
    {
        $data = $request->validate([
            'lat' => 'required|numeric|between:-90,90',
            'lng' => 'required|numeric|between:-180,180',
            'precision_m' => 'nullable|integer|min:0|max:10000',
        ]);

        $intervention = Intervention::withoutGlobalScopes()
            ->where('gps_client_token', $token)
            ->firstOrFail();

        $intervention->forceFill([
            'client_lat' => (float) $data['lat'],
            'client_lng' => (float) $data['lng'],
            'gps_client_precision_m' => $data['precision_m'] ?? null,
            'gps_client_recu_le' => now(),
        ])->save();

        return response()->json([
            'ok' => true,
            'message' => 'Merci ! Votre position GPS a bien été transmise à l\'équipe technique.',
            'client_lat' => $intervention->client_lat,
            'client_lng' => $intervention->client_lng,
        ]);
    }
}
