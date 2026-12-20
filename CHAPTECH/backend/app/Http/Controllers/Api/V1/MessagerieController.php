<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Compte;
use App\Models\Conversation;
use App\Models\ConversationMembre;
use App\Models\Equipe;
use App\Models\Message;
use App\Models\Ville;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;

class MessagerieController extends Controller
{
    /**
     * GET /api/v1/messagerie/conversations — liste des canaux et discussions du compte.
     */
    public function index()
    {
        $compte = Tenant::compte();
        $entrepriseId = Tenant::entrepriseId() ?: ($compte->entreprise_id ?: \App\Models\Entreprise::first()?->id);

        // 1. Initialiser automatiquement les canaux standards (mis en cache 5 min pour accélérer le polling)
        if ($entrepriseId) {
            \Illuminate\Support\Facades\Cache::remember("chaptech_sync_canaux_{$entrepriseId}", 300, function () use ($entrepriseId) {
                self::synchroniserCanaux($entrepriseId);
                return true;
            });
        }

        // 2. Récupérer les conversations où le compte est membre (hors équipes supprimées)
        $query = Conversation::with([
            'ville:id,nom,code',
            'equipe:id,nom',
            'membres' => fn($q) => $q->where('compte_id', $compte->id),
            'membresVisibles' => fn($q) => $q->limit(35)->with('compte:id,nom,role'),
        ])->withCount('membresVisibles')->where(function ($q) {
            $q->where('type', '!=', 'equipe')
              ->orWhereHas('equipe', fn($eq) => $eq->whereNull('deleted_at')->where('actif', true));
        });

        if ($compte->role !== 'super_admin') {
            $query->whereHas('membres', function ($q) use ($compte) {
                $q->where('compte_id', $compte->id);
            });
        }

        $query->orderByDesc('dernier_message_at')->orderByDesc('created_at');

        $convsCollection = $query->get();
        $derniersMsgIds = $convsCollection->pluck('dernier_message_id')->filter()->unique()->values();
        $derniersMsgs = $derniersMsgIds->isNotEmpty()
            ? Message::whereIn('id', $derniersMsgIds)->get()->keyBy('id')
            : collect();

        // Calcul groupé des messages non lus uniquement pour les conversations ayant avancé depuis dernier_lu_message_id
        $convsAvecPotentielsNonLus = [];
        $minDernierLuGlobal = PHP_INT_MAX;
        foreach ($convsCollection as $c) {
            $monAdhesion = $c->membres->first();
            $dernierLuId = (int) ($monAdhesion?->dernier_lu_message_id ?? 0);
            if ($c->dernier_message_id && (int) $c->dernier_message_id > $dernierLuId) {
                $convsAvecPotentielsNonLus[$c->id] = $dernierLuId;
                if ($dernierLuId < $minDernierLuGlobal) {
                    $minDernierLuGlobal = $dernierLuId;
                }
            }
        }

        $nonLusParConv = [];
        if (!empty($convsAvecPotentielsNonLus)) {
            $candidats = Message::select('id', 'conversation_id')
                ->whereIn('conversation_id', array_keys($convsAvecPotentielsNonLus))
                ->where('id', '>', $minDernierLuGlobal)
                ->where('auteur_id', '!=', $compte->id)
                ->get();

            foreach ($candidats as $msg) {
                $seuil = $convsAvecPotentielsNonLus[$msg->conversation_id] ?? PHP_INT_MAX;
                if ((int) $msg->id > $seuil) {
                    $nonLusParConv[$msg->conversation_id] = ($nonLusParConv[$msg->conversation_id] ?? 0) + 1;
                }
            }
        }

        $conversations = $convsCollection->map(function ($c) use ($compte, $derniersMsgs, $nonLusParConv) {
            $nonLus = $nonLusParConv[$c->id] ?? 0;

            // Pour un chat direct, le titre affiché est le nom de l'interlocuteur
            $titre = (string) $c->titre;
            if ($c->type === 'direct') {
                $autre = $c->membresVisibles->firstWhere('compte_id', '!=', $compte->id);
                $titre = (string) ($autre?->compte?->nom ?? $c->titre ?? 'Discussion privée');
            }
            // Nettoyer tout emoji ou tiret dans le titre du canal
            $titre = trim((string) preg_replace('/\s{2,}/', ' ', str_replace(['—', '–'], ' ', (string) preg_replace('/[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}\x{FE00}-\x{FE0F}\x{200D}]/u', '', $titre))));

            $dernierMsg = $c->dernier_message_id ? $derniersMsgs->get($c->dernier_message_id) : null;
            $apercuDernier = null;
            if ($dernierMsg) {
                $apercuDernier = !empty($dernierMsg->contenu)
                    ? $dernierMsg->contenu
                    : ($dernierMsg->photo_url ? 'Photo partagée' : ($dernierMsg->audio_url ? 'Note vocale' : null));
            }

            return [
                'id' => $c->id,
                'type' => $c->type,
                'titre' => $titre,
                'equipe_id' => $c->equipe_id,
                'ville_id' => $c->ville_id,
                'equipe' => $c->equipe ? ['id' => $c->equipe->id, 'nom' => $c->equipe->nom] : null,
                'ville' => $c->ville ? ['id' => $c->ville->id, 'nom' => $c->ville->nom] : null,
                'membres_count' => (int) ($c->membres_visibles_count ?? $c->membresVisibles->count()),
                'membres' => $c->membresVisibles->map(fn($m) => [
                    'id' => $m->compte_id,
                    'nom' => $m->compte?->nom,
                    'role' => $m->compte?->role,
                ])->values(),
                'dernier_message_id' => $c->dernier_message_id,
                'dernier_message_contenu' => $apercuDernier,
                'dernier_message_at' => $c->dernier_message_at?->toIso8601String(),
                'non_lus_count' => $nonLus,
            ];
        });

        return response()->json($conversations);
    }

