<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Entreprise;
use App\Models\ModeleFiche;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

class FichesController extends Controller
{
    /**
     * GET /api/v1/fiches — Modèles de fiches de l'entreprise (crée les 2 défauts si absents).
     */
    public function index(Request $request)
    {
        $compte = Tenant::compte();
        $entrepriseId = $compte?->entreprise_id ?: 1;
        $this->ensureDefaultsForEntreprise($entrepriseId);

        $query = ModeleFiche::where('entreprise_id', $entrepriseId)
            ->orderBy('ordre')
            ->orderBy('id');

        if ($request->boolean('actives')) {
            $query->where('actif', true);
        }

        $entreprise = Entreprise::find($entrepriseId);

        return response()->json([
            'entreprise' => [
                'id' => $entreprise?->id ?? $entrepriseId,
                'nom' => $entreprise?->nom ?? 'Entreprise',
                'logo_url' => $entreprise?->logo_url ?? null,
            ],
            'fiches' => $query->get(),
        ]);
    }

    /**
     * POST /api/v1/fiches — Crée un modèle de fiche personnalisé pour l'entreprise.
     */
    public function store(Request $request)
    {
        $compte = Tenant::compte();
        $entrepriseId = $compte?->entreprise_id ?: 1;

        $data = $request->validate([
            'titre' => 'required|string|max:180',
            'description' => 'nullable|string|max:255',
            'actif' => 'boolean',
            'schema_json' => 'required|array',
        ]);

        $code = 'custom_' . Str::slug($data['titre'], '_') . '_' . substr(Str::uuid()->toString(), 0, 6);

        $fiche = ModeleFiche::create([
            'entreprise_id' => $entrepriseId,
            'code' => substr($code, 0, 64),
            'titre' => trim($data['titre']),
            'description' => $data['description'] ?? null,
            'type' => 'custom',
            'actif' => $data['actif'] ?? true,
            'ordre' => 20,
            'schema_json' => $data['schema_json'],
        ]);

        return response()->json(['fiche' => $fiche], 201);
    }

    /**
     * PUT /api/v1/fiches/{id} — Active/désactive ou modifie une fiche.
     */
    public function update(Request $request, int $id)
    {
        $compte = Tenant::compte();
        $entrepriseId = $compte?->entreprise_id ?: 1;

        $fiche = ModeleFiche::where('entreprise_id', $entrepriseId)->findOrFail($id);

        $data = $request->validate([
            'titre' => 'sometimes|string|max:180',
            'description' => 'nullable|string|max:255',
            'actif' => 'sometimes|boolean',
            'ordre' => 'sometimes|integer',
            'schema_json' => 'sometimes|array',
        ]);

        $fiche->update($data);

        return response()->json(['fiche' => $fiche]);
    }

