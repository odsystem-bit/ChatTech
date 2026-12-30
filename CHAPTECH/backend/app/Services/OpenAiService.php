<?php

namespace App\Services;

use Illuminate\Support\Facades\Log;

class OpenAiService
{
    protected ?string $apiKey;

    public function __construct(?string $apiKey = null)
    {
        $this->apiKey = $apiKey ?: config('services.openai.key') ?: env('OPENAI_API_KEY');
    }

    public function isConfigured(): bool
    {
        return !empty($this->apiKey);
    }

    /**
     * Transcribe audio using OpenAI Whisper API
     */
    public function transcribeAudio(string $filePath, ?string $originalName = null): string
    {
        if (!$this->isConfigured()) {
            throw new \RuntimeException("Clé API OpenAI non configurée sur le serveur.");
        }

        $url = 'https://api.openai.com/v1/audio/transcriptions';
        $ch = curl_init();

        $cfile = new \CURLFile($filePath, mime_content_type($filePath) ?: 'audio/webm', $originalName ?: basename($filePath));

        $postData = [
            'file' => $cfile,
            'model' => 'whisper-1',
            'language' => 'fr',
            'prompt' => 'Intervention fibre optique FTTH Canalbox, raccordement client, PTO dBm, métrage câble linéaire, poteaux traversés, implantés, armés, jarretière, routeur SN MAC.',
        ];

        curl_setopt_array($ch, [
            CURLOPT_URL => $url,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $postData,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $this->apiKey,
            ],
            CURLOPT_TIMEOUT => 45,
        ]);

        $response = curl_exec($ch);
        $err = curl_error($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($err) {
            Log::error("OpenAiService transcribeAudio curl error: {$err}");
            throw new \RuntimeException("Erreur réseau Whisper: {$err}");
        }

        $json = json_decode($response, true);
        if ($httpCode >= 400 || empty($json['text'])) {
            $msg = $json['error']['message'] ?? "Erreur HTTP {$httpCode}";
            Log::error("OpenAiService transcribeAudio failed: {$response}");
            throw new \RuntimeException("Whisper a renvoyé une erreur: {$msg}");
        }

        return trim($json['text']);
    }

    /**
     * Parse transcribed voice text into structured intervention fields using GPT-4o-mini
     */
    public function parseVoiceText(string $text): array
    {
        if (!$this->isConfigured()) {
            throw new \RuntimeException("Clé API OpenAI non configurée.");
        }

        $systemPrompt = <<<PROMPT
Tu es l'assistant IA intelligent de FibreTrack (application terrain de raccordement fibre optique FTTH en Afrique de l'Ouest / Bénin pour Canalbox).
L'utilisateur te transmet la retranscription vocale d'un technicien qui décrit son intervention terminée ou en cours.

Tu dois extraire et structurer TOUTES les informations pertinentes dans un JSON strict avec les clés exactes suivantes :
- "client_nom": string ou null (nom et prénoms du client)
- "client_telephone": string ou null (numéro de téléphone du client)
- "client_adresse": string ou null (quartier, rue, repère)
- "repere": string ou null (repère visuel du domicile mentionné par le technicien, ex: portail bleu face pharmacie)
- "msan": string ou null (code MSAN rattaché, ex: GOD-PL124, OGA-01, ORGA-PL51)
- "fat_ref": string ou null (référence boîtier FAT / PBO, ex: FAT04, FAT-164)
- "port": string ou null (numéro du port FAT utilisé, ex: "2" ou "4")
- "depart_m": float ou null (marquage câble départ en mètres)
- "arrivee_m": float ou null (marquage câble arrivée en mètres)
- "lineaire_m": float ou null (métrage de câble fibre optique déroulé en mètres, ex: 120)
- "nb_poteaux_traverses": int ou null (nombre de poteaux traversés ou passés par le câble)
- "nb_poteaux_implantes": int ou null (nombre de poteaux implantés / posés)
- "nb_poteaux_armes": int ou null (nombre de poteaux armés / armements posés)
- "proprietaire_poteaux": string ou null ("SBEE" ou "Petit Jean" si précisé)
- "puissance_fat_dbm": float ou null (signal optique au FAT en dBm négatif, ex: -18.2)
- "puissance_pto_dbm": float ou null (mesure du signal optique au photomètre à la PTO en dBm, ex: -19.5. Attention: si le technicien dit "moins dix-neuf virgule cinq" ou "19.5", retourne un nombre négatif comme -19.5)
- "routeur_sn": string ou null (numéro de série du modem/routeur ONT)
- "routeur_mac": string ou null (adresse MAC du modem/routeur)
- "emplacement_ont": string ou null (emplacement de la box ONT dans le domicile, ex: Salon, Bureau)
- "debit_descendant": string ou null (débit download en Mbps, ex: "94.6")
- "debit_montant": string ou null (débit upload en Mbps, ex: "88.2")
- "debit_ping": string ou null (latence / ping en ms, ex: "6")
- "materiel_pose": array d'objets [{"designation": string, "quantite": int, "unite": string}] ou null (ex: PTO, jarretière optique, connecteurs, tendeurs)
- "type_raccordement": string ou null ("aerien", "facade", "souterrain", "mixte")
- "commentaire": string ou null (résumé propre et professionnel des remarques du technicien)

RÈGLES IMPORTANTES :
1. Si le technicien mentionne des poteaux traversés (ex: "on a traversé 3 poteaux" ou "passé sur 4 poteaux"), nb_poteaux_traverses = 3 ou 4.
2. Si une information n'est pas mentionnée, sa valeur doit être null (ou 0 pour les compteurs si le technicien dit explicitement zéro).
3. Réponds UNIQUEMENT avec l'objet JSON valide, sans balises markdown ```json, sans texte avant ou après.
PROMPT;