    /**
     * POST /api/v1/messagerie/conversations/directe — ouvrir ou retrouver une discussion 1 à 1.
     */
    public function ouvrirDiscussionDirecte(Request $request)
    {
        $compte = Tenant::compte();
        $destinataireId = $request->input('destinataire_id');

        if (!$destinataireId) {
            return response()->json(['error' => 'Le destinataire est requis'], 422);
        }

        if ((int)$destinataireId === (int)$compte->id) {
            return response()->json(['error' => 'Impossible de créer une discussion privée avec soi-même'], 422);
        }

        $destinataire = Compte::withoutGlobalScopes()->findOrFail($destinataireId);
        $entrepriseId = Tenant::entrepriseId() ?: ($compte->entreprise_id ?: ($destinataire->entreprise_id ?: \App\Models\Entreprise::first()?->id));

        // Vérifier si une conversation directe existe déjà entre ces deux comptes
        $existante = Conversation::where('type', 'direct')
            ->where(function ($q) use ($entrepriseId) {
                if ($entrepriseId) {
                    $q->where('entreprise_id', $entrepriseId)->orWhereNull('entreprise_id');
                }
            })
            ->whereHas('membres', fn($q) => $q->where('compte_id', $compte->id))
            ->whereHas('membres', fn($q) => $q->where('compte_id', $destinataire->id))
            ->first();

        if ($existante) {
            return response()->json($existante);
        }

        $conversation = Conversation::create([
            'entreprise_id' => $entrepriseId,
            'type' => 'direct',
            'titre' => "{$compte->nom} & {$destinataire->nom}",
            'cree_par' => ($compte->entreprise_id ? $compte->id : null),
        ]);

        // Ajouter les 2 interlocuteurs
        ConversationMembre::create([
            'entreprise_id' => $entrepriseId,
            'conversation_id' => $conversation->id,
            'compte_id' => $compte->id,
            'est_cache' => false,
        ]);
        ConversationMembre::create([
            'entreprise_id' => $entrepriseId,
            'conversation_id' => $conversation->id,
            'compte_id' => $destinataire->id,
            'est_cache' => false,
        ]);

        // Ajouter le super-admin en observateur invisible (§6 ter)
        $this->ajouterSuperAdminCache($conversation);

        return response()->json($conversation, 201);
    }

