<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Article;
use App\Models\Equipe;
use App\Models\Operation;
use App\Models\Stock;
use App\Models\Ville;
use App\Services\StockService;
use App\Support\Tenant\Tenant;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Stock §5 : les contrôleurs ne touchent jamais la table stocks —
 * tout passe par StockService (journal + transaction + verrous).
 * Idempotence via operations.uuid (§16.2).
 */
class StockController extends Controller
{
    /**
     * GET /api/v1/stock?equipe=N | ?central=1
     * Terrain (chef/technicien) : uniquement le stock de sa propre équipe.
     * Console (admin/gestionnaire) : n'importe quelle équipe ou le central.
     */
    public function index(Request $request)
    {
        $request->validate([
            'equipe' => 'nullable|integer',
            'ville' => 'nullable|integer',
            'central' => 'nullable|boolean',
        ]);

        $compte = Tenant::compte();
        $query = Stock::with('article')->orderBy('proprietaire_type');
        $entrepriseId = Tenant::entrepriseId() ?? ($compte?->entreprise_id ?: 1);

        $targetEquipeId = null;
        if (in_array($compte->role, ['chef', 'technicien'], true)) {
            $targetEquipeId = DemandesDotationController::resoudreEquipeId($compte) ?? 0;
        } elseif ($request->filled('equipe')) {
            Equipe::findOrFail($request->equipe); // TenantScope → 404 si étranger
            $targetEquipeId = (int)$request->equipe;
        }

        if ($targetEquipeId) {
            $articles = Article::all();
            foreach ($articles as $art) {
                Stock::firstOrCreate([
                    'entreprise_id' => $entrepriseId,
                    'article_id' => $art->id,
                    'proprietaire_type' => 'equipe',
                    'proprietaire_id' => $targetEquipeId,
                ], ['quantite' => 0]);
            }
            $query->where('proprietaire_type', 'equipe')
                ->where('proprietaire_id', $targetEquipeId);
        } elseif ($request->filled('ville')) {
            Ville::findOrFail($request->ville);
            $query->where('proprietaire_type', 'ville')
                ->where('proprietaire_id', $request->ville);
        } elseif ($request->boolean('central')) {
            $articles = Article::all();
            foreach ($articles as $art) {
                Stock::firstOrCreate([
                    'entreprise_id' => $entrepriseId,
                    'article_id' => $art->id,
                    'proprietaire_type' => 'central',
                    'proprietaire_id' => Stock::CENTRAL,
                ], ['quantite' => 0]);
            }
            $query->where('proprietaire_type', 'central')
                ->where('proprietaire_id', Stock::CENTRAL);
        }

        return $query->get();
    }

