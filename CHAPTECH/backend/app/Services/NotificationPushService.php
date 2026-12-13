<?php

namespace App\Services;

use App\Models\Compte;
use App\Models\Intervention;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Service de Notifications Push Haute Priorité ChapTech.
 *
 * Prend en charge :
 * 1) Google Firebase Cloud Messaging HTTP v1 (API officielle moderne via Compte de Service JSON)
 * 2) Fallback Legacy FCM (si FCM_SERVER_KEY est défini)
 *
 * Permet de réveiller instantanément les smartphones Android des techniciens,
 * même écran verrouillé ou application fermée/tuée (Doze Mode),
 * et déclenche une sonnerie puissante sur le canal 'chattech_alerts'.
 */
class NotificationPushService
{
    /**
     * Notifie les techniciens/membres d'équipe d'une nouvelle affectation d'intervention.
     */
    public static function notifierDossierAssigne(int|array|\Illuminate\Support\Collection $compteIdsOuComptes, Intervention $intervention): array
    {
        $comptes = self::resoudreComptes($compteIdsOuComptes);
        $tokens = self::extraireTokens($comptes);

        if (empty($tokens)) {
            Log::info("[NotificationPushService] Aucun token FCM trouvé pour l'assignation de {$intervention->reference_interne}");
            return ['status' => 'no_tokens', 'count' => 0];
        }

        $clientNom = $intervention->client_nom ?? 'Client';
        $ville = $intervention->ville->nom ?? 'Zone';
        $ref = $intervention->reference_interne ?? $intervention->id;

        $titre = "🚨 Nouvelle Intervention Assignée !";
        $corps = "Dossier {$ref} - {$clientNom} ({$ville}). Cliquez pour ouvrir.";

        $donnees = [
            'type' => 'dossier_assigne',
            'intervention_id' => (string) $intervention->id,
            'reference' => (string) $ref,
            'client_nom' => (string) $clientNom,
            'channel_id' => 'chattech_alerts',
            'priority' => 'high',
            'sound' => 'default',
            'click_action' => 'FLUTTER_NOTIFICATION_CLICK',
            'timestamp' => (string) now()->timestamp,
        ];

        return self::envoyerNotification($tokens, $titre, $corps, $donnees);
    }

    /**
     * Notifie lors de l'arrivée d'un nouveau message de chat / coordination.
     */
    public static function notifierNouveauMessage(int|array|\Illuminate\Support\Collection $compteIdsOuComptes, string $auteurNom, string $texteMessage, ?string $interventionId = null): array
    {
        $comptes = self::resoudreComptes($compteIdsOuComptes);
        $tokens = self::extraireTokens($comptes);

        if (empty($tokens)) {
            return ['status' => 'no_tokens', 'count' => 0];
        }

        $titre = "💬 Message de {$auteurNom}";
        $corps = mb_strimwidth($texteMessage, 0, 120, '...');

        $donnees = [
            'type' => 'nouveau_message',
            'intervention_id' => (string) ($interventionId ?? ''),
            'auteur' => (string) $auteurNom,
            'channel_id' => 'chattech_alerts',
            'priority' => 'high',
            'sound' => 'default',
            'click_action' => 'FLUTTER_NOTIFICATION_CLICK',
            'timestamp' => (string) now()->timestamp,
        ];

        return self::envoyerNotification($tokens, $titre, $corps, $donnees);
    }

    /**
     * Notifie le technicien de la décision de Conformité sur sa photo EPI.
     */
    public static function notifierDecisionEpi(Compte $compte, string $decision, ?string $motif = null): array
    {
        if (empty($compte->fcm_token)) {
            return ['status' => 'no_token', 'count' => 0];
        }

        $isValide = in_array(strtolower($decision), ['valide', 'conforme', 'approuve'], true);
        $titre = $isValide ? "✅ Sécurité EPI Conforme" : "⚠️ Contrôle EPI Rejeté";
        $corps = $isValide
            ? "Votre tenue a été validée par la Conformité. Vos dossiers sont débloqués !"
            : "Photo rejetée : " . ($motif ?? "Veuillez reprendre une photo instantanée en tenue complète.");

        $donnees = [
            'type' => 'epi_decision',
            'decision' => $decision,
            'motif' => (string) ($motif ?? ''),
            'channel_id' => 'chattech_alerts',
            'priority' => 'high',
            'click_action' => 'FLUTTER_NOTIFICATION_CLICK',
            'timestamp' => (string) now()->timestamp,
        ];

        return self::envoyerNotification([$compte->fcm_token], $titre, $corps, $donnees);
    }