    /**
     * GET /api/v1/messagerie/conversations/{id}/messages — récupérer le fil de discussion.
     */
    public function messages(Request $request, string $id)
    {
        $compte = Tenant::compte();
        $conversation = Conversation::findOrFail($id);

        $this->verifierAccesConversation($conversation, $compte);

        $afterId = (int) $request->query('after_id', 0);
        $limit = min(max((int) $request->query('limit', 150), 20), 500);

        if ($afterId > 0) {
            $messages = Message::with('auteur:id,nom,role')
                ->where('conversation_id', $conversation->id)
                ->where('id', '>', $afterId)
                ->orderBy('id', 'asc')
                ->limit($limit)
                ->get();
        } else {
            // Charger les N derniers messages par ordre chronologique sans charger 50 000 lignes historiques
            $messages = Message::with('auteur:id,nom,role')
                ->where('conversation_id', $conversation->id)
                ->orderByDesc('id')
                ->limit($limit)
                ->get()
                ->reverse()
                ->values();
        }

        // Marquer comme lu uniquement si un nouveau message plus récent est présent (zéro UPDATE inutile en polling)
        $dernierId = $messages->last()?->id ?? $conversation->dernier_message_id;
        if ($dernierId) {
            ConversationMembre::where('conversation_id', $conversation->id)
                ->where('compte_id', $compte->id)
                ->where(function ($q) use ($dernierId) {
                    $q->whereNull('dernier_lu_message_id')
                      ->orWhere('dernier_lu_message_id', '<', $dernierId);
                })
                ->update([
                    'dernier_lu_message_id' => $dernierId,
                    'dernier_lu_at' => now(),
                ]);
        }

        $normaliserUrl = function (?string $url) {
            if (!$url) return null;
            if (str_starts_with($url, 'https://pub-') || str_contains($url, 'r2.dev')) {
                return $url;
            }
            if (str_starts_with($url, '/storage/')) {
                return 'https://chaptech.fibretrack.mantota.com' . $url;
            }
            return preg_replace('#^https?://[^/]+/storage/#i', 'https://chaptech.fibretrack.mantota.com/storage/', $url);
        };

        return response()->json([
            'conversation' => [
                'id' => $conversation->id,
                'titre' => $conversation->titre,
                'type' => $conversation->type,
            ],
            'messages' => $messages->map(fn($m) => [
                'id' => $m->id,
                'contenu' => $m->contenu,
                'photo_url' => $normaliserUrl($m->photo_url),
                'photo_nom' => $m->photo_nom,
                'audio_url' => $normaliserUrl($m->audio_url),
                'audio_duree' => $m->audio_duree,
                'auteur' => [
                    'id' => $m->auteur_id,
                    'nom' => $m->auteur?->nom,
                    'role' => $m->auteur?->role,
                ],
                'est_moi' => (int)$m->auteur_id === (int)$compte->id,
                'created_at' => $m->created_at?->toIso8601String(),
            ]),
        ]);
    }