    /**
     * POST /api/v1/stock/mouvements — un mouvement idempotent.
     * uuid = identifiant d'opération client → renvoi réseau = même résultat.
     */
    public function mouvement(Request $request)
    {
        $data = $request->validate([
            'uuid' => 'required|uuid',
            'article_id' => 'required|integer',
            'de_type' => 'required|in:central,ville,equipe,exterieur',
            'de_id' => 'required|integer|min:0',
            'vers_type' => 'required|in:central,ville,equipe,exterieur',
            'vers_id' => 'required|integer|min:0',
            'quantite' => 'required|integer|min:1',
            'motif' => 'required|string|max:50',
            'intervention_id' => 'nullable|uuid',
        ]);

        $compte = Tenant::compte();

        // Sécurité anti-gruge : un gestionnaire ne peut pas imputer du matériel directement à une équipe sans signature du Chef sur Bordereau
        if ($compte->role === 'gestionnaire' && $data['vers_type'] === 'equipe') {
            return response()->json([
                'error' => 'Imputation directe interdite : veuillez émettre un Bordereau sur une Demande de dotation afin que le Chef d\'équipe vérifie et signe la réception.',
            ], 403);
        }

        // Règle de stock multi-villes (§3, §5 PLAN.md) :
        // Le gestionnaire de base est le SEUL à alimenter les villes (central -> ville)
        // et tout transfert entre villes passe obligatoirement par lui.
        // Le gestionnaire de ville ne peut distribuer que depuis sa ville vers ses équipes.
        if ($compte->isDeVille()) {
            if ($data['de_type'] === 'central') {
                return response()->json(['error' => 'Seul le gestionnaire de base peut sortir du matériel du stock central.'], 403);
            }
            if ($data['de_type'] === 'ville' && (int) $data['de_id'] !== (int) $compte->ville_id) {
                return response()->json(['error' => 'Action non autorisée sur un dépôt d\'une autre ville.'], 403);
            }
            if ($data['vers_type'] === 'ville' && (int) $data['vers_id'] !== (int) $compte->ville_id) {
                return response()->json(['error' => 'Transfert inter-villes réservé au gestionnaire de base.'], 403);
            }
        }

        $article = Article::findOrFail($data['article_id']);
        // Vérification des propriétaires
        foreach ([$data['de_type'], $data['vers_type']] as $i => $type) {
            $id = $i === 0 ? $data['de_id'] : $data['vers_id'];
            if ($type === 'equipe') {
                Equipe::findOrFail($id);
            } elseif ($type === 'ville') {
                Ville::findOrFail($id);
            }
        }

        // Opération + mouvement dans UNE transaction : si le mouvement
        // échoue, la ligne operations est rollbackée → le retry ré-applique
        // au lieu de renvoyer deja_applique sur un effet jamais produit.
        $resultat = DB::transaction(function () use ($data, $article) {
            $operation = $this->operationIdempotente($data);
            if (!$operation->wasRecentlyCreated) {
                return ['deja' => true, 'resultat' => $operation->resultat];
            }

            $mouvement = app(StockService::class)->mouvement(
                $article->id, $data['de_type'], $data['de_id'],
                $data['vers_type'], $data['vers_id'], $data['quantite'],
                Tenant::compte()->id, $data['motif'], $operation->id,
                $data['intervention_id'] ?? null
            );

            $operation->update(['resultat' => ['mouvement_id' => $mouvement->id]]);
            return ['deja' => false, 'mouvement' => $mouvement];
        });

        if ($resultat['deja']) {
            return response()->json([
                'statut' => 'deja_applique',
                'resultat' => $resultat['resultat'],
            ]);
        }

        return response()->json(['mouvement' => $resultat['mouvement']], 201);
    }

    /**
     * POST /api/v1/stock/import — import en lot extérieur -> central.
     * Réservé console (role:admin,gestionnaire sur la route).
     */
    public function import(Request $request)
    {
        $data = $request->validate([
            'uuid' => 'required|uuid',
            'lignes' => 'required|array|min:1',
            'lignes.*.article_id' => 'required|integer',
            'lignes.*.quantite' => 'required|integer|min:1',
        ]);

        // Idem : import en lot atomique — tout ou rien, jamais un
        // demi-import marqué deja_applique.
        $resultat = DB::transaction(function () use ($data) {
            $operation = $this->operationIdempotente($data, 'import_stock');
            if (!$operation->wasRecentlyCreated) {
                return ['deja' => true, 'resultat' => $operation->resultat];
            }

            $service = app(StockService::class);
            $mouvements = [];
            foreach ($data['lignes'] as $ligne) {
                $article = Article::findOrFail($ligne['article_id']);
                $mouvements[] = $service->mouvement(
                    $article->id, 'exterieur', 0, 'central', Stock::CENTRAL,
                    $ligne['quantite'], Tenant::compte()->id, 'import',
                    $operation->id
                )->id;
            }

            $operation->update(['resultat' => ['mouvements' => $mouvements]]);
            \App\Models\AuditLog::ecrire('import_stock', 'stock', null, [
                'nb_lignes' => count($data['lignes']),
            ]);
            return ['deja' => false, 'mouvements' => $mouvements];
        });

        if ($resultat['deja']) {
            return response()->json([
                'statut' => 'deja_applique',
                'resultat' => $resultat['resultat'],
            ]);
        }

        return response()->json(['mouvements' => $resultat['mouvements']], 201);
    }

