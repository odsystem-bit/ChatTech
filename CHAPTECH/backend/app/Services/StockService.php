<?php

namespace App\Services;

use App\Models\AlerteStock;
use App\Models\Article;
use App\Models\Intervention;
use App\Models\MouvementStock;
use App\Models\Operation;
use App\Models\Stock;
use App\Support\Tenant\Tenant;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Stock §5 : tout mouvement passe ici, dans une transaction avec
 * verrous de ligne. Les soldes (table stocks) ne sont qu'un cache
 * du journal mouvements_stock — la vérité est le journal.
 */
class StockService
{
    /**
     * Enregistre un mouvement de -> vers, en une transaction.
     * Les deux lignes stocks sont verrouillées FOR UPDATE avant calcul.
     */
    public function mouvement(
        int $articleId, string $deType, int $deId,
        string $versType, int $versId, int $quantite,
        int $parCompteId, string $motif, int $operationId,
        ?string $interventionId = null
    ): MouvementStock {
        return DB::transaction(function () use (
            $articleId, $deType, $deId, $versType, $versId,
            $quantite, $parCompteId, $motif, $operationId, $interventionId
        ) {
            // Sans tenant résolu (job, console), on dérive de l'article
            // — jamais de ligne orpheline entreprise_id NULL.
            $entrepriseId = Tenant::entrepriseId()
                ?? Article::withoutGlobalScopes()->where('id', $articleId)
                    ->value('entreprise_id');

            $mouvement = MouvementStock::create([
                'entreprise_id' => $entrepriseId,
                'article_id' => $articleId,
                'de_type' => $deType, 'de_id' => $deId,
                'vers_type' => $versType, 'vers_id' => $versId,
                'quantite' => $quantite, 'motif' => $motif,
                'par' => $parCompteId,
                'intervention_id' => $interventionId,
                'operation_id' => $operationId,
            ]);

            $this->ajusterSolde($articleId, $deType, $deId, -$quantite, $entrepriseId, $motif === 'pose');
            $this->ajusterSolde($articleId, $versType, $versId, $quantite, $entrepriseId, true);

            return $mouvement;
        });
    }

    /**
     * Verrou de ligne + ajustement du cache solde (§5).
     */
    private function ajusterSolde(int $articleId, string $type, int $id, int $delta, ?int $entrepriseId = null, bool $autoriserNegatifTerrain = false): void
    {
        // Requête bornée au tenant explicitement — fiable aussi hors
        // contexte HTTP (queue, tinker) où TenantScope est inerte.
        $stock = Stock::withoutGlobalScopes()
            ->where('entreprise_id', $entrepriseId)
            ->where('article_id', $articleId)
            ->where('proprietaire_type', $type)
            ->where('proprietaire_id', $id)
            ->lockForUpdate()
            ->first();

        $actuel = $stock ? (int) $stock->quantite : 0;
        $nouveau = $actuel + $delta;
        if (!$autoriserNegatifTerrain && $delta < 0 && in_array($type, ['central', 'ville', 'equipe'], true) && $nouveau < 0) {
            $code = (string) Article::withoutGlobalScopes()->where('id', $articleId)->value('code');
            abort(422, "Stock insuffisant pour {$code} ({$actuel} disponible(s), " . abs($delta) . " demandé(s)). Veuillez approvisionner avant de continuer.");
        }

        if ($stock) {
            $stock->quantite = $nouveau;
            $stock->save();
            $solde = $stock->quantite;
        } else {
            Stock::create([
                'entreprise_id' => $entrepriseId,
                'article_id' => $articleId,
                'proprietaire_type' => $type,
                'proprietaire_id' => $id,
                'quantite' => $nouveau,
            ]);
            $solde = $nouveau;
        }

        $this->suivreAlerte($articleId, $type, $id, $solde, $entrepriseId);

        if ($type === 'equipe' && $id > 0) {
            self::syncFibreTrackTeamStock($articleId, $id, (int) $solde);
        }
    }

