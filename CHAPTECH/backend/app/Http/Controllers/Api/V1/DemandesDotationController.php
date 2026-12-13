<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Article;
use App\Models\AuditLog;
use App\Models\Compte;
use App\Models\Conversation;
use App\Models\DemandeDotation;
use App\Models\DemandeDotationLigne;
use App\Models\Equipe;
use App\Models\Message;
use App\Models\Operation;
use App\Models\Stock;
use App\Services\NotificationPushService;
use App\Services\StockService;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Chaîne de Responsabilité Contradictoire à Double Verrou (§5 bis) :
 * 1) Seul le Chef d'équipe ('chef') peut soumettre une demande de dotation.
 * 2) Le Gestionnaire/Admin prépare le lot et émet un Bordereau (#BRD-...) :
 *    le stock sort en zone tampon 'transit_dotation' (pas encore imputé à l'équipe).
 * 3) Le Chef reçoit une notification, vérifie physiquement le lot et SIGNE sur l'APK :
 *    c'est uniquement à la signature que le stock entre dans le stock de l'équipe.
 * 4) En cas d'écart constaté, le Chef CONTESTE : le stock réservé retourne au magasin
 *    et une alerte immédiate est envoyée à l'Administrateur.
 */
class DemandesDotationController extends Controller
{
    public static function resoudreEquipeId(Compte $compte): ?int
    {
        if ($compte->equipe_id) {
            return (int) $compte->equipe_id;
        }
        if ($compte->role === 'chef') {
            $eqId = Equipe::where('chef_compte_id', $compte->id)->whereNull('deleted_at')->value('id');
            if ($eqId) {
                return (int) $eqId;
            }
        }
        return null;
    }

    /**
     * GET /api/v1/stock/demandes
     * Visible par : Admin, Gestionnaire, et l'Équipe (Chef + Techniciens de l'équipe).
     */
    public function index(Request $request)
    {
        $compte = Tenant::compte();
        $query = DemandeDotation::with([
            'equipe:id,nom,ville_id,chef_compte_id',
            'ville:id,nom,code',
            'demandeur:id,nom,role',
            'gestionnaire:id,nom,role',
            'signataire:id,nom,role',
            'lignes.article:id,code,libelle,unite',
        ])->orderByDesc('id');

        if (in_array($compte->role, ['chef', 'technicien'], true)) {
            $eqId = self::resoudreEquipeId($compte);
            $query->where('equipe_id', $eqId ?: 0);
        } elseif ($compte->isDeVille()) {
            $query->where('ville_id', $compte->ville_id);
        }

        if ($request->filled('statut')) {
            $query->where('statut', $request->query('statut'));
        }
        if ($request->filled('equipe_id') && !in_array($compte->role, ['chef', 'technicien'], true)) {
            $query->where('equipe_id', (int) $request->query('equipe_id'));
        }

        $items = $query->limit(150)->get();

        $compteurs = [
            'soumise' => $items->where('statut', 'soumise')->count(),
            'bordereau_emis' => $items->where('statut', 'bordereau_emis')->count(),
            'signee_validee' => $items->where('statut', 'signee_validee')->count(),
            'contestee' => $items->where('statut', 'contestee')->count(),
        ];

        return response()->json([
            'demandes' => $items,
            'compteurs' => $compteurs,
        ]);
    }