    /**
     * Envoie la notification push via FCM HTTP v1 (prioritaire) ou Legacy FCM, sinon journalise en mode simulation.
     */
    public static function envoyerNotification(array $fcmTokens, string $titre, string $corps, array $donnees = []): array
    {
        $fcmTokens = array_values(array_unique(array_filter($fcmTokens)));
        if (empty($fcmTokens)) {
            return ['status' => 'empty_tokens'];
        }

        Log::info("[NotificationPushService] Envoi push vers " . count($fcmTokens) . " appareil(s) : {$titre}");

        // 1. Tentative via FCM HTTP v1 (Service Account JSON)
        $credentialsPath = env('FIREBASE_CREDENTIALS', storage_path('app/firebase-credentials.json'));
        if (!empty($credentialsPath) && file_exists($credentialsPath)) {
            return self::envoyerViaHttpV1($credentialsPath, $fcmTokens, $titre, $corps, $donnees);
        }

        // 2. Fallback Legacy FCM Server Key (si configurée)
        $serverKey = env('FCM_SERVER_KEY');
        if (!empty($serverKey)) {
            return self::envoyerViaLegacy($serverKey, $fcmTokens, $titre, $corps, $donnees);
        }

        // 3. Mode simulation propre (le polling SyncEngine de l'APK prend aussi le relais en direct)
        Log::info("[NotificationPushService] Clés Firebase non configurées dans backend (.env / firebase-credentials.json). Mode simulation + notification in-app actif.");
        return [
            'status' => 'simulated',
            'count' => count($fcmTokens),
            'title' => $titre,
            'body' => $corps,
            'data' => $donnees,
        ];
    }

    /**
     * Envoi officiel via Google FCM HTTP v1 API.
     */
    private static function envoyerViaHttpV1(string $credentialsPath, array $fcmTokens, string $titre, string $corps, array $donnees): array
    {
        try {
            $creds = json_decode(file_get_contents($credentialsPath), true);
            $projectId = $creds['project_id'] ?? null;
            if (!$projectId) {
                return ['status' => 'invalid_credentials', 'error' => 'project_id manquant'];
            }

            $accessToken = self::obtenirOAuth2AccessToken($creds);
            if (!$accessToken) {
                return ['status' => 'oauth_failed'];
            }

            $endpoint = "https://fcm.googleapis.com/v1/projects/{$projectId}/messages:send";
            $stringData = [];
            foreach (array_merge($donnees, ['title' => $titre, 'body' => $corps]) as $k => $v) {
                $stringData[(string) $k] = (string) $v;
            }

            $results = [];
            $successCount = 0;
            foreach ($fcmTokens as $token) {
                $payload = [
                    'message' => [
                        'token' => $token,
                        'notification' => [
                            'title' => $titre,
                            'body' => $corps,
                        ],
                        'data' => $stringData,
                        'android' => [
                            'priority' => 'HIGH',
                            'notification' => [
                                'channel_id' => 'chattech_alerts',
                                'notification_priority' => 'PRIORITY_MAX',
                                'visibility' => 'PUBLIC',
                                'default_sound' => true,
                                'default_vibrate_timings' => true,
                                'click_action' => 'FLUTTER_NOTIFICATION_CLICK',
                            ],
                        ],
                    ],
                ];

                $response = Http::withToken($accessToken)->timeout(10)->post($endpoint, $payload);
                if ($response->successful()) {
                    $successCount++;
                }
                $results[] = [
                    'http_status' => $response->status(),
                    'body' => $response->json(),
                ];
            }

            return [
                'status' => $successCount > 0 ? 'sent_v1' : 'failed_v1',
                'sent_count' => $successCount,
                'total' => count($fcmTokens),
                'results' => $results,
            ];
        } catch (\Throwable $e) {
            Log::error("[NotificationPushService] Exception HTTP v1: " . $e->getMessage());
            return ['status' => 'exception', 'error' => $e->getMessage()];
        }
    }