    /**
     * POST /api/v1/messagerie/conversations/{id}/messages — envoyer un message (texte + photo + note vocale).
     */
    public function envoyerMessage(Request $request, string $id)
    {
        $compte = Tenant::compte();
        $conversation = Conversation::findOrFail($id);
        $entrepriseId = Tenant::entrepriseId() ?: ($conversation->entreprise_id ?: ($compte->entreprise_id ?: \App\Models\Entreprise::first()?->id));

        $this->verifierAccesConversation($conversation, $compte);

        try {
            $request->validate([
                'contenu' => 'nullable|string|max:5000',
                'photo' => 'nullable|file|max:20480', // 20MB max
                'photo_url' => 'nullable|string',
                'photo_nom' => 'nullable|string',
                'audio' => 'nullable|file|max:30720', // 30MB max
                'audio_url' => 'nullable|string',
                'audio_duree' => 'nullable|integer',
            ]);
        } catch (\Illuminate\Validation\ValidationException $ve) {
            return response()->json(['error' => $ve->validator->errors()->first()], 422);
        }

        if (empty($request->contenu) && empty($request->photo) && empty($request->photo_url) && empty($request->audio) && empty($request->audio_url)) {
            return response()->json(['error' => 'Le message doit contenir du texte, une photo ou une note vocale.'], 422);
        }

        $photoUrl = $request->photo_url;
        $photoNom = $request->photo_nom;

        // Si photo uploadée directement
        if ($request->hasFile('photo')) {
            try {
                $fichier = $request->file('photo');
                $ext = $fichier->getClientOriginalExtension() ?: 'jpg';
                $nomFichierPhoto = 'photo_' . time() . '_' . uniqid() . '.' . $ext;
                $chemin = $fichier->storeAs("chat/{$entrepriseId}/{$conversation->id}/photos", $nomFichierPhoto, 'public');
                $photoUrl = '/storage/' . ltrim(str_replace('\\', '/', $chemin), '/');
                $photoNom = $fichier->getClientOriginalName() ?: $nomFichierPhoto;

                // Sync vers Cloudflare R2 CDN
                try {
                    $r2Key = "chat/{$entrepriseId}/{$conversation->id}/photos/{$nomFichierPhoto}";
                    $r2Url = \App\Services\CloudflareR2::upload($r2Key, file_get_contents($fichier->getRealPath()), $fichier->getClientMimeType() ?: 'image/jpeg');
                    if ($r2Url) $photoUrl = $r2Url;
                } catch (\Throwable $r2Err) {
                    \Log::warning("R2 chat photo upload fallback: " . $r2Err->getMessage());
                }
            } catch (\Throwable $e) {
                return response()->json(['error' => 'Erreur enregistrement photo: ' . $e->getMessage()], 500);
            }
        }

        $audioUrl = $request->audio_url;
        $audioDuree = $request->input('audio_duree') ? (int)$request->input('audio_duree') : null;

        // Si note vocale uploadée directement
        if ($request->hasFile('audio')) {
            try {
                $fichierAudio = $request->file('audio');
                $ext = $fichierAudio->getClientOriginalExtension() ?: 'webm';
                $nomFichierAudio = 'vocal_' . time() . '_' . uniqid() . '.' . $ext;
                $cheminAudio = $fichierAudio->storeAs("chat/{$entrepriseId}/{$conversation->id}/audio", $nomFichierAudio, 'public');
                $audioUrl = '/storage/' . ltrim(str_replace('\\', '/', $cheminAudio), '/');

                // Sync vers Cloudflare R2 CDN
                try {
                    $r2Key = "chat/{$entrepriseId}/{$conversation->id}/audio/{$nomFichierAudio}";
                    $mimeAudio = $fichierAudio->getClientMimeType() ?: 'audio/webm';
                    $r2Url = \App\Services\CloudflareR2::upload($r2Key, file_get_contents($fichierAudio->getRealPath()), $mimeAudio);
                    if ($r2Url) $audioUrl = $r2Url;
                } catch (\Throwable $r2Err) {
                    \Log::warning("R2 chat audio upload fallback: " . $r2Err->getMessage());
                }
            } catch (\Throwable $e) {
                return response()->json(['error' => 'Erreur enregistrement audio: ' . $e->getMessage()], 500);
            }
        }

        $message = Message::create([
            'entreprise_id' => $entrepriseId,
            'conversation_id' => $conversation->id,
            'auteur_id' => $compte->id,
            'contenu' => !empty($request->contenu) ? trim($request->contenu) : null,
            'photo_url' => $photoUrl,
            'photo_nom' => $photoNom,
            'audio_url' => $audioUrl,
            'audio_duree' => $audioDuree,
        ]);

        // Mettre à jour la date du dernier message
        $conversation->update([
            'dernier_message_id' => $message->id,
            'dernier_message_at' => now(),
        ]);

        // L'auteur a lu son propre message
        ConversationMembre::where('conversation_id', $conversation->id)
            ->where('compte_id', $compte->id)
            ->update([
                'dernier_lu_message_id' => $message->id,
                'dernier_lu_at' => now(),
            ]);

        // Notifier en push tous les autres membres de la conversation
        try {
            $destinatairesIds = ConversationMembre::where('conversation_id', $conversation->id)
                ->where('compte_id', '!=', $compte->id)
                ->pluck('compte_id')
                ->toArray();
            if (!empty($destinatairesIds)) {
                $texteNotification = !empty($message->contenu)
                    ? $message->contenu
                    : ($photoUrl ? '[Photo envoyée]' : ($audioUrl ? '[Note vocale]' : 'Nouveau message'));
                \App\Services\NotificationPushService::notifierNouveauMessage(
                    $destinatairesIds,
                    $compte->nom,
                    $texteNotification,
                    $conversation->intervention_id
                );
            }
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("[Messagerie] Warning push notification: " . $e->getMessage());
        }

        $normaliserUrl = function (?string $url) {
            if (!$url) return null;
            if (str_starts_with($url, 'https://pub-') || str_contains($url, 'r2.dev')) {
                return $url;
            }
            if (str_starts_with($url, '/storage/')) {
                return 'https://chaptech.fibretrack.mantota.com' . $url;
            }
            return preg_replace('#^https?://[^/]+/storage/#i', 'https://chaptech.fibretrack.mantota.com/storage/', $url);
        };

        return response()->json([
            'id' => $message->id,
            'contenu' => $message->contenu,
            'photo_url' => $normaliserUrl($message->photo_url),
            'photo_nom' => $message->photo_nom,
            'audio_url' => $normaliserUrl($message->audio_url),
            'audio_duree' => $message->audio_duree,
            'auteur' => [
                'id' => $compte->id,
                'nom' => $compte->nom,
                'role' => $compte->role,
            ],
            'est_moi' => true,
            'created_at' => $message->created_at?->toIso8601String(),
        ], 201);
    }

