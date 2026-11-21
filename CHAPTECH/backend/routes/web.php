<?php

use App\Http\Controllers\Api\LegacyFibreTrackController;
use Illuminate\Support\Facades\Route;

Route::get('/', function () {
    return view('welcome');
});

// Passerelle d'interconnexion FibreTrack Mobile <-> ChapTech Console (une seule base commune)
Route::any('/api/index.php', [LegacyFibreTrackController::class, 'handle']);
Route::any('/index.php', [LegacyFibreTrackController::class, 'handle']);

// Service des médias uploadés (photos ChatTech, fiches, notes vocales, etc.)
Route::get('/storage/{path}', function ($path) {
    $cleanPath = str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $path);
    $filePath = storage_path('app' . DIRECTORY_SEPARATOR . 'public' . DIRECTORY_SEPARATOR . $cleanPath);

    if (!file_exists($filePath) || is_dir($filePath)) {
        abort(404, 'Fichier introuvable');
    }

    $ext = strtolower(pathinfo($filePath, PATHINFO_EXTENSION));
    $mimes = [
        'jpg'  => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'png'  => 'image/png',
        'gif'  => 'image/gif',
        'webp' => 'image/webp',
        'svg'  => 'image/svg+xml',
        'webm' => 'audio/webm',
        'ogg'  => 'audio/ogg',
        'oga'  => 'audio/ogg',
        'mp3'  => 'audio/mpeg',
        'mp4'  => 'video/mp4',
        'm4a'  => 'audio/mp4',
        'wav'  => 'audio/wav',
        'pdf'  => 'application/pdf',
    ];

    $contentType = $mimes[$ext] ?? 'application/octet-stream';
    $size = filesize($filePath);

    // Support des requêtes partielles HTTP 206 (Ranges) pour streaming audio et vidéo fluide
    if (isset($_SERVER['HTTP_RANGE'])) {
        $range = $_SERVER['HTTP_RANGE'];
        if (preg_match('/bytes=(\d+)-(\d*)/', $range, $matches)) {
            $start = intval($matches[1]);
            $end = ($matches[2] !== '') ? intval($matches[2]) : ($size - 1);
            if ($start > $end || $start >= $size) {
                return response('', 416, [
                    'Content-Range' => "bytes */$size",
                ]);
            }
            $length = $end - $start + 1;
            $fp = fopen($filePath, 'rb');
            fseek($fp, $start);
            $buffer = fread($fp, $length);
            fclose($fp);

            return response($buffer, 206, [
                'Content-Type'   => $contentType,
                'Content-Length' => $length,
                'Content-Range'  => "bytes $start-$end/$size",
                'Accept-Ranges'  => 'bytes',
                'Cache-Control'  => 'public, max-age=604800, immutable',
            ]);
        }
    }

    // Réponse complète
    $fp = fopen($filePath, 'rb');
    $content = fread($fp, $size > 0 ? $size : 1);
    fclose($fp);

    return response($content, 200, [
        'Content-Type'   => $contentType,
        'Content-Length' => $size,
        'Accept-Ranges'  => 'bytes',
        'Cache-Control'  => 'public, max-age=604800, immutable',
    ]);
})->where('path', '.*');