    public static function syncFibreTrackTeamStock(int $articleId, int $equipeId, int $solde): void
    {
        try {
            $code = (string) Article::withoutGlobalScopes()->where('id', $articleId)->value('code');
            if ($code === '') return;
            $codeMap = [
                'ONT' => 'ont', 'PTO' => 'pto', 'JAR' => 'jarretiere', 'PIT' => 'piton',
                'CHE' => 'cheville', '1FO' => 'fibre_1fo', 'CRO' => 'crochets',
                'CT_13' => 'traverse_13t', 'CT_15' => 'traverse_15t',
                'PIN' => 'pince', 'SUS' => 'susp', 'CON' => 'connecteur', 'CLO' => 'closer',
            ];
            $designation = $codeMap[strtoupper($code)] ?? strtolower($code);
            $ftTeamId = ($equipeId === 1) ? 'team_telecom_btp_001' : ('ct_team_' . $equipeId);
            $pdo = DB::connection()->getPdo();
            $pdo->prepare('INSERT INTO stock (team_id, designation, quantite, updated_at) VALUES (?, ?, ?, NOW()) ON DUPLICATE KEY UPDATE quantite = VALUES(quantite), updated_at = NOW()')
                ->execute([$ftTeamId, $designation, max(0, $solde)]);
        } catch (\Throwable $e) {}
    }

    /**
     * Stock insuffisant §5 : jamais de blocage terrain, mais l'écart est
     * signalé tant qu'il existe. Une seule alerte ouverte par ligne de stock ;
     * elle se referme dès que le solde revient à zéro ou plus.
     * Seuls les stocks réels (équipe, central) sont surveillés : 'exterieur'
     * et 'intervention' sont des contreparties comptables, négatives par nature.
     */
    public function suivreAlerte(int $articleId, string $type, int $id, int $solde, ?int $entrepriseId): void
    {
        if (!in_array($type, ['equipe', 'central', 'ville'], true)) {
            return;
        }

        $ouverte = AlerteStock::withoutGlobalScopes()
            ->where('entreprise_id', $entrepriseId)
            ->where('article_id', $articleId)
            ->where('proprietaire_type', $type)
            ->where('proprietaire_id', $id)
            ->whereNull('resolue_le');

        if ($solde <= 5) {
            $alerte = $ouverte->first();
            if ($alerte) {
                $alerte->update(['quantite' => $solde]);
            } else {
                AlerteStock::create([
                    'entreprise_id' => $entrepriseId,
                    'article_id' => $articleId,
                    'proprietaire_type' => $type,
                    'proprietaire_id' => $id,
                    'quantite' => $solde,
                ]);
            }
        } else {
            $ouverte->update(['resolue_le' => now()]);
        }
    }