    /**
     * POST /api/v1/stock/demandes
     * Strictement réservé au Chef d'équipe ('chef').
     */
    public function store(Request $request)
    {
        $compte = Tenant::compte();
        if ($compte->role !== 'chef') {
            return response()->json([
                'error' => 'Action refusée : seul un Chef d\'équipe peut lancer une demande de dotation de stock.',
            ], 403);
        }

        $equipeId = self::resoudreEquipeId($compte);
        if (!$equipeId) {
            return response()->json([
                'error' => 'Votre compte Chef n\'est rattaché à aucune équipe active.',
            ], 422);
        }
        $equipe = Equipe::findOrFail($equipeId);

        $data = $request->validate([
            'note_demande' => 'nullable|string|max:1000',
            'lignes' => 'required|array|min:1',
            'lignes.*.article_id' => 'required|integer|exists:articles,id',
            'lignes.*.quantite_restante_equipe' => 'nullable|integer|min:0|max:100000',
            'lignes.*.quantite_demandee' => 'required|integer|min:1|max:10000',
            'lignes.*.remarque' => 'nullable|string|max:255',
        ]);

        $entrepriseId = Tenant::entrepriseId() ?: ($compte->entreprise_id ?: 1);

        $stocksEquipeMap = Stock::withoutGlobalScopes()
            ->where('entreprise_id', $entrepriseId)
            ->where('proprietaire_type', 'equipe')
            ->where('proprietaire_id', $equipe->id)
            ->pluck('quantite', 'article_id')
            ->all();

        $demande = DB::transaction(function () use ($data, $compte, $equipe, $entrepriseId, $stocksEquipeMap) {
            $ref = 'BRD-' . date('Ymd') . '-' . strtoupper(Str::random(4));

            $d = DemandeDotation::create([
                'entreprise_id' => $entrepriseId,
                'equipe_id' => $equipe->id,
                'ville_id' => $equipe->ville_id ?? $compte->ville_id,
                'reference' => $ref,
                'statut' => 'soumise',
                'demandeur_id' => $compte->id,
                'note_demande' => $data['note_demande'] ?? null,
            ]);

            foreach ($data['lignes'] as $l) {
                $artId = (int) $l['article_id'];
                $stockSys = (int) ($stocksEquipeMap[$artId] ?? 0);
                $qRestante = array_key_exists('quantite_restante_equipe', $l) && $l['quantite_restante_equipe'] !== null
                    ? (int) $l['quantite_restante_equipe']
                    : $stockSys;

                DemandeDotationLigne::create([
                    'demande_dotation_id' => $d->id,
                    'article_id' => $artId,
                    'stock_systeme_equipe' => $stockSys,
                    'quantite_restante_equipe' => $qRestante,
                    'quantite_demandee' => (int) $l['quantite_demandee'],
                    'remarque' => $l['remarque'] ?? null,
                ]);
            }

            AuditLog::ecrire('demande_dotation_soumise', 'demande_dotation', $d->id, [
                'reference' => $d->reference,
                'equipe' => $equipe->nom,
                'nb_articles' => count($data['lignes']),
            ]);

            return $d;
        });

        // Alerter les gestionnaires et admins via ChatTech & Push
        $this->notifierActeurs(
            $entrepriseId,
            ['admin', 'gestionnaire'],
            "Nouvelle demande de dotation {$demande->reference} envoyée par le Chef {$compte->nom} ({$equipe->nom})."
        );

        return response()->json([
            'success' => true,
            'message' => "Demande {$demande->reference} transmise au Gestionnaire de Stock.",
            'demande' => $demande->load(['equipe:id,nom', 'demandeur:id,nom,role', 'lignes.article:id,code,libelle,unite']),
        ], 201);
    }