    /**
     * DELETE /api/v1/messagerie/messages/{id} — suppression d'un message (auteur ou admin seulement §6 ter).
     */
    public function supprimerMessage(string $id)
    {
        $compte = Tenant::compte();
        $message = Message::findOrFail($id);

        if ((int)$message->auteur_id !== (int)$compte->id && $compte->role !== 'admin' && $compte->role !== 'super_admin') {
            return response()->json(['error' => 'Seul l\'auteur du message ou l\'administrateur peut le supprimer'], 403);
        }

        $message->update(['supprime_par' => $compte->id]);
        $message->delete(); // Soft delete

        return response()->json(['ok' => true]);
    }

    /**
     * Vérifie que le compte a bien le droit de lire/écrire dans la conversation.
     */
    private function verifierAccesConversation(Conversation $conversation, Compte $compte): void
    {
        if ($compte->role === 'super_admin' || $compte->role === 'admin') {
            return;
        }

        $estMembre = ConversationMembre::where('conversation_id', $conversation->id)
            ->where('compte_id', $compte->id)
            ->exists();

        if (!$estMembre) {
            abort(403, 'Accès non autorisé à cette conversation');
        }
    }

    /**
     * Garantit l'existence des canaux collectifs (Général, Villes, Équipes) §6 ter.
     */
    public static function publierMessageGeneral(?int $entrepriseId, string $contenu, ?int $auteurId = null): void
    {
        if (!$entrepriseId || trim($contenu) === '') {
            return;
        }
        try {
            $general = Conversation::firstOrCreate([
                'entreprise_id' => $entrepriseId,
                'type' => 'entreprise',
            ], [
                'titre' => 'Annonces & Général Entreprise',
            ]);

            $auteur = $auteurId ?: (Tenant::compte()?->id ?? Compte::withoutGlobalScopes()->where('entreprise_id', $entrepriseId)->value('id'));
            if (!$auteur) {
                return;
            }

            $msg = Message::create([
                'entreprise_id' => $entrepriseId,
                'conversation_id' => $general->id,
                'auteur_id' => $auteur,
                'contenu' => trim($contenu),
            ]);

            $general->update([
                'dernier_message_id' => $msg->id,
                'dernier_message_at' => now(),
            ]);
        } catch (\Throwable $e) {}
    }