    /**
     * POST /api/v1/stock/ajustement — ajustement direct de stock (ex: inventaire central).
     */
    public function ajustement(Request $request)
    {
        $data = $request->validate([
            'article_id' => 'required|integer|exists:articles,id',
            'proprietaire_type' => 'required|in:central,ville,equipe',
            'proprietaire_id' => 'nullable|integer',
            'quantite' => 'required|numeric|min:0',
            'motif' => 'nullable|string|max:255',
        ]);

        $compte = Tenant::compte();

        // Sécurité anti-gruge : un gestionnaire ne peut pas modifier directement le stock d'une équipe sans signature du Chef sur Bordereau
        if ($compte->role === 'gestionnaire' && $data['proprietaire_type'] === 'equipe') {
            return response()->json([
                'error' => 'Ajustement direct sur une équipe interdit au gestionnaire : toute dotation équipe nécessite une demande du Chef et sa signature sur Bordereau.',
            ], 403);
        }
        $entrepriseId = Tenant::entrepriseId() ?? ($compte?->entreprise_id ?: 1);
        $article = Article::findOrFail($data['article_id']);
        $type = $data['proprietaire_type'];
        $id = $type === 'central' ? Stock::CENTRAL : (int)($data['proprietaire_id'] ?? 0);
        $nouvelleQte = (float)$data['quantite'];
        $motif = $data['motif'] ?: 'Ajustement inventaire physique';

        return DB::transaction(function () use ($article, $type, $id, $nouvelleQte, $compte, $entrepriseId, $motif) {
            $stock = Stock::withoutGlobalScopes()
                ->where('entreprise_id', $entrepriseId)
                ->where('article_id', $article->id)
                ->where('proprietaire_type', $type)
                ->where('proprietaire_id', $id)
                ->lockForUpdate()
                ->first();

            $ancienneQte = $stock ? (float)$stock->quantite : 0;
            $delta = $nouvelleQte - $ancienneQte;

            if ($stock) {
                $stock->quantite = $nouvelleQte;
                $stock->save();
            } else {
                $stock = Stock::create([
                    'entreprise_id' => $entrepriseId,
                    'article_id' => $article->id,
                    'proprietaire_type' => $type,
                    'proprietaire_id' => $id,
                    'quantite' => $nouvelleQte,
                ]);
            }

            // Créer une opération traçable (§5 journal immuable)
            $operation = \App\Models\Operation::create([
                'entreprise_id' => $entrepriseId,
                'compte_id' => $compte?->id ?: 1,
                'uuid' => (string) \Illuminate\Support\Str::uuid(),
                'type' => 'ajustement_stock',
                'payload' => [
                    'article_id' => $article->id,
                    'type' => $type,
                    'id' => $id,
                    'ancienne_quantite' => $ancienneQte,
                    'nouvelle_quantite' => $nouvelleQte,
                    'delta' => $delta,
                    'motif' => $motif,
                ],
                'applique_le' => now(),
            ]);

            // Enregistrer dans le journal des mouvements
            if ($delta != 0) {
                \App\Models\MouvementStock::create([
                    'entreprise_id' => $entrepriseId,
                    'article_id' => $article->id,
                    'de_type' => $delta > 0 ? 'exterieur' : $type,
                    'de_id' => $delta > 0 ? 0 : $id,
                    'vers_type' => $delta > 0 ? $type : 'rebut',
                    'vers_id' => $delta > 0 ? $id : 0,
                    'quantite' => abs($delta),
                    'motif' => substr($motif, 0, 40),
                    'par' => $compte?->id ?: 1,
                    'operation_id' => $operation->id,
                ]);
            }

            \App\Models\AuditLog::ecrire('ajustement_stock', 'stock', $stock->id, [
                'article' => $article->code,
                'ancienne_quantite' => $ancienneQte,
                'nouvelle_quantite' => $nouvelleQte,
                'delta' => $delta,
                'motif' => $motif,
            ]);

            app(StockService::class)->suivreAlerte($article->id, $type, $id, (int) $nouvelleQte, $entrepriseId);

            if ($type === 'equipe' && $id > 0) {
                StockService::syncFibreTrackTeamStock($article->id, $id, (int) $nouvelleQte);
            }

            return response()->json([
                'succes' => true,
                'message' => 'Stock mis à jour avec succès.',
                'stock' => $stock->load('article'),
            ]);
        });
    }