    /**
     * POST /api/v1/stock/demandes/{id}/emettre-bordereau
     * Gestionnaire ou Admin prépare le lot, réserve en zone 'transit_dotation', et notifie le Chef pour signature.
     */
    public function emettreBordereau(Request $request, int $id)
    {
        $compte = Tenant::compte();
        if (!in_array($compte->role, ['admin', 'super_admin', 'gestionnaire'], true)) {
            return response()->json(['error' => 'Seul le Gestionnaire de stock ou l\'Administrateur peut émettre un bordereau.'], 403);
        }

        $data = $request->validate([
            'de_type' => 'nullable|in:central,ville',
            'de_id' => 'nullable|integer|min:0',
            'note_gestionnaire' => 'nullable|string|max:1000',
            'lignes' => 'required|array|min:1',
            'lignes.*.article_id' => 'required|integer|exists:articles,id',
            'lignes.*.quantite_accordee' => 'required|integer|min:0|max:10000',
        ]);

        $deType = $data['de_type'] ?? ($compte->isDeVille() ? 'ville' : 'central');
        $deId = $deType === 'central' ? Stock::CENTRAL : (int) ($data['de_id'] ?? $compte->ville_id ?? 0);

        if ($compte->isDeVille() && $deType === 'central') {
            return response()->json(['error' => 'Un gestionnaire de ville ne peut sortir du matériel que depuis le dépôt de sa ville.'], 403);
        }

        $accordMap = [];
        $totalAccorde = 0;
        foreach ($data['lignes'] as $l) {
            $q = (int) $l['quantite_accordee'];
            $accordMap[(int) $l['article_id']] = $q;
            $totalAccorde += $q;
        }

        if ($totalAccorde <= 0) {
            return response()->json(['error' => 'Au moins un article doit avoir une quantité accordée supérieure à 0.'], 422);
        }

        $service = app(StockService::class);

        $demande = DB::transaction(function () use ($id, $compte, $deType, $deId, $data, $accordMap, $service) {
            $d = DemandeDotation::with('lignes')->where('id', $id)->lockForUpdate()->firstOrFail();

            if (!in_array($d->statut, ['soumise', 'contestee'], true)) {
                abort(422, "Ce bordereau ne peut plus être ré-émis (statut actuel : {$d->statut}).");
            }

            $op = Operation::create([
                'entreprise_id' => $d->entreprise_id,
                'compte_id' => $compte->id,
                'uuid' => (string) Str::uuid(),
                'type' => 'emission_bordereau_dotation',
                'payload' => ['demande_id' => $d->id, 'reference' => $d->reference, 'accord' => $accordMap],
                'applique_le' => now(),
            ]);

            foreach ($d->lignes as $ligne) {
                $qAcc = $accordMap[$ligne->article_id] ?? $ligne->quantite_demandee;
                $ligne->update(['quantite_accordee' => $qAcc]);

                if ($qAcc > 0) {
                    // Réservation en zone tampon 'transit' (pas encore dans 'equipe' !)
                    $service->mouvement(
                        (int) $ligne->article_id,
                        $deType,
                        $deId,
                        'transit',
                        (int) $d->id,
                        (int) $qAcc,
                        (int) $compte->id,
                        'transit_brd',
                        $op->id
                    );
                }
            }

            $d->update([
                'statut' => 'bordereau_emis',
                'de_type' => $deType,
                'de_id' => $deId,
                'gestionnaire_id' => $compte->id,
                'note_gestionnaire' => $data['note_gestionnaire'] ?? null,
                'bordereau_emis_le' => now(),
                'conteste_le' => null,
                'motif_contestation' => null,
            ]);

            AuditLog::ecrire('bordereau_dotation_emis', 'demande_dotation', $d->id, [
                'reference' => $d->reference,
                'gestionnaire' => $compte->nom,
                'equipe_id' => $d->equipe_id,
            ]);

            return $d;
        });

        // Notifier immédiatement le Chef d'équipe par Push + Canal Équipe ChatTech
        $this->notifierChefPourSignature($demande, $compte->nom);

        return response()->json([
            'success' => true,
            'message' => "Bordereau {$demande->reference} émis et envoyé au Chef d'équipe pour signature contradictoire.",
            'demande' => $demande->fresh([
                'equipe:id,nom',
                'demandeur:id,nom,role',
                'gestionnaire:id,nom,role',
                'lignes.article:id,code,libelle,unite',
            ]),
        ]);
    }

