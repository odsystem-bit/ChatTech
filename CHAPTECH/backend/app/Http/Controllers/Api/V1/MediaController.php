<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Api\V1\Concerns\VerifieAccesEquipe;
use App\Http\Controllers\Controller;
use App\Jobs\CompresserPhoto;
use App\Models\Intervention;
use App\Models\Photo;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;

/**
 * Uploads de fichiers §6 : les fichiers vont sur disque privé
 * uploads/{entreprise}/{intervention}/..., la base ne garde que
 * les métadonnées — jamais de base64 en colonne (§16.1).
 */
class MediaController extends Controller
{
    use VerifieAccesEquipe;

    /**
     * POST /api/v1/media — multipart : intervention_id, type, fichier.
     * Renvoie immédiatement ; compression/EXIF = job queued (§16.5).
     */
    public function store(Request $request)
    {
        $request->validate([
            'id' => 'required|uuid',
            'intervention_id' => 'required|uuid',
            'type' => 'required|in:gps,terrain,fiche,video,signature',
            // Whitelist MIME : un .html uploadé serait servi en inline
            // par GET /media/{id} → XSS dans la console. Jamais de file nu.
            'fichier' => 'required|file|mimetypes:image/jpeg,image/png,image/webp,video/mp4,video/quicktime|max:51200', // 50 Mo
            'lat' => 'nullable|numeric',
            'lng' => 'nullable|numeric',
            'precision_m' => 'nullable|numeric',
            'horodatage' => 'nullable|date',
        ]);

        // TenantScope garantit que l'intervention appartient au tenant (§2)
        $intervention = Intervention::findOrFail($request->intervention_id);
        $this->assertAccesIntervention($intervention); // §3 : sa propre équipe

        // Idempotence : même UUID → même photo, pas de doublon.
        // Sans scope pour distinguer « UUID d'un autre tenant » (collision
        // quasi impossible mais une fuite vaut 0) d'un simple renvoi.
        $existante = Photo::withoutGlobalScopes()->find($request->id);
        if ($existante) {
            if ($existante->entreprise_id !== Tenant::entrepriseId()) {
                return response()->json(['error' => 'UUID déjà pris'], 409);
            }
            return response()->json($existante, 200);
        }

        $uploadedFile = $request->file('fichier');
        $origNom = $uploadedFile->getClientOriginalName() ?: ($request->id . '.' . ($uploadedFile->getClientOriginalExtension() ?: 'jpg'));
        $ext = strtolower($uploadedFile->getClientOriginalExtension() ?: 'jpg');
        $safePrefix = substr(preg_replace('/[^a-zA-Z0-9_-]/', '_', pathinfo($origNom, PATHINFO_FILENAME)) ?: 'media', 0, 60);
        $fileName = "{$safePrefix}_{$request->id}.{$ext}";

        // Stockage sur disque 'public' (/storage/uploads/...) pour lecture statique directe LiteSpeed
        // (0 connexion PHP/MySQL par image à 200+ utilisateurs simultanés)
        $relPath = $uploadedFile->storeAs(
            "uploads/" . Tenant::entrepriseId() . "/{$intervention->id}",
            $fileName,
            'public'
        );
        $publicPath = '/storage/' . ltrim(str_replace('\\', '/', $relPath), '/');

        // Réplication optionnelle vers Cloudflare R2 si configuré
        $finalFichier = $publicPath;
        try {
            $r2Key = "uploads/" . Tenant::entrepriseId() . "/{$intervention->id}/" . $fileName;
            $content = file_get_contents($uploadedFile->getRealPath() ?: Storage::disk('public')->path($relPath));
            $mime = $uploadedFile->getClientMimeType() ?: 'image/jpeg';
            $r2Url = \App\Services\CloudflareR2::upload($r2Key, $content, $mime);
            if ($r2Url) {
                $finalFichier = $r2Url;
            }
        } catch (\Throwable $e) {
            \Log::warning("R2 sync error: " . $e->getMessage());
        }

        $photo = Photo::create([
            'id' => $request->id,
            'entreprise_id' => Tenant::entrepriseId(),
            'intervention_id' => $intervention->id,
            'ajoute_par' => Tenant::compte()->id,
            'type' => $request->type,
            'fichier' => $finalFichier,
            'nom' => $origNom,
            'lat' => $request->lat,
            'lng' => $request->lng,
            'precision_m' => $request->precision_m,
            'horodatage' => $request->horodatage ?? now(),
            'taille_octets' => $uploadedFile->getSize(),
        ]);

        // §16.5 : sauter la recompression synchrone si l'image est déjà un JPEG léger (< 450 Ko)
        $isSmallJpeg = in_array($ext, ['jpg', 'jpeg'], true) && (($uploadedFile->getSize() ?: 0) <= 460800);
        if (!$isSmallJpeg) {
            CompresserPhoto::dispatch($photo->id);
        }

        return response()->json($photo, 201);
    }

    /**
     * GET /api/v1/media/{id} — téléchargement contrôlé compatible disques 'public' et 'local'.
     */
    public function show(string $id)
    {
        $photo = Photo::findOrFail($id); // TenantScope filtre le tenant
        $fichier = (string) $photo->fichier;

        if (str_starts_with($fichier, '/storage/')) {
            $rel = substr($fichier, strlen('/storage/'));
            if (Storage::disk('public')->exists($rel)) {
                return Storage::disk('public')->response($rel, $photo->nom ?? basename($rel));
            }
        }

        if (Storage::disk('local')->exists($fichier)) {
            return Storage::disk('local')->response($fichier, $photo->nom ?? basename($fichier));
        }

        if (Storage::disk('public')->exists($fichier)) {
            return Storage::disk('public')->response($fichier, $photo->nom ?? basename($fichier));
        }

        return response()->json(['error' => 'Fichier manquant'], 404);
    }
}
