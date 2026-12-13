<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Article;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Catalogue d'articles — nécessaire aux endpoints stock §17.3.
 * Lecture : tous les rôles. Écriture : admin/gestionnaire (route).
 */
class ArticlesController extends Controller
{
    public function index(Request $request)
    {
        $query = Article::query()->orderBy('code');

        if ($request->filled('q')) {
            $query->where(fn ($q) => $q
                ->where('code', 'like', "%{$request->q}%")
                ->orWhere('libelle', 'like', "%{$request->q}%"));
        }

        return $query->paginate(50);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'code' => [
                'required', 'string', 'max:50',
                Rule::unique('articles')->withoutTrashed()
                    ->where('entreprise_id', Tenant::entrepriseId()),
            ],
            'libelle' => 'required|string|max:255',
            'unite' => 'nullable|string|max:20',
        ]);

        if (str_starts_with(strtoupper($data['code']), 'CPC') && (empty($data['unite']) || strtolower($data['unite']) === 'm')) {
            $data['unite'] = 'pièce';
        }

        $article = Article::create($data);
        $entrepriseId = Tenant::entrepriseId();

        // Initialiser le stock central et le stock des équipes actives
        $initialQte = (int) ($request->input('quantite_initiale') ?? $request->input('quantite') ?? 0);
        $centralStock = \App\Models\Stock::firstOrCreate([
            'entreprise_id' => $entrepriseId,
            'article_id' => $article->id,
            'proprietaire_type' => 'central',
            'proprietaire_id' => \App\Models\Stock::CENTRAL,
        ], ['quantite' => max(0, $initialQte)]);

        if ($initialQte > 0) {
            $centralStock->quantite = $initialQte;
            $centralStock->save();
            \App\Models\MouvementStock::create([
                'entreprise_id' => $entrepriseId,
                'article_id' => $article->id,
                'de_type' => 'exterieur',
                'de_id' => 0,
                'vers_type' => 'central',
                'vers_id' => \App\Models\Stock::CENTRAL,
                'quantite' => $initialQte,
                'motif' => 'stock_initial_creation',
                'par' => Tenant::compte()?->id ?? 1,
            ]);
        }

        $equipes = \App\Models\Equipe::where('actif', true)->get();
        foreach ($equipes as $eq) {
            \App\Models\Stock::firstOrCreate([
                'entreprise_id' => $entrepriseId,
                'article_id' => $article->id,
                'proprietaire_type' => 'equipe',
                'proprietaire_id' => $eq->id,
            ], ['quantite' => 0]);
        }

        return response()->json($article, 201);
    }

    public function update(Request $request, string $id)
    {
        $article = Article::findOrFail($id);

        $data = $request->validate([
            'code' => [
                'sometimes', 'string', 'max:50',
                Rule::unique('articles')->withoutTrashed()
                    ->where('entreprise_id', Tenant::entrepriseId())
                    ->ignore($article->id),
            ],
            'libelle' => 'sometimes|string|max:255',
            'unite' => 'nullable|string|max:20',
        ]);

        $article->update($data);

        return $article;
    }

    public function destroy(string $id)
    {
        $article = Article::findOrFail($id);
        $totalRestant = (int) \App\Models\Stock::withoutGlobalScopes()
            ->where('article_id', $article->id)
            ->where('quantite', '>', 0)
            ->sum('quantite');

        if ($totalRestant > 0) {
            return response()->json([
                'error' => "Impossible de supprimer l'article {$article->code} : il reste {$totalRestant} unité(s) en stock. Mettez le stock à 0 avant de supprimer.",
            ], 422);
        }

        \App\Models\Stock::withoutGlobalScopes()->where('article_id', $article->id)->delete();
        \App\Models\AlerteStock::withoutGlobalScopes()->where('article_id', $article->id)->delete();

        try {
            $codeMap = [
                'ONT' => 'ont', 'PTO' => 'pto', 'JAR' => 'jarretiere', 'PIT' => 'piton',
                'CHE' => 'cheville', '1FO' => 'fibre_1fo', 'CRO' => 'crochets',
                'CT_13' => 'traverse_13t', 'CT_15' => 'traverse_15t',
                'PIN' => 'pince', 'SUS' => 'susp', 'CON' => 'connecteur', 'CLO' => 'closer',
            ];
            $desig = $codeMap[strtoupper((string) $article->code)] ?? strtolower((string) $article->code);
            \Illuminate\Support\Facades\DB::connection()->getPdo()
                ->prepare('DELETE FROM stock WHERE designation = ?')
                ->execute([$desig]);
        } catch (\Throwable $e) {}

        $article->delete();

        return response()->json(['statut' => 'supprime']);
    }
}