    /**
     * POST /api/v1/stock/demandes/{id}/signer
     * Le Chef d'équipe vérifie les quantités et appose sa signature tactile -> Le stock entre dans l'équipe !
     */
    public function signer(Request $request, int $id)
    {
        $compte = Tenant::compte();
        if ($compte->role !== 'chef') {
            return response()->json([
                'error' => 'Seul le Chef d\'équipe récepteur est autorisé à signer ce bordereau de dotation.',
            ], 403);
        }

        $data = $request->validate([
            'signature_chef' => 'required|string|min:30',
            'lat' => 'nullable|numeric',
            'lng' => 'nullable|numeric',
            'photo_lot_url' => 'nullable|string|max:255',
        ]);

        $monEquipeId = self::resoudreEquipeId($compte);
        $service = app(StockService::class);

        $demande = DB::transaction(function () use ($id, $compte, $monEquipeId, $data, $service) {
            $d = DemandeDotation::with('lignes')->where('id', $id)->lockForUpdate()->firstOrFail();

            if ((int) $d->equipe_id !== (int) $monEquipeId) {
                abort(403, 'Ce bordereau appartient à une autre équipe.');
            }
            if ($d->statut === 'signee_validee') {
                return $d; // Idempotent si double clic réseau
            }
            if ($d->statut !== 'bordereau_emis') {
                abort(422, "Impossible de signer un bordereau au statut '{$d->statut}'.");
            }

            $op = Operation::create([
                'entreprise_id' => $d->entreprise_id,
                'compte_id' => $compte->id,
                'uuid' => (string) Str::uuid(),
                'type' => 'signature_bordereau_dotation',
                'payload' => ['demande_id' => $d->id, 'reference' => $d->reference],
                'applique_le' => now(),
            ]);

            $lignesPourHash = [];
            foreach ($d->lignes as $ligne) {
                $qAcc = (int) ($ligne->quantite_accordee ?? 0);
                $ligne->update(['quantite_recue_declaree' => $qAcc]);
                $lignesPourHash[] = [$ligne->article_id, $ligne->quantite_demandee, $qAcc];

                if ($qAcc > 0) {
                    // Bascule officielle de 'transit' vers le stock actif de l'équipe !
                    $service->mouvement(
                        (int) $ligne->article_id,
                        'transit',
                        (int) $d->id,
                        'equipe',
                        (int) $d->equipe_id,
                        $qAcc,
                        (int) $compte->id,
                        'dotation_brd',
                        $op->id
                    );
                }
            }

            $now = now();
            $hash = hash('sha256', json_encode([
                'ref' => $d->reference,
                'equipe_id' => $d->equipe_id,
                'gestionnaire_id' => $d->gestionnaire_id,
                'signe_par_id' => $compte->id,
                'signe_le' => $now->toIso8601String(),
                'lignes' => $lignesPourHash,
                'sig_sha' => substr(hash('sha256', $data['signature_chef']), 0, 24),
            ]));

            $d->update([
                'statut' => 'signee_validee',
                'signe_par_id' => $compte->id,
                'signature_chef' => $data['signature_chef'],
                'photo_lot_url' => $data['photo_lot_url'] ?? null,
                'lat_signature' => $data['lat'] ?? null,
                'lng_signature' => $data['lng'] ?? null,
                'signe_le' => $now,
                'hash_integrite' => $hash,
            ]);

            AuditLog::ecrire('bordereau_dotation_signe', 'demande_dotation', $d->id, [
                'reference' => $d->reference,
                'chef' => $compte->nom,
                'hash_integrite' => $hash,
            ]);

            return $d;
        });

        $this->notifierActeurs(
            $demande->entreprise_id,
            ['admin', 'gestionnaire'],
            "Bordereau {$demande->reference} signé et validé par le Chef {$compte->nom}. Stock crédité à l'équipe."
        );

        return response()->json([
            'success' => true,
            'message' => "Bordereau {$demande->reference} signé ! Le matériel a été ajouté au stock de votre équipe.",
            'demande' => $demande->fresh([
                'equipe:id,nom',
                'demandeur:id,nom,role',
                'gestionnaire:id,nom,role',
                'signataire:id,nom,role',
                'lignes.article:id,code,libelle,unite',
            ]),
        ]);
    }