        $url = 'https://api.openai.com/v1/chat/completions';
        $payload = [
            'model' => 'gpt-4o-mini',
            'messages' => [
                ['role' => 'system', 'content' => $systemPrompt],
                ['role' => 'user', 'content' => $text],
            ],
            'temperature' => 0.1,
            'response_format' => ['type' => 'json_object'],
        ];

        $ch = curl_init();
        curl_setopt_array($ch, [
            CURLOPT_URL => $url,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($payload),
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $this->apiKey,
                'Content-Type: application/json',
            ],
            CURLOPT_TIMEOUT => 45,
        ]);

        $response = curl_exec($ch);
        $err = curl_error($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($err) {
            throw new \RuntimeException("Erreur réseau GPT-4o-mini: {$err}");
        }

        $json = json_decode($response, true);
        if ($httpCode >= 400 || empty($json['choices'][0]['message']['content'])) {
            $msg = $json['error']['message'] ?? "Erreur HTTP {$httpCode}";
            throw new \RuntimeException("GPT-4o-mini a renvoyé une erreur: {$msg}");
        }

        $content = $json['choices'][0]['message']['content'];
        $parsed = json_decode($content, true);

        return [
            'raw_text' => $text,
            'data' => $parsed ?: [],
        ];
    }

    /**
     * Scan router label via GPT-4o-mini Vision to extract SN and MAC address
     */
    public function scanRouterLabel(string $filePath): array
    {
        if (!$this->isConfigured()) {
            throw new \RuntimeException("Clé API OpenAI non configurée.");
        }

        $imageData = file_get_contents($filePath);
        $base64 = base64_encode($imageData);
        $mime = mime_content_type($filePath) ?: 'image/jpeg';
        $dataUri = "data:{$mime};base64,{$base64}";

        $systemPrompt = <<<PROMPT
Tu es un expert en audit de matériel réseau télécom FTTH (routeurs ONT, modems fibre Canalbox / Huawei / ZTE / Nokia / Genexis).
Tu analyses la photo d'une étiquette d'un routeur/modem fibre optique prise par un technicien sur le terrain.

Extrais avec une précision absolue :
1. Le Numéro de Série (Serial Number / S/N / SN / PON SN).
2. L'Adresse MAC (MAC / MAC Address / WAN MAC / LAN MAC) au format standard (ex: 48:22:54:... ou 482254...).
3. Le Modèle ou Marque du routeur (ex: Huawei HG8145V5, ZTE F670L, etc.).
4. Le SSID Wi-Fi par défaut et le mot de passe Wi-Fi s'ils sont clairement visibles sur l'étiquette.

Réponds UNIQUEMENT avec un JSON strict contenant les clés suivantes :
{
  "sn": string ou null,
  "mac": string ou null,
  "modele": string ou null,
  "wifi_ssid": string ou null,
  "wifi_key": string ou null,
  "confiance": float (entre 0.0 et 1.0)
}
PROMPT;

        $url = 'https://api.openai.com/v1/chat/completions';
        $payload = [
            'model' => 'gpt-4o-mini',
            'messages' => [
                ['role' => 'system', 'content' => $systemPrompt],
                [
                    'role' => 'user',
                    'content' => [
                        [
                            'type' => 'text',
                            'text' => "Voici la photo de l'étiquette du routeur. Extrais le S/N et l'adresse MAC.",
                        ],
                        [
                            'type' => 'image_url',
                            'image_url' => [
                                'url' => $dataUri,
                                'detail' => 'high',
                            ],
                        ],
                    ],
                ],
            ],
            'temperature' => 0.1,
            'response_format' => ['type' => 'json_object'],
        ];

        $ch = curl_init();
        curl_setopt_array($ch, [
            CURLOPT_URL => $url,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($payload),
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $this->apiKey,
                'Content-Type: application/json',
            ],
            CURLOPT_TIMEOUT => 45,
        ]);

        $response = curl_exec($ch);
        $err = curl_error($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($err) {
            throw new \RuntimeException("Erreur réseau GPT Vision: {$err}");
        }

        $json = json_decode($response, true);
        if ($httpCode >= 400 || empty($json['choices'][0]['message']['content'])) {
            $msg = $json['error']['message'] ?? "Erreur HTTP {$httpCode}";
            throw new \RuntimeException("GPT-4o-mini Vision a renvoyé une erreur: {$msg}");
        }

        $content = $json['choices'][0]['message']['content'];
        return json_decode($content, true) ?: [];
    }

    /**
     * Analyse intelligente Chap IA Vision de n'importe quelle photo terrain FTTH (Photomètre, Étiquette FAT, Speedtest, Contrat, EPI, Poteau).
     */
    public function analyzeFieldPhoto(string $filePath, string $slot = 'terrain'): array
    {
        if (!$this->isConfigured()) {
            throw new \RuntimeException("Clé API OpenAI non configurée.");
        }

        $imageData = file_get_contents($filePath);
        $base64 = base64_encode($imageData);
        $mime = mime_content_type($filePath) ?: 'image/jpeg';
        $dataUri = "data:{$mime};base64,{$base64}";

        $slotNorm = strtolower(trim($slot));
        $highDetailSlots = ['scan_fat', 'mesure_fat', 'mesure_pto', 'ont_sn', 'debit_wifi', 'contrat_client'];
        $detailMode = in_array($slotNorm, $highDetailSlots, true) ? 'high' : 'low';

        $systemPrompt = <<<PROMPT
Tu es Chap IA Vision, l'expert contrôle qualité et lecture optique FTTH (Celtiis / Canalbox Bénin) embarqué dans l'application mobile des techniciens fibre optique.
Tu analyses un cliché terrain pris pour l'emplacement : "{$slotNorm}".

1) Vérifie d'abord la QUALITÉ et la CONFORMITÉ visuelle de la photo :
   - Est-elle nette et éclairée (pas noire, pas floue, pas un doigt ou le sol) ?
   - Correspond-elle bien au sujet attendu pour "{$slotNorm}" ?
   - Règles spécifiques selon "{$slotNorm}" :
     * "scan_fat" ou "fat" : lis le code MSAN (ex: GOD-PL124, OGA-PL51, COT-MSAN02) et la référence du boîtier FAT/PBO (ex: FAT04, FAT-164) ainsi que le port si visible.
     * "mesure_fat" ou "mesure_pto" : lis la valeur affichée sur l'écran du photomètre optique en dBm (toujours négative en FTTH GPON, ex: -18.45). Si la valeur est plus faible que -25.0 dBm (ex: -27.2 dBm), mets "conforme": false et signale une perte optique hors norme Celtiis (> -25 dBm requis).
     * "ont_sn" : lis le numéro de série (SN / PON SN) et l'adresse MAC de l'étiquette ONT.
     * "debit_wifi" : lis sur la capture Speedtest / nPerf / Fast.com le débit descendant (Download Mbps), montant (Upload Mbps) et le ping (ms).
     * "contrat_client" : vérifie que la fiche d'intervention/contrat est lisible ET qu'une signature manuscrite est présente ("signature_visible": true/false). Si la signature manque, mets "conforme": false et avertis le technicien.
     * "epi" : vérifie que le technicien porte bien un CASQUE de sécurité ("casque_visible": true/false) ET un GILET haute visibilité ("gilet_visible": true/false). Si l'un manque, mets "conforme": false et précise lequel manque.