    /**
     * POST /api/v1/stock/dotation-lot — attribution 1-clic d'un lot de matériel à une équipe terrain (§5).
     */
    public function dotationLot(Request $request)
    {
        $data = $request->validate([
            'vers_type' => 'nullable|in:equipe,ville',
            'equipe_id' => 'nullable|integer',
            'ville_id' => 'nullable|integer',
            'lignes' => 'required|array|min:1',
            'lignes.*.article_id' => 'required|integer',
            'lignes.*.quantite' => 'required|integer|min:1',
            'de_type' => 'nullable|in:central,ville',
            'de_id' => 'nullable|integer',
            'motif' => 'nullable|string|max:50',
        ]);

        $versType = $data['vers_type'] ?? 'equipe';
        $compte = Tenant::compte();

        // Sécurité anti-gruge : un gestionnaire doit passer par une Demande de dotation du Chef + Bordereau signé pour les équipes
        if ($versType === 'equipe' && $compte->role === 'gestionnaire') {
            return response()->json([
                'error' => 'Dotation directe bloquée : le Chef d\'équipe doit d\'abord lancer une demande de dotation sur l\'APK, puis vous émettez le Bordereau qu\'il devra signer.',
            ], 403);
        }

        if ($versType === 'ville') {
            if (empty($data['ville_id'])) {
                return response()->json(['error' => 'Veuillez sélectionner la ville bénéficiaire.'], 422);
            }
            if ($compte->isDeVille()) {
                return response()->json(['error' => 'Seul l\'administrateur ou le gestionnaire central peut doter un dépôt de ville.'], 403);
            }
            $cible = Ville::findOrFail($data['ville_id']);
        } else {
            if (empty($data['equipe_id'])) {
                return response()->json(['error' => 'Veuillez sélectionner l\'équipe bénéficiaire.'], 422);
            }
            $cible = Equipe::findOrFail($data['equipe_id']);
        }

        $deType = $data['de_type'] ?? ($compte->isDeVille() ? 'ville' : 'central');
        $deId = $deType === 'central' ? Stock::CENTRAL : ($data['de_id'] ?? $compte->ville_id ?? 0);
        $motif = $data['motif'] ?? ($versType === 'ville' ? 'dotation_ville' : 'dotation_equipe');

        if ($compte->isDeVille() && $deType === 'central') {
            return response()->json(['error' => 'Seul le gestionnaire de base peut sortir du matériel du central.'], 403);
        }

        $service = app(StockService::class);
        $mouvements = [];

        DB::transaction(function () use ($data, $service, $deType, $deId, $versType, $cible, $motif, $compte, &$mouvements) {
            foreach ($data['lignes'] as $ligne) {
                $article = Article::findOrFail($ligne['article_id']);
                $opUuid = (string) Str::uuid();
                $op = Operation::create([
                    'entreprise_id' => Tenant::entrepriseId(),
                    'compte_id' => $compte->id,
                    'uuid' => $opUuid,
                    'type' => $versType === 'ville' ? 'dotation_ville' : 'dotation_equipe',
                    'payload' => [
                        'article_id' => $article->id,
                        'quantite' => $ligne['quantite'],
                        $versType === 'ville' ? 'ville_id' : 'equipe_id' => $cible->id,
                    ],
                    'applique_le' => now(),
                ]);

                $mvt = $service->mouvement(
                    $article->id,
                    $deType,
                    (int) $deId,
                    $versType,
                    $cible->id,
                    (int) $ligne['quantite'],
                    $compte->id,
                    $motif,
                    $op->id
                );
                $mouvements[] = $mvt->id;
            }
        });

        \App\Models\AuditLog::ecrire('dotation_lot', $versType, $cible->id, [
            'cible_nom' => $cible->nom,
            'vers_type' => $versType,
            'nb_articles' => count($mouvements),
            'motif' => $motif,
        ]);

        return response()->json([
            'success' => true,
            'message' => count($mouvements) . ' article(s) attribué(s) ' . ($versType === 'ville' ? 'au dépôt de ' : 'à l\'équipe ') . $cible->nom,
            'mouvements' => $mouvements,
        ], 201);
    }

