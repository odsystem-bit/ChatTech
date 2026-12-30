<?php

namespace App\Support;

use Illuminate\Http\UploadedFile;

/**
 * Optimiseur d'images 100% PHP GD natif :
 * Redimensionne max 1600px et convertit en WebP (qualité 78) -> ~150 Ko au lieu de 4 Mo.
 */
class ImageOptimizer
{
    public static function saveOptimized(UploadedFile $file, string $destDir, string $baseName, int $maxDim = 1600, int $quality = 78): string
    {
        if (!is_dir($destDir) && !@mkdir($destDir, 0775, true) && !is_dir($destDir)) {
            throw new \RuntimeException("Répertoire de stockage inaccessible en écriture : {$destDir}");
        }

        $srcPath = $file->getRealPath();
        $info = @getimagesize($srcPath);
        if (!$info || !function_exists('imagecreatetruecolor')) {
            $ext = strtolower($file->getClientOriginalExtension() ?: 'jpg');
            $finalName = $baseName . '.' . $ext;
            $file->move($destDir, $finalName);
            return $finalName;
        }

        [$w, $h, $type] = $info;
        $srcImg = match ($type) {
            IMAGETYPE_JPEG => @imagecreatefromjpeg($srcPath),
            IMAGETYPE_PNG => @imagecreatefrompng($srcPath),
            IMAGETYPE_WEBP => function_exists('imagecreatefromwebp') ? @imagecreatefromwebp($srcPath) : false,
            default => false,
        };

        if (!$srcImg) {
            $ext = strtolower($file->getClientOriginalExtension() ?: 'jpg');
            $finalName = $baseName . '.' . $ext;
            $file->move($destDir, $finalName);
            return $finalName;
        }

        $newW = $w;
        $newH = $h;
        if ($w > $maxDim || $h > $maxDim) {
            $ratio = min($maxDim / $w, $maxDim / $h);
            $newW = max(1, (int) round($w * $ratio));
            $newH = max(1, (int) round($h * $ratio));
        }

        $dstImg = imagecreatetruecolor($newW, $newH);
        imagealphablending($dstImg, false);
        imagesavealpha($dstImg, true);
        imagecopyresampled($dstImg, $srcImg, 0, 0, 0, 0, $newW, $newH, $w, $h);

        $dirClean = rtrim($destDir, '/\\') . DIRECTORY_SEPARATOR;
        $savedOk = false;
        if (function_exists('imagewebp')) {
            $finalName = $baseName . '.webp';
            $savedOk = @imagewebp($dstImg, $dirClean . $finalName, $quality) && is_file($dirClean . $finalName);
        }
        if (!$savedOk) {
            $finalName = $baseName . '.jpg';
            $savedOk = @imagejpeg($dstImg, $dirClean . $finalName, $quality) && is_file($dirClean . $finalName);
        }

        imagedestroy($srcImg);
        imagedestroy($dstImg);

        if (!$savedOk) {
            $ext = strtolower($file->getClientOriginalExtension() ?: 'jpg');
            $finalName = $baseName . '.' . $ext;
            $file->move($destDir, $finalName);
        }
        return $finalName;
    }
}
