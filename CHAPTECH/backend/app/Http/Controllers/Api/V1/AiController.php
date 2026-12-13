<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Services\OpenAiService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

class AiController extends Controller
{
    protected OpenAiService $openAi;

    public function __construct(OpenAiService $openAi)
    {
        $this->openAi = $openAi;
    }

    /**
     * Analyse vocale ou textuelle d'un compte-rendu d'intervention
     * POST /api/v1/ai/voice-form
     */
    public function voiceForm(Request $request)
    {
        try {
            $transcribedText = null;

            if ($request->hasFile('audio')) {
                $file = $request->file('audio');
                $tempPath = $file->getRealPath();
                $originalName = $file->getClientOriginalName() ?: 'voice.webm';
                $transcribedText = $this->openAi->transcribeAudio($tempPath, $originalName);
            } elseif ($request->filled('text')) {
                $transcribedText = $request->input('text');
            } else {
                return response()->json([
                    'success' => false,
                    'message' => 'Fichier audio ou texte requis pour l\'analyse IA.',
                ], 422);
            }

            if (empty(trim($transcribedText))) {
                return response()->json([
                    'success' => false,
                    'message' => 'L\'audio est inaudible ou aucun mot n\'a été détecté.',
                ], 422);
            }

            $result = $this->openAi->parseVoiceText($transcribedText);

            return response()->json([
                'success' => true,
                'text' => $result['raw_text'],
                'data' => $result['data'],
            ]);
        } catch (\Throwable $e) {
            Log::error("AiController@voiceForm error: " . $e->getMessage());
            return response()->json([
                'success' => false,
                'message' => 'Erreur IA lors du traitement vocal : ' . $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Scan d'étiquette routeur par vision IA
     * POST /api/v1/ai/scan-router
     */
    public function scanRouter(Request $request)
    {
        try {
            if (!$request->hasFile('image')) {
                return response()->json([
                    'success' => false,
                    'message' => 'Photo de l\'étiquette requise.',
                ], 422);
            }

            $file = $request->file('image');
            $tempPath = $file->getRealPath();

            $result = $this->openAi->scanRouterLabel($tempPath);

            return response()->json([
                'success' => true,
                'result' => $result,
            ]);
        } catch (\Throwable $e) {
            Log::error("AiController@scanRouter error: " . $e->getMessage());
            return response()->json([
                'success' => false,
                'message' => 'Erreur IA lors du scan routeur : ' . $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Analyse automatique Chap IA Vision d'une photo terrain (Photomètre, FAT, ONT, Débit, Contrat, EPI)
     * POST /api/v1/ai/analyze-field-photo
     */
    public function analyzeFieldPhoto(Request $request)
    {
        try {
            if (!$request->hasFile('image')) {
                return response()->json([
                    'success' => false,
                    'message' => 'Photo requise pour l\'analyse Chap IA Vision.',
                ], 422);
            }

            $slot = (string) $request->input('slot', 'terrain');
            $tempPath = $request->file('image')->getRealPath();
            $analysis = $this->openAi->analyzeFieldPhoto($tempPath, $slot);

            return response()->json([
                'success' => true,
                'slot' => $slot,
                'analysis' => $analysis,
            ]);
        } catch (\Throwable $e) {
            Log::error("AiController@analyzeFieldPhoto error: " . $e->getMessage());
            return response()->json([
                'success' => false,
                'message' => 'Analyse IA indisponible : ' . $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Audit rapide Chap IA avant clôture d'un dossier terrain
     * POST /api/v1/ai/audit-dossier
     */
    public function auditDossier(Request $request)
    {
        try {
            $result = $this->openAi->auditDossierBeforeClose($request->all());
            return response()->json([
                'success' => true,
                'audit' => $result,
            ]);
        } catch (\Throwable $e) {
            Log::error("AiController@auditDossier error: " . $e->getMessage());
            return response()->json([
                'success' => false,
                'message' => 'Audit IA indisponible : ' . $e->getMessage(),
            ], 500);
        }
    }
}