    /**
     * GET /api/v1/stock/equipes-resume — vue consolidée temps réel du stock de toutes les équipes
     * Permet au gestionnaire de stock de surveiller l'évolution et les consommations terrain par équipe.
     */
    public function equipesResume(Request $request)
    {
        $compte = Tenant::compte();
        $entrepriseId = Tenant::entrepriseId() ?? ($compte?->entreprise_id ?: 1);

        $equipes = Equipe::where('entreprise_id', $entrepriseId)
            ->where('actif', 1)
            ->orderBy('nom')
            ->get();

        $articles = Article::where('entreprise_id', $entrepriseId)
            ->orderBy('id')
            ->get();

        $allStocks = Stock::where('entreprise_id', $entrepriseId)
            ->where('proprietaire_type', 'equipe')
            ->get()
            ->groupBy('proprietaire_id');

        $derniersMouvements = \App\Models\MouvementStock::with(['article', 'intervention'])
            ->where('entreprise_id', $entrepriseId)
            ->where(function ($q) {
                $q->where('de_type', 'equipe')->orWhere('vers_type', 'equipe');
            })
            ->latest('id')
            ->limit(200)
            ->get();

        $res = [];
        foreach ($equipes as $eq) {
            $stocksEq = $allStocks->get($eq->id, collect());
            $articlesResume = [];
            $nbFaibles = 0;
            $nbRuptures = 0;
            $totalArticles = 0;

            foreach ($articles as $art) {
                $st = $stocksEq->firstWhere('article_id', $art->id);
                $qte = $st ? (int)$st->quantite : 0;
                $statut = 'normal';
                if ($qte <= 0) {
                    $statut = 'rupture';
                    $nbRuptures++;
                } elseif ($qte <= 5) {
                    $statut = 'faible';
                    $nbFaibles++;
                }
                $totalArticles += $qte;

                $articlesResume[] = [
                    'article_id' => $art->id,
                    'code' => $art->code,
                    'libelle' => $art->libelle,
                    'unite' => $art->unite,
                    'quantite' => $qte,
                    'statut' => $statut,
                ];
            }

            $mvtsEq = $derniersMouvements->filter(function ($m) use ($eq) {
                return ($m->de_type === 'equipe' && (int)$m->de_id === (int)$eq->id)
                    || ($m->vers_type === 'equipe' && (int)$m->vers_id === (int)$eq->id);
            })->take(10)->map(function ($m) use ($eq) {
                $estSortie = ($m->de_type === 'equipe' && (int)$m->de_id === (int)$eq->id);
                return [
                    'id' => $m->id,
                    'type' => $estSortie ? 'sortie' : 'entree',
                    'article_code' => $m->article ? $m->article->code : 'MAT',
                    'article_libelle' => $m->article ? $m->article->libelle : '',
                    'quantite' => (int)$m->quantite,
                    'motif' => $m->motif,
                    'intervention_id' => $m->intervention_id,
                    'client_nom' => $m->intervention ? $m->intervention->client_nom : null,
                    'created_at' => $m->created_at ? $m->created_at->format('Y-m-d H:i') : null,
                ];
            })->values();

            $res[] = [
                'equipe_id' => $eq->id,
                'nom' => $eq->nom,
                'total_pieces' => $totalArticles,
                'nb_faibles' => $nbFaibles,
                'nb_ruptures' => $nbRuptures,
                'articles' => $articlesResume,
                'derniers_mouvements' => $mvtsEq,
            ];
        }

        return response()->json([
            'equipes' => $res,
            'timestamp' => now()->toIso8601String(),
        ]);
    }

