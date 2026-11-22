<?php

namespace App\Services;

class CloudflareR2
{
    private static string $accountId = 'a4cdbeae95c861d09f48909532a4e377';
    private static string $bucket = 'chaptech';
    private static string $accessKeyId = 'e7d3101e053d6b8cffa4e1dee698f37b';
    private static string $secretAccessKey = 'da36601545caa4b1f138fdc5695ed02e02581ecb36ade59bbf4bfcf574d7e344';
    private static string $publicDomain = 'https://pub-8c555da9874f4206b65cc46074293531.r2.dev';

    /**
     * Upload un fichier binaire vers Cloudflare R2
     * 
     * @param string $key Chemin relatif dans le bucket (ex: "photos/interventions/123/poteau_1.jpg")
     * @param string $data Contenu binaire du fichier
     * @param string $contentType Type MIME
     * @return string|null URL publique CDN Cloudflare en cas de succès, null en cas d'échec
     */
    public static function upload(string $key, string $data, string $contentType = 'image/jpeg'): ?string
    {
        $endpoint = "https://" . self::$accountId . ".r2.cloudflarestorage.com";
        $host = self::$accountId . ".r2.cloudflarestorage.com";
        $date = gmdate('Ymd\THis\Z');
        $ymd = gmdate('Ymd');
        $region = 'auto';
        $service = 's3';

        $key = ltrim($key, '/');
        $path = "/" . self::$bucket . "/{$key}";

        $payloadHash = hash('sha256', $data);

        $canonicalHeaders = "host:{$host}\nx-amz-content-sha256:{$payloadHash}\nx-amz-date:{$date}\n";
        $signedHeaders = "host;x-amz-content-sha256;x-amz-date";
        $canonicalRequest = "PUT\n{$path}\n\n{$canonicalHeaders}\n{$signedHeaders}\n{$payloadHash}";

        $scope = "{$ymd}/{$region}/{$service}/aws4_request";
        $stringToSign = "AWS4-HMAC-SHA256\n{$date}\n{$scope}\n" . hash('sha256', $canonicalRequest);

        $kDate = hash_hmac('sha256', $ymd, 'AWS4' . self::$secretAccessKey, true);
        $kRegion = hash_hmac('sha256', $region, $kDate, true);
        $kService = hash_hmac('sha256', $service, $kRegion, true);
        $kSigning = hash_hmac('sha256', 'aws4_request', $kService, true);
        $signature = hash_hmac('sha256', $stringToSign, $kSigning);

        $auth = "AWS4-HMAC-SHA256 Credential=" . self::$accessKeyId . "/{$scope}, SignedHeaders={$signedHeaders}, Signature={$signature}";

        $headers = [
            "Host: {$host}",
            "x-amz-date: {$date}",
            "x-amz-content-sha256: {$payloadHash}",
            "Authorization: {$auth}",
            "Content-Type: {$contentType}"
        ];

        $ch = curl_init("{$endpoint}{$path}");
        curl_setopt($ch, CURLOPT_CUSTOMREQUEST, "PUT");
        curl_setopt($ch, CURLOPT_POSTFIELDS, $data);
        curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_TIMEOUT, 15);

        $res = curl_exec($ch);
        $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);

        if ($code >= 200 && $code < 300) {
            return self::$publicDomain . "/{$key}";
        }

        \Log::warning("R2 Upload failed ({$code}): {$err} - Body: " . substr($res, 0, 200));
        return null;
    }
}