    /**
     * Déduction automatique à la clôture d'une intervention (§5).
     * Garde anti-double-déduction via materiel_deduit.
     */
    public function deduirePose(Intervention $intervention, ?int $parCompteId = null): void
    {
        DB::transaction(function () use ($intervention, $parCompteId) {
            $locked = Intervention::withoutGlobalScopes()
                ->where('id', $intervention->id)->lockForUpdate()->first();
            if (!$locked || $locked->materiel_deduit) {
                return; // déjà déduit — renvoi réseau ou double appel
            }

            $par = $parCompteId ?? $locked->modifie_par ?? $locked->cree_par;
            $pose = is_array($locked->materiel_pose) ? $locked->materiel_pose : [];

            // Normaliser $pose vers [article_id (int > 0) => quantite (int > 0)]
            // Gère à la fois : {"8": 2}, {"crochets": 6, "pto": 1}, et [{"article_id": 8, "libelle": "ONT", "quantite": 1}]
            $articlesEntreprise = Article::withoutGlobalScopes()
                ->where('entreprise_id', $locked->entreprise_id)
                ->get(['id', 'code', 'libelle']);

            $aliasCode = [
                'ont' => 'ONT', 'pto' => 'PTO', 'jarretiere' => 'JAR', 'piton' => 'PIT',
                'cheville' => 'CHE', 'fibre_1fo' => '1FO', 'crochets' => 'CRO',
                'traverse_13t' => 'CT_13', 'traverse_15t' => 'CT_15',
                'pince' => 'PINCE', 'susp' => 'SUSP', 'connecteur' => 'CONN', 'closer' => 'CLOSER',
            ];

            $resoudreArticleId = function ($cleOuItem) use ($articlesEntreprise, $aliasCode): ?int {
                if (is_numeric($cleOuItem) && (int) $cleOuItem > 0) {
                    $idNum = (int) $cleOuItem;
                    if ($articlesEntreprise->firstWhere('id', $idNum)) {
                        return $idNum;
                    }
                }
                if (is_string($cleOuItem) && trim($cleOuItem) !== '') {
                    $needle = strtolower(trim($cleOuItem));
                    $mappedCode = $aliasCode[$needle] ?? strtoupper($needle);
                    $byCode = $articlesEntreprise->first(fn ($a) => strtoupper((string) $a->code) === strtoupper($mappedCode));
                    if ($byCode) {
                        return (int) $byCode->id;
                    }
                    $byName = $articlesEntreprise->first(fn ($a) => str_contains(strtolower((string) $a->libelle), $needle) || str_contains($needle, strtolower((string) $a->code)));
                    if ($byName) {
                        return (int) $byName->id;
                    }
                }
                return null;
            };

            $lignesValides = [];
            $estListeSequentielle = array_is_list($pose);
            foreach ($pose as $cle => $val) {
                $artId = null;
                $qte = 0;
                if ($estListeSequentielle && is_array($val)) {
                    $qte = (int) ($val['quantite'] ?? $val['qte'] ?? 0);
                    $artId = !empty($val['article_id'])
                        ? $resoudreArticleId($val['article_id'])
                        : $resoudreArticleId($val['code'] ?? $val['libelle'] ?? '');
                } elseif (!is_array($val)) {
                    $qte = (int) $val;
                    $artId = $resoudreArticleId($cle);
                }
                if ($artId && $artId > 0 && $qte > 0) {
                    $lignesValides[$artId] = ($lignesValides[$artId] ?? 0) + $qte;
                }
            }

            if ($lignesValides !== [] && $locked->equipe_id) {
                // Une seule opération trace tout le batch de déduction
                // (journal §5 + idempotence §16.2).
                $operation = Operation::create([
                    'uuid' => (string) Str::uuid(),
                    'entreprise_id' => $locked->entreprise_id,
                    'compte_id' => $par,
                    'intervention_id' => $locked->id,
                    'type' => 'deduction_pose',
                    'payload' => $lignesValides,
                    'applique_le' => now(),
                ]);

                foreach ($lignesValides as $articleId => $quantite) {
                    $this->mouvement(
                        (int) $articleId, 'equipe', (int) $locked->equipe_id,
                        'intervention', 0, (int) $quantite,
                        (int) $par, 'pose', $operation->id, $locked->id
                    );
                }
            }

            $locked->materiel_deduit = true;
            $locked->save();
        });
    }

    /**
     * Contrôle d'intégrité (§5) : compare le journal et les soldes cache.
     * Retourne les écarts — lancé par cron quotidien + page Supervision.
     */
    public function verifierCoherence(int $entrepriseId): array
    {
        $ecarts = [];
        $lignes = Stock::withoutGlobalScopes()
            ->where('entreprise_id', $entrepriseId)->get();

        foreach ($lignes as $ligne) {
            $somme = MouvementStock::withoutGlobalScopes()
                ->where('entreprise_id', $entrepriseId)
                ->where('article_id', $ligne->article_id)
                ->where('vers_type', $ligne->proprietaire_type)
                ->where('vers_id', $ligne->proprietaire_id)
                ->sum('quantite')
                - MouvementStock::withoutGlobalScopes()
                ->where('entreprise_id', $entrepriseId)
                ->where('article_id', $ligne->article_id)
                ->where('de_type', $ligne->proprietaire_type)
                ->where('de_id', $ligne->proprietaire_id)
                ->sum('quantite');

            if ($somme != $ligne->quantite) {
                $ecarts[] = [
                    'article_id' => $ligne->article_id,
                    'proprietaire' => "{$ligne->proprietaire_type}:{$ligne->proprietaire_id}",
                    'journal' => $somme,
                    'cache' => $ligne->quantite,
                ];
            }
        }
        return $ecarts;
    }
}