    /**
     * POST /api/v1/stock/demandes/{id}/contester
     * Le Chef constate un écart physique -> Refus du bordereau, retour du transit au magasin, et alerte Admin !
     */
    public function contester(Request $request, int $id)
    {
        $compte = Tenant::compte();
        if ($compte->role !== 'chef') {
            return response()->json(['error' => 'Seul le Chef d\'équipe peut contester un bordereau.'], 403);
        }

        $data = $request->validate([
            'motif_contestation' => 'required|string|min:4|max:1000',
        ]);

        $monEquipeId = self::resoudreEquipeId($compte);
        $service = app(StockService::class);

        $demande = DB::transaction(function () use ($id, $compte, $monEquipeId, $data, $service) {
            $d = DemandeDotation::with('lignes')->where('id', $id)->lockForUpdate()->firstOrFail();

            if ((int) $d->equipe_id !== (int) $monEquipeId) {
                abort(403, 'Ce bordereau appartient à une autre équipe.');
            }
            if ($d->statut !== 'bordereau_emis') {
                abort(422, "Ce bordereau n'est pas en attente de signature.");
            }

            $op = Operation::create([
                'entreprise_id' => $d->entreprise_id,
                'compte_id' => $compte->id,
                'uuid' => (string) Str::uuid(),
                'type' => 'contestation_bordereau_dotation',
                'payload' => ['demande_id' => $d->id, 'motif' => $data['motif_contestation']],
                'applique_le' => now(),
            ]);

            $retourType = $d->de_type ?: 'central';
            $retourId = (int) ($d->de_id ?? 0);

            foreach ($d->lignes as $ligne) {
                $qAcc = (int) ($ligne->quantite_accordee ?? 0);
                if ($qAcc > 0) {
                    // Restituer la réservation au magasin : 0 pièce imputée au Chef !
                    $service->mouvement(
                        (int) $ligne->article_id,
                        'transit',
                        (int) $d->id,
                        $retourType,
                        $retourId,
                        $qAcc,
                        (int) $compte->id,
                        'retour_ecart',
                        $op->id
                    );
                }
            }

            $d->update([
                'statut' => 'contestee',
                'conteste_le' => now(),
                'motif_contestation' => $data['motif_contestation'],
            ]);

            AuditLog::ecrire('bordereau_dotation_conteste', 'demande_dotation', $d->id, [
                'reference' => $d->reference,
                'chef' => $compte->nom,
                'motif' => $data['motif_contestation'],
            ]);

            return $d;
        });

        $this->notifierActeurs(
            $demande->entreprise_id,
            ['admin', 'super_admin', 'gestionnaire'],
            "ALERTE ÉCART STOCK : Le Chef {$compte->nom} a REFUSÉ de signer le bordereau {$demande->reference}. Motif : {$data['motif_contestation']}"
        );

        return response()->json([
            'success' => true,
            'message' => "Écart signalé ! Le bordereau {$demande->reference} est bloqué et l'Administration a été alertée.",
            'demande' => $demande->fresh([
                'equipe:id,nom',
                'demandeur:id,nom,role',
                'gestionnaire:id,nom,role',
                'lignes.article:id,code,libelle,unite',
            ]),
        ]);
    }

    private function notifierChefPourSignature(DemandeDotation $demande, string $nomGestionnaire): void
    {
        try {
            $equipe = Equipe::withoutGlobalScopes()->find($demande->equipe_id);
            $destIds = Compte::withoutGlobalScopes()
                ->where('entreprise_id', $demande->entreprise_id)
                ->where('actif', true)
                ->where(function ($q) use ($demande, $equipe) {
                    $q->where('id', $demande->demandeur_id);
                    if ($equipe?->chef_compte_id) {
                        $q->orWhere('id', $equipe->chef_compte_id);
                    }
                    $q->orWhere(function ($sq) use ($demande) {
                        $sq->where('equipe_id', $demande->equipe_id)->where('role', 'chef');
                    });
                })
                ->pluck('id')
                ->all();

            $texte = "Bordereau de dotation {$demande->reference} prêt (préparé par {$nomGestionnaire}). Ouvrez l'onglet Stock sur l'APK pour vérifier les quantités et signer la réception.";

            if (!empty($destIds)) {
                NotificationPushService::notifierNouveauMessage($destIds, 'Magasin Stock ChapTech', $texte, null);
            }

            // Poster aussi dans le Canal d'Équipe pour garder une trace horodatée visible par toute l'équipe
            $canalEquipe = Conversation::withoutGlobalScopes()
                ->where('entreprise_id', $demande->entreprise_id)
                ->where('type', 'equipe')
                ->where('equipe_id', $demande->equipe_id)
                ->first();

            if ($canalEquipe && $demande->gestionnaire_id) {
                $msg = Message::create([
                    'entreprise_id' => $demande->entreprise_id,
                    'conversation_id' => $canalEquipe->id,
                    'auteur_id' => $demande->gestionnaire_id,
                    'contenu' => $texte,
                ]);
                $canalEquipe->update([
                    'dernier_message_id' => $msg->id,
                    'dernier_message_at' => now(),
                ]);
            }
        } catch (\Throwable $e) {
            \Log::warning('[DemandesDotation] Notification warning: ' . $e->getMessage());
        }
    }

    private function notifierActeurs(int $entrepriseId, array $roles, string $texte): void
    {
        try {
            $ids = Compte::withoutGlobalScopes()
                ->where('entreprise_id', $entrepriseId)
                ->where('actif', true)
                ->whereIn('role', $roles)
                ->pluck('id')
                ->all();
            if (!empty($ids)) {
                NotificationPushService::notifierNouveauMessage($ids, 'Logistique Stock', $texte, null);
            }
        } catch (\Throwable $e) {}
    }
}