    private static function obtenirOAuth2AccessToken(array $creds): ?string
    {
        return Cache::remember('fcm_oauth_access_token_' . ($creds['project_id'] ?? 'default'), 3000, function () use ($creds) {
            $now = time();
            $header = self::base64UrlEncode(json_encode(['alg' => 'RS256', 'typ' => 'JWT']));
            $claim = self::base64UrlEncode(json_encode([
                'iss' => $creds['client_email'],
                'scope' => 'https://www.googleapis.com/auth/firebase.messaging',
                'aud' => 'https://oauth2.googleapis.com/token',
                'iat' => $now,
                'exp' => $now + 3600,
            ]));

            $signatureInput = "{$header}.{$claim}";
            $signature = '';
            $privateKey = $creds['private_key'] ?? '';
            if (!openssl_sign($signatureInput, $signature, $privateKey, OPENSSL_ALGO_SHA256)) {
                return null;
            }

            $jwt = $signatureInput . '.' . self::base64UrlEncode($signature);
            $res = Http::asForm()->timeout(10)->post('https://oauth2.googleapis.com/token', [
                'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                'assertion' => $jwt,
            ]);

            if ($res->successful()) {
                return $res->json('access_token');
            }
            return null;
        });
    }

    private static function base64UrlEncode(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    private static function envoyerViaLegacy(string $serverKey, array $fcmTokens, string $titre, string $corps, array $donnees): array
    {
        $payload = [
            'registration_ids' => $fcmTokens,
            'priority' => 'high',
            'notification' => [
                'title' => $titre,
                'body' => $corps,
                'sound' => 'default',
                'android_channel_id' => 'chattech_alerts',
                'click_action' => 'FLUTTER_NOTIFICATION_CLICK',
            ],
            'data' => array_merge($donnees, [
                'title' => $titre,
                'body' => $corps,
            ]),
        ];

        try {
            $response = Http::withHeaders([
                'Authorization' => 'key=' . $serverKey,
                'Content-Type' => 'application/json',
            ])->timeout(10)->post('https://fcm.googleapis.com/fcm/send', $payload);

            return [
                'status' => $response->successful() ? 'sent_legacy' : 'failed_legacy',
                'http_status' => $response->status(),
                'response' => $response->json(),
            ];
        } catch (\Throwable $e) {
            Log::error("[NotificationPushService] Exception Legacy FCM: " . $e->getMessage());
            return ['status' => 'exception', 'error' => $e->getMessage()];
        }
    }

    private static function resoudreComptes($compteIdsOuComptes): array
    {
        if (empty($compteIdsOuComptes)) {
            return [];
        }

        if ($compteIdsOuComptes instanceof Compte) {
            return [$compteIdsOuComptes];
        }

        if ($compteIdsOuComptes instanceof \Illuminate\Support\Collection) {
            $compteIdsOuComptes = $compteIdsOuComptes->all();
        }

        if (is_numeric($compteIdsOuComptes)) {
            $c = Compte::withoutGlobalScopes()->find($compteIdsOuComptes);
            return $c ? [$c] : [];
        }

        if (is_array($compteIdsOuComptes)) {
            $result = [];
            foreach ($compteIdsOuComptes as $item) {
                if ($item instanceof Compte) {
                    $result[] = $item;
                } elseif (is_numeric($item)) {
                    $c = Compte::withoutGlobalScopes()->find($item);
                    if ($c) {
                        $result[] = $c;
                    }
                }
            }
            return $result;
        }

        return [];
    }

    private static function extraireTokens(array $comptes): array
    {
        $tokens = [];
        foreach ($comptes as $compte) {
            if ($compte && !empty($compte->fcm_token)) {
                $tokens[] = $compte->fcm_token;
            }
        }
        return array_values(array_unique(array_filter($tokens)));
    }
}