    /**
     * GET /api/v1/stock/mouvements — historique et audit des mouvements de stock (anti-détournement).
     */
    public function mouvements(Request $request)
    {
        $limit = min((int) ($request->get('limit', 100)), 500);
        $query = \App\Models\MouvementStock::with(['article', 'auteur', 'intervention'])
            ->latest('id');

        if ($request->filled('article_id')) {
            $query->where('article_id', (int) $request->article_id);
        }

        if ($request->filled('auteur_id')) {
            $query->where('par', (int) $request->auteur_id);
        }

        if ($request->filled('de_type')) {
            $query->where('de_type', $request->de_type);
        }

        if ($request->filled('vers_type')) {
            $query->where('vers_type', $request->vers_type);
        }

        if ($request->filled('date_debut')) {
            $query->whereDate('created_at', '>=', $request->date_debut);
        }

        if ($request->filled('date_fin')) {
            $query->whereDate('created_at', '<=', $request->date_fin);
        }

        $compte = Tenant::compte();
        if (in_array($compte->role, ['chef', 'technicien'], true)) {
            $eqId = DemandesDotationController::resoudreEquipeId($compte) ?? 0;
            $query->where(function ($q) use ($eqId) {
                $q->where(function ($sq) use ($eqId) {
                    $sq->where('de_type', 'equipe')->where('de_id', $eqId);
                })->orWhere(function ($sq) use ($eqId) {
                    $sq->where('vers_type', 'equipe')->where('vers_id', $eqId);
                });
            });
        }

        return response()->json($query->limit($limit)->get());
    }

    /**
     * GET /api/v1/stock/export — export CSV propre de l'inventaire.
     */
    public function export(Request $request)
    {
        $compte = Tenant::compte();
        $query = Stock::with('article')->orderBy('proprietaire_type');

        $propType = $request->input('proprietaire_type');
        $propId = $request->input('proprietaire_id');

        if ($request->filled('equipe') || ($propType === 'equipe' && $propId)) {
            $eqId = $request->input('equipe') ?: $propId;
            $query->where('proprietaire_type', 'equipe')->where('proprietaire_id', $eqId);
        } elseif ($request->filled('ville') || ($propType === 'ville' && $propId)) {
            $vId = $request->input('ville') ?: $propId;
            $query->where('proprietaire_type', 'ville')->where('proprietaire_id', $vId);
        } elseif ($request->boolean('central') || $propType === 'central') {
            $query->where('proprietaire_type', 'central')->where('proprietaire_id', Stock::CENTRAL);
        }

        $lignes = $query->get();
        $villes = \App\Models\Ville::pluck('nom', 'id')->toArray();
        $equipes = Equipe::pluck('nom', 'id')->toArray();

        $csv = "\xEF\xBB\xBF"; // UTF-8 BOM pour Excel
        $csv .= "Article Code;Désignation;Emplacement;Quantité;Unité\n";

        foreach ($lignes as $s) {
            $code = str_replace(';', ',', $s->article?->code ?? '');
            $libelle = str_replace(';', ',', $s->article?->libelle ?? '');
            $empl = 'Stock Central';
            if ($s->proprietaire_type === 'ville') {
                $empl = 'Dépôt Ville (' . ($villes[$s->proprietaire_id] ?? $s->proprietaire_id) . ')';
            } elseif ($s->proprietaire_type === 'equipe') {
                $empl = 'Équipe ' . ($equipes[$s->proprietaire_id] ?? $s->proprietaire_id);
            }
            $unite = $s->article?->unite ?? '';
            $csv .= "{$code};{$libelle};{$empl};{$s->quantite};{$unite}\n";
        }

        return response($csv, 200, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="inventaire_stock_' . date('Y-m-d') . '.csv"',
        ]);
    }

    /**
     * Idempotence §16.2 : un uuid n'est appliqué qu'une fois,
     * le résultat est conservé pour les renvois réseau.
     */
    private function operationIdempotente(array $data, string $type = 'mouvement_stock'): Operation
    {
        $payload = $data;
        unset($payload['uuid']);

        try {
            return Operation::firstOrCreate(
                ['uuid' => $data['uuid']],
                [
                    'entreprise_id' => Tenant::entrepriseId(),
                    'compte_id' => Tenant::compte()->id,
                    'intervention_id' => $data['intervention_id'] ?? null,
                    'type' => $type,
                    'payload' => $payload,
                    'applique_le' => now(),
                ]
            );
        } catch (QueryException $e) {
            // Race : deux requêtes simultanées, même uuid → la perdante
            // relit la ligne gagnante au lieu de 500.
            return Operation::where('uuid', $data['uuid'])->firstOrFail();
        }
    }
}