    /**
     * DELETE /api/v1/fiches/{id} — Supprime un modèle personnalisé (les défauts se désactivent).
     */
    public function destroy(int $id)
    {
        $compte = Tenant::compte();
        $entrepriseId = $compte?->entreprise_id ?: 1;

        $fiche = ModeleFiche::where('entreprise_id', $entrepriseId)->findOrFail($id);
        if ($fiche->type !== 'custom') {
            return response()->json(['error' => 'Les fiches par défaut ne peuvent pas être supprimées, désactivez-les simplement.'], 422);
        }

        $fiche->delete();
        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/v1/entreprise/logo — Upload du logo officiel de l'entreprise.
     */
    public function uploadLogo(Request $request)
    {
        $request->validate([
            'logo' => 'required|image|max:4096',
        ]);

        $compte = Tenant::compte();
        $entrepriseId = $compte?->entreprise_id ?: 1;
        $entreprise = Entreprise::findOrFail($entrepriseId);

        $dir = storage_path('app/public/logos');
        if (!is_dir($dir)) {
            @mkdir($dir, 0755, true);
        }

        $file = $request->file('logo');
        $ext = $file->getClientOriginalExtension() ?: 'png';
        $filename = 'ent_' . $entrepriseId . '_' . time() . '.' . $ext;
        $file->move($dir, $filename);

        $url = '/storage/logos/' . $filename;
        $entreprise->logo_url = $url;
        $entreprise->save();

        return response()->json(['logo_url' => $url, 'entreprise' => $entreprise]);
    }

    /**
     * POST /api/v1/fiches/analyser-ia — Décompose une fiche (image, Word .docx ou texte) en schéma interactif via IA.
     */
    public function analyserIa(Request $request)
    {
        $apiKey = env('OPENAI_API_KEY');
        if (!$apiKey) {
            return response()->json(['error' => 'Clé OpenAI non configurée sur le serveur.'], 500);
        }

        $systemPrompt = <<<PROMPT
Tu es un expert en numérisation de formulaires d'intervention et fiches client (télécoms, BTP, maintenance).
On te fournit soit l'image d'une fiche papier, soit le texte extrait d'un document Word/PDF.
Décompose ce document en un JSON strict utilisable pour générer un formulaire numérique interactif à remplir et signer sur mobile :
{
  "titre": "Titre exact du document",
  "description": "Courte description (1 phrase)",
  "declaration": "Texte d'engagement ou de déclaration avant signature (si présent dans le document, sinon null)",
  "sections": [
    {
      "titre": "Nom de la section (ex: Informations Client, Points de contrôle, Équipements...)",
      "champs": [
        {
          "id": "identifiant_snake_case_unique",
          "label": "Libellé exact de la question ou du champ",
          "type": "text | textarea | yesno | checkbox | rating10 | date | select",
          "options": ["Option 1", "Option 2"],
          "required": false
        }
      ]
    }
  ],
  "signatures": ["client", "technicien"]
}
RÈGLES :
1. Garde tous les champs utiles du document original dans l'ordre logique.
2. Pour les grilles Oui/Non ou Conforme/Non conforme, utilise type="yesno".
3. Pour les notes /10 ou satisfaction, utilise type="rating10" ou type="select" avec les options exactes.
4. Réponds UNIQUEMENT avec le JSON valide.
PROMPT;

        try {
            $userContent = [];

            if ($request->hasFile('fichier')) {
                $file = $request->file('fichier');
                $ext = strtolower($file->getClientOriginalExtension() ?: '');
                $mime = $file->getMimeType() ?: '';

                if (str_starts_with($mime, 'image/') || in_array($ext, ['jpg', 'jpeg', 'png', 'webp'], true)) {
                    $b64 = base64_encode(file_get_contents($file->getRealPath()));
                    $dataUrl = "data:{$mime};base64,{$b64}";
                    $userContent[] = ['type' => 'text', 'text' => 'Analyse cette fiche papier et transforme-la en formulaire JSON structuré.'];
                    $userContent[] = ['type' => 'image_url', 'image_url' => ['url' => $dataUrl]];
                } elseif ($ext === 'docx' && class_exists(\ZipArchive::class)) {
                    $zip = new \ZipArchive();
                    if ($zip->open($file->getRealPath()) === true) {
                        $xml = $zip->getFromName('word/document.xml') ?: '';
                        $zip->close();
                        $text = trim(preg_replace('/\s+/', ' ', strip_tags(str_replace(['</w:p>', '</w:tr>', '</w:tc>'], ["\n", "\n", " | "], $xml))));
                        $userContent[] = ['type' => 'text', 'text' => "Contenu du document Word :\n" . mb_substr($text, 0, 12000)];
                    } else {
                        return response()->json(['error' => 'Impossible de lire le fichier Word (.docx).'], 422);
                    }
                } else {
                    $raw = file_get_contents($file->getRealPath());
                    $userContent[] = ['type' => 'text', 'text' => "Contenu du document :\n" . mb_substr($raw, 0, 12000)];
                }
            } elseif ($request->filled('texte')) {
                $userContent[] = ['type' => 'text', 'text' => "Description / contenu de la fiche :\n" . $request->input('texte')];
            } else {
                return response()->json(['error' => 'Veuillez joindre une image/fichier Word ou décrire la fiche.'], 422);
            }

            $ch = curl_init('https://api.openai.com/v1/chat/completions');
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 60,
                CURLOPT_HTTPHEADER => [
                    'Authorization: Bearer ' . $apiKey,
                    'Content-Type: application/json',
                ],
                CURLOPT_POSTFIELDS => json_encode([
                    'model' => 'gpt-4o-mini',
                    'messages' => [
                        ['role' => 'system', 'content' => $systemPrompt],
                        ['role' => 'user', 'content' => count($userContent) === 1 && $userContent[0]['type'] === 'text' ? $userContent[0]['text'] : $userContent],
                    ],
                    'temperature' => 0.15,
                    'response_format' => ['type' => 'json_object'],
                ]),
            ]);

            $res = curl_exec($ch);
            $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $err = curl_error($ch);
            curl_close($ch);

            if ($err || $code >= 400) {
                Log::error("FichesController@analyserIa failed: HTTP {$code} {$err} {$res}");
                return response()->json(['error' => "L'analyse IA a échoué (HTTP {$code})."], 500);
            }

            $json = json_decode($res, true);
            $content = $json['choices'][0]['message']['content'] ?? '';
            $schema = json_decode($content, true);

            if (!is_array($schema) || empty($schema['sections'])) {
                return response()->json(['error' => 'Réponse IA invalide, réessayez ou composez manuellement.'], 422);
            }

            return response()->json(['schema' => $schema]);
        } catch (\Throwable $e) {
            Log::error('FichesController@analyserIa exception: ' . $e->getMessage());
            return response()->json(['error' => 'Erreur analyse IA : ' . $e->getMessage()], 500);
        }
    }

    private function ensureDefaultsForEntreprise(int $entrepriseId): void
    {
        if (ModeleFiche::where('entreprise_id', $entrepriseId)->count() > 0) {
            return;
        }

        ModeleFiche::create([
            'entreprise_id' => $entrepriseId,
            'code' => 'sbin',
            'titre' => 'Fiche Mise en Service (SBIN / FTTH)',
            'description' => 'Fiche technique de mise en service et réception client.',
            'type' => 'builtin_sbin',
            'actif' => true,
            'ordre' => 1,
            'schema_json' => null,
        ]);

        ModeleFiche::create([
            'entreprise_id' => $entrepriseId,
            'code' => 'satisfaction',
            'titre' => 'Fiche Évaluation Satisfaction Client (ENR-02)',
            'description' => 'Enquête de satisfaction, engagement qualité et signatures client/technicien.',
            'type' => 'builtin_satisfaction',
            'actif' => true,
            'ordre' => 2,
            'schema_json' => null,
        ]);
    }
}