    public static function synchroniserCanaux(?int $entrepriseId): void
    {
        if (!$entrepriseId) {
            return;
        }

        // 1. Canal Entreprise Général (Tous les comptes actifs de l'entreprise)
        $general = Conversation::firstOrCreate([
            'entreprise_id' => $entrepriseId,
            'type' => 'entreprise',
        ], [
            'titre' => 'Annonces & Général Entreprise',
        ]);

        $comptes = Compte::withoutGlobalScopes()->where('entreprise_id', $entrepriseId)->where('actif', true)->get();
        foreach ($comptes as $c) {
            ConversationMembre::firstOrCreate([
                'entreprise_id' => $entrepriseId,
                'conversation_id' => $general->id,
                'compte_id' => $c->id,
            ], [
                'est_cache' => $c->role === 'super_admin',
            ]);
        }

        // 2. Canaux par Ville
        $villes = Ville::withoutGlobalScopes()->where('entreprise_id', $entrepriseId)->where('actif', true)->get();
        foreach ($villes as $v) {
            $canalVille = Conversation::firstOrCreate([
                'entreprise_id' => $entrepriseId,
                'type' => 'ville',
                'ville_id' => $v->id,
            ], [
                'titre' => "Canal Ville : {$v->nom}",
            ]);

            // Membres de la ville + comptes de base nationaux (admin, super_admin, coordinateur national sans ville)
            $membresVille = Compte::withoutGlobalScopes()
                ->where('entreprise_id', $entrepriseId)
                ->where('actif', true)
                ->where(function ($q) use ($v) {
                    $q->where('ville_id', $v->id)
                      ->orWhereNull('ville_id');
                })->get();

            foreach ($membresVille as $mv) {
                ConversationMembre::firstOrCreate([
                    'entreprise_id' => $entrepriseId,
                    'conversation_id' => $canalVille->id,
                    'compte_id' => $mv->id,
                ], [
                    'est_cache' => $mv->role === 'super_admin',
                ]);
            }
        }

        // 3. Canaux par Équipe
        $equipes = Equipe::withoutGlobalScopes()->where('entreprise_id', $entrepriseId)->where('actif', true)->get();
        foreach ($equipes as $eq) {
            $canalEq = Conversation::firstOrCreate([
                'entreprise_id' => $entrepriseId,
                'type' => 'equipe',
                'equipe_id' => $eq->id,
            ], [
                'titre' => "Canal Équipe : {$eq->nom}",
            ]);

            // Cloisonnement strict des équipes :
            // - Membres affectés à cette équipe (equipe_id)
            // - Chef de cette équipe (chef_compte_id ou role chef de l'équipe)
            // - Coordinateurs et superviseurs DE LA MÊME VILLE (ou nationaux si ville_id est null)
            // - Admins et super_admins
            $membresEq = Compte::withoutGlobalScopes()
                ->where('entreprise_id', $entrepriseId)
                ->where('actif', true)
                ->where(function ($q) use ($eq) {
                    $q->where('equipe_id', $eq->id)
                      ->orWhere('id', $eq->chef_compte_id)
                      ->orWhere(function ($q2) use ($eq) {
                          $q2->whereIn('role', ['coordonnateur', 'superviseur'])
                             ->where(function ($q3) use ($eq) {
                                 if ($eq->ville_id) {
                                     $q3->where('ville_id', $eq->ville_id)
                                        ->orWhereNull('ville_id');
                                 } else {
                                     $q3->whereNull('ville_id');
                                 }
                             });
                      })
                      ->orWhereIn('role', ['admin', 'super_admin']);
                })->get();

            foreach ($membresEq as $meq) {
                ConversationMembre::firstOrCreate([
                    'entreprise_id' => $entrepriseId,
                    'conversation_id' => $canalEq->id,
                    'compte_id' => $meq->id,
                ], [
                    'est_cache' => $meq->role === 'super_admin',
                ]);
            }
        }
    }

    private function assurerCanauxStandards(?int $entrepriseId): void
    {
        self::synchroniserCanaux($entrepriseId);
    }

    /**
     * Ajoute le compte super-admin en observateur invisible s'il existe.
     */
    private function ajouterSuperAdminCache(Conversation $conversation): void
    {
        // Le super-admin est un compte plateforme global sans entreprise_id ;
        // il a déjà un accès complet via verifierAccesConversation().
    }
}