Réponds UNIQUEMENT avec un JSON strict respectant cette structure exacte :
{
  "conforme": boolean,
  "alerte": string ou null (message court d'alerte actionnable si non conforme ou hors norme, sinon null),
  "resume": string (résumé court de 6 à 14 mots en français de ce qui a été lu ou validé),
  "extracted": {
    "msan": string ou null,
    "fat_ref": string ou null,
    "port": string ou null,
    "puissance_dbm": float ou null,
    "sn": string ou null,
    "mac": string ou null,
    "debit_descendant": string ou null,
    "debit_montant": string ou null,
    "debit_ping": string ou null,
    "signature_visible": boolean ou null,
    "casque_visible": boolean ou null,
    "gilet_visible": boolean ou null
  }
}
PROMPT;

        $url = 'https://api.openai.com/v1/chat/completions';
        $payload = [
            'model' => 'gpt-4o-mini',
            'messages' => [
                ['role' => 'system', 'content' => $systemPrompt],
                [
                    'role' => 'user',
                    'content' => [
                        [
                            'type' => 'text',
                            'text' => "Analyse ce cliché terrain correspondant au slot '{$slotNorm}'.",
                        ],
                        [
                            'type' => 'image_url',
                            'image_url' => [
                                'url' => $dataUri,
                                'detail' => $detailMode,
                            ],
                        ],
                    ],
                ],
            ],
            'temperature' => 0.1,
            'response_format' => ['type' => 'json_object'],
        ];

        $ch = curl_init();
        curl_setopt_array($ch, [
            CURLOPT_URL => $url,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($payload),
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $this->apiKey,
                'Content-Type: application/json',
            ],
            CURLOPT_TIMEOUT => 40,
        ]);

        $response = curl_exec($ch);
        $err = curl_error($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($err) {
            throw new \RuntimeException("Erreur réseau Chap IA Vision: {$err}");
        }

        $json = json_decode($response, true);
        if ($httpCode >= 400 || empty($json['choices'][0]['message']['content'])) {
            $msg = $json['error']['message'] ?? "Erreur HTTP {$httpCode}";
            throw new \RuntimeException("Chap IA Vision a renvoyé une erreur: {$msg}");
        }

        return json_decode($json['choices'][0]['message']['content'], true) ?: [];
    }

    /**
     * Pré-contrôle conformité complet d'un dossier avant clôture par le technicien.
     */
    public function auditDossierBeforeClose(array $dossier): array
    {
        $bloquants = [];
        $conseils = [];

        if (empty(trim((string) ($dossier['fat_ref'] ?? '')))) {
            $bloquants[] = 'Référence du boîtier FAT non renseignée (étape 02).';
        }
        if (empty(trim((string) ($dossier['port'] ?? '')))) {
            $bloquants[] = 'Port FAT utilisé non sélectionné (étape 02).';
        }

        $pFat = isset($dossier['puissance_fat_dbm']) && $dossier['puissance_fat_dbm'] !== '' ? (float) $dossier['puissance_fat_dbm'] : null;
        $pPto = isset($dossier['puissance_pto_dbm']) && $dossier['puissance_pto_dbm'] !== '' ? (float) $dossier['puissance_pto_dbm'] : null;
        if ($pPto === null) {
            $bloquants[] = 'Mesure optique à la PTO (dBm) manquante.';
        } else {
            if ($pPto > 0) {
                $conseils[] = "La puissance PTO ({$pPto} dBm) est positive : vérifiez s'il s'agit bien de -{$pPto} dBm.";
            } elseif ($pPto < -25.0) {
                $bloquants[] = "Signal PTO trop faible ({$pPto} dBm < -25 dBm requis par Celtiis) — risque élevé de rejet Conformité.";
            }
        }

        if ($pFat !== null && $pPto !== null && $pFat < 0 && $pPto < 0) {
            $perte = abs($pPto - $pFat);
            if ($perte > 2.5) {
                $conseils[] = sprintf('Perte en ligne élevée entre FAT et PTO (%.1f dB) : vérifiez les connecteurs ou courbures.', $perte);
            }
        }

        if (empty(trim((string) ($dossier['ont_sn'] ?? '')))) {
            $bloquants[] = 'Numéro de série (SN) du modem ONT manquant (étape 03).';
        }
        if (empty(trim((string) ($dossier['mac'] ?? '')))) {
            $conseils[] = 'Adresse MAC du modem ONT non renseignée.';
        }

        $lineaire = isset($dossier['lineaire_m']) ? (float) $dossier['lineaire_m'] : 0;
        if ($lineaire <= 0) {
            $conseils[] = 'Métrage linéaire de câble (m) à 0 ou non renseigné.';
        }

        $photosPrises = is_array($dossier['slots_photos'] ?? null) ? $dossier['slots_photos'] : [];
        $nbPhotosTotal = (int) ($dossier['nb_photos'] ?? count($photosPrises));
        $dossierCompletLegacy = $nbPhotosTotal >= 6 && empty(array_intersect($photosPrises, ['fat', 'mesure_pto', 'ont_sn', 'contrat_client']));

        $slotsCritiques = [
            'fat' => 'Boîtier FAT extérieur',
            'mesure_pto' => 'Photomètre à la PTO',
            'ont_sn' => 'Étiquette SN ONT',
            'contrat_client' => 'Contrat signé client',
        ];
        if (!$dossierCompletLegacy) {
            foreach ($slotsCritiques as $k => $lbl) {
                if (!in_array($k, $photosPrises, true)) {
                    $bloquants[] = "Photo obligatoire manquante : {$lbl} (étape 05).";
                }
            }
        } else {
            $conseils[] = "{$nbPhotosTotal} clichés terrain enregistrés (format historique sans étiquetage par slot).";
        }

        if (empty($dossier['has_signature']) && !$dossierCompletLegacy) {
            $bloquants[] = 'Signature tactile du client non apposée (étape 06).';
        }

        $penalite = (count($bloquants) * 18) + (count($conseils) * 6);
        $score = max(5, min(100, 100 - $penalite));
        $pret = count($bloquants) === 0;

        $message = $pret
            ? ($score >= 95
                ? 'Dossier 100% conforme aux normes Celtiis ! Vous pouvez clôturer sereinement.'
                : 'Dossier prêt pour la clôture avec quelques vérifications mineures suggérées.')
            : count($bloquants) . ' point(s) risquent d\'entraîner un rejet Conformité. Corrigez-les avant clôture.';

        return [
            'pret_cloture' => $pret,
            'score_conformite' => $score,
            'points_bloquants' => $bloquants,
            'conseils' => $conseils,
            'message' => $message,
        ];
    }

    /**
     * Appel générique GPT-4o-mini structuré JSON pour Chap IA Administration.
     */
    public function chatJson(string $systemPrompt, string $userPrompt, float $temperature = 0.2): array
    {
        if (!$this->isConfigured()) {
            throw new \RuntimeException("Clé API OpenAI non configurée sur le serveur.");
        }

        $payload = [
            'model' => 'gpt-4o-mini',
            'messages' => [
                ['role' => 'system', 'content' => $systemPrompt],
                ['role' => 'user', 'content' => $userPrompt],
            ],
            'temperature' => $temperature,
            'response_format' => ['type' => 'json_object'],
        ];

        $ch = curl_init('https://api.openai.com/v1/chat/completions');
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE),
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $this->apiKey,
                'Content-Type: application/json',
            ],
            CURLOPT_TIMEOUT => 45,
        ]);

        $response = curl_exec($ch);
        $err = curl_error($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($err) {
            throw new \RuntimeException("Erreur réseau Chap IA: {$err}");
        }

        $json = json_decode($response, true);
        if ($httpCode >= 400 || empty($json['choices'][0]['message']['content'])) {
            $msg = $json['error']['message'] ?? "Erreur HTTP {$httpCode}";
            throw new \RuntimeException("Chap IA a renvoyé une erreur: {$msg}");
        }

        return json_decode($json['choices'][0]['message']['content'], true) ?: [];
    }

    /**
     * Boucle conversationnelle OpenAI avec appel dynamique d'outils (Function Calling)
     * permettant à Chap IA d'interroger à la demande les données exactes de l'entreprise (0 hallucination).
     */
    public function chatWithTools(array $messages, array $tools, callable $toolExecutor, float $temperature = 0.1, int $maxRounds = 4): array
    {
        if (!$this->isConfigured()) {
            throw new \RuntimeException("Clé API OpenAI non configurée sur le serveur.");
        }

        $thread = $messages;

        for ($round = 0; $round <= $maxRounds; $round++) {
            $isFinalForced = ($round === $maxRounds);
            $payload = [
                'model' => 'gpt-4o-mini',
                'messages' => $thread,
                'temperature' => $temperature,
            ];

            if (!$isFinalForced && !empty($tools)) {
                $payload['tools'] = $tools;
                $payload['tool_choice'] = 'auto';
            } else {
                $payload['response_format'] = ['type' => 'json_object'];
            }

            $ch = curl_init('https://api.openai.com/v1/chat/completions');
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE),
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_HTTPHEADER => [
                    'Authorization: Bearer ' . $this->apiKey,
                    'Content-Type: application/json',
                ],
                CURLOPT_TIMEOUT => 45,
            ]);

            $response = curl_exec($ch);
            $err = curl_error($ch);
            $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);

            if ($err) {
                throw new \RuntimeException("Erreur réseau Chap IA: {$err}");
            }

            $json = json_decode($response, true);
            $choiceMsg = $json['choices'][0]['message'] ?? null;
            if ($httpCode >= 400 || !$choiceMsg) {
                $msg = $json['error']['message'] ?? "Erreur HTTP {$httpCode}";
                throw new \RuntimeException("Chap IA a renvoyé une erreur: {$msg}");
            }

            $toolCalls = $choiceMsg['tool_calls'] ?? [];
            if (!empty($toolCalls) && !$isFinalForced) {
                $thread[] = $choiceMsg;
                foreach ($toolCalls as $tc) {
                    $fnName = (string) ($tc['function']['name'] ?? '');
                    $rawArgs = (string) ($tc['function']['arguments'] ?? '{}');
                    $args = json_decode($rawArgs, true);
                    if (!is_array($args)) {
                        $args = [];
                    }

                    try {
                        $toolResult = $toolExecutor($fnName, $args);
                    } catch (\Throwable $e) {
                        $toolResult = ['erreur' => $e->getMessage()];
                    }

                    $thread[] = [
                        'role' => 'tool',
                        'tool_call_id' => $tc['id'],
                        'content' => json_encode($toolResult, JSON_UNESCAPED_UNICODE),
                    ];
                }
                continue;
            }

            $content = trim((string) ($choiceMsg['content'] ?? ''));
            if (str_starts_with($content, '```')) {
                $content = preg_replace('/^```(?:json)?\s*|\s*```$/s', '', $content);
            }
            $content = trim((string) $content);
            $decoded = json_decode($content, true);
            if (is_array($decoded) && isset($decoded['reponse'])) {
                return $decoded;
            }

            // Cas mixte : le modèle a écrit du texte libre PUIS collé un bloc JSON {"reponse": ...} à la fin
            $jsonPos = strpos($content, '{');
            if ($jsonPos !== false && str_contains($content, '"reponse"')) {
                $prefixText = trim(substr($content, 0, $jsonPos));
                $tail = substr($content, $jsonPos);
                $lastBrace = strrpos($tail, '}');
                if ($lastBrace !== false) {
                    $candidateJson = substr($tail, 0, $lastBrace + 1);
                    $candidateDecoded = json_decode($candidateJson, true);
                    if (is_array($candidateDecoded) && isset($candidateDecoded['reponse'])) {
                        if ($prefixText !== '' && mb_strlen($prefixText) > mb_strlen((string) $candidateDecoded['reponse'])) {
                            $candidateDecoded['reponse'] = $prefixText;
                        }
                        return $candidateDecoded;
                    }
                }
            }

            return [
                'reponse' => $content !== '' ? $content : 'Analyse terminée.',
                'chiffres_cles' => [],
                'tableau' => null,
                'recommandations' => [],
            ];
        }

        return [
            'reponse' => 'Analyse terminée.',
            'chiffres_cles' => [],
            'tableau' => null,
            'recommandations' => [],
        ];
    }
}
