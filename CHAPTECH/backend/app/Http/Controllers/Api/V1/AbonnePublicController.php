<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Entreprise;
use App\Models\FtthEquipement;
use App\Models\FtthTicketMaintenance;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

/**
 * Portail Abonné MOONA Fibre (strictement isolé) + Gestion SAV MOONA & Escalade GFO.
 * L'abonné s'identifie uniquement par son Numéro de Ligne : il ne voit JAMAIS
 * aucun code technique interne (PBO, SPC, câble), aucun autre client, ni GFO.
 */
class AbonnePublicController extends Controller
{
    private function resolveGfoEntrepriseId(): int
    {
        $gfo = Entreprise::where('nom', 'like', '%GFO%')->first();
        if ($gfo) {
            return (int) $gfo->id;
        }
        $first = Entreprise::orderBy('id')->first();
        return $first ? (int) $first->id : 1;
    }

    /**
     * Vérifie silencieusement en coulisses si une panne secteur GFO touche la ligne.
     */
    private function verifierPanneSecteurPourLigne(object $ligne): array
    {
        $gfoEid = $this->resolveGfoEntrepriseId();
        $cacheKey = 'abonne:secteur:' . $gfoEid . ':' . md5(($ligne->cable_code ?? '') . '|' . ($ligne->pbo_code ?? '') . '|' . ($ligne->ville_zone ?? ''));
        $incident = Cache::remember($cacheKey, 15, function () use ($gfoEid, $ligne) {
            $q = FtthTicketMaintenance::withoutGlobalScopes()
                ->where('entreprise_id', $gfoEid)
                ->whereNotIn('statut', ['cloture', 'rejete'])
                ->whereIn('priorite', ['critique', 'haute'])
                ->where(function ($sub) use ($ligne) {
                    $matched = false;
                    if (!empty($ligne->cable_code)) {
                        $sub->orWhere('element_code', $ligne->cable_code);
                        $matched = true;
                    }
                    if (!empty($ligne->spc_code)) {
                        $sub->orWhere('element_code', $ligne->spc_code);
                        $matched = true;
                    }
                    if (!empty($ligne->pbo_code)) {
                        $sub->orWhere('element_code', $ligne->pbo_code);
                        $matched = true;
                    }
                    if (!$matched && !empty($ligne->ville_zone)) {
                        $sub->where('ville_zone', $ligne->ville_zone);
                    }
                });

            return $q->orderByDesc('created_at')->first(['statut', 'created_at']);
        });
        if ($incident) {
            return [
                'panne_secteur' => true,
                'statut' => 'panne_secteur_en_cours',
                'message' => "Une panne réseau collective est déjà détectée sur votre secteur ({$ligne->ville_zone}). Nos équipes techniques interviennent pour rétablir votre connexion au plus vite.",
            ];
        }

        return [
            'panne_secteur' => false,
            'statut' => 'normal',
            'message' => "Le réseau fibre de votre secteur ({$ligne->ville_zone}) fonctionne normalement.",
        ];
    }

    /**
     * POST /api/v1/public/abonne/identifier
     * Identifie l'abonné par son Numéro de Ligne attribué par MOONA.
     */
    public function identifier(Request $request)
    {
        $data = $request->validate([
            'numero_ligne' => 'required|string|min:4|max:50',
        ]);

        $num = strtoupper(trim($data['numero_ligne']));
        $ligne = DB::table('abonne_lignes')
            ->whereRaw('UPPER(numero_ligne) = ?', [$num])
            ->first();

        // Si absent de abonne_lignes, rechercher automatiquement dans les raccordements (ct_interventions)
        if (!$ligne) {
            $interv = \App\Models\Intervention::withoutGlobalScopes()
                ->with('ville')
                ->where(function ($q) use ($num) {
                    $q->whereRaw('UPPER(TRIM(client_tel)) = ?', [$num])
                      ->orWhereRaw('UPPER(TRIM(mobile)) = ?', [$num]);
                })
                ->orderByDesc('updated_at')
                ->first();

            if ($interv) {
                $pboCode = $interv->fat_ref ? trim($interv->fat_ref) : null;
                $pboEquip = $pboCode ? FtthEquipement::withoutGlobalScopes()->where('code', $pboCode)->first() : null;
                $idLigne = DB::table('abonne_lignes')->insertGetId([
                    'entreprise_id' => $interv->entreprise_id,
                    'numero_ligne' => $num,
                    'nom_abonne' => $interv->client_nom ?: 'Client Fibre',
                    'telephone' => $interv->mobile ?: $interv->client_tel,
                    'ville_zone' => $interv->ville?->nom ?: 'Matoto',
                    'quartier' => $interv->adresse,
                    'pbo_code' => $pboCode,
                    'pbo_port' => is_numeric($interv->port) ? (int) $interv->port : null,
                    'cable_code' => $pboEquip?->cable_code,
                    'statut' => 'actif',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                $ligne = DB::table('abonne_lignes')->where('id', $idLigne)->first();
            }
        }

        if (!$ligne) {
            return response()->json([
                'message' => "Numéro de ligne « {$num} » introuvable. Vérifiez le numéro figurant sur votre fiche de raccordement ChapTech.",
            ], 404);
        }

        $etat = $this->verifierPanneSecteurPourLigne($ligne);
        $tickets = DB::table('moona_tickets_sav')
            ->where('numero_ligne', $ligne->numero_ligne)
            ->orderByDesc('created_at')
            ->limit(5)
            ->get(['reference', 'symptome', 'statut', 'created_at', 'resolu_at']);

        $labels = [
            'ouvert' => 'Signalement reçu par le support ChapTech',
            'equipe_envoyee' => 'Équipe technique en cours d\'intervention',
            'escalade_gfo' => 'Intervention réseau en cours sur votre secteur',
            'resolu' => 'Connexion rétablie et dossier clôturé',
        ];

        $prenom = explode(' ', trim($ligne->nom_abonne))[0] ?: 'Client';

        return response()->json([
            'numero_ligne' => $ligne->numero_ligne,
            'prenom' => $prenom,
            'zone' => $ligne->quartier ?: $ligne->ville_zone,
            'statut_reseau' => $etat['statut'],
            'panne_secteur' => $etat['panne_secteur'],
            'message_reseau' => $etat['message'],
            'mes_tickets' => $tickets->map(fn ($t) => [
                'reference' => $t->reference,
                'statut' => $t->statut,
                'statut_libelle' => $labels[$t->statut] ?? $t->statut,
                'etape' => match ($t->statut) {
                    'ouvert' => 1,
                    'equipe_envoyee' => 3,
                    'escalade_gfo' => 4,
                    'resolu' => 5,
                    default => 1,
                },
                'cree_le' => $t->created_at ? date('d/m/Y H:i', strtotime($t->created_at)) : '',
            ])->values()->all(),
        ]);
    }

    /**
     * POST /api/v1/public/abonne/signaler-panne
     * Envoie TOUJOURS la plainte chez MOONA (moona_tickets_sav), jamais directement chez GFO.
     */
    public function signalerPanne(Request $request)
    {
        $data = $request->validate([
            'numero_ligne' => 'required|string|min:4|max:50',
            'symptome' => 'required|in:voyant_los_rouge,cable_arrache,connexion_coupee,debit_lent,autre',
            'details' => 'nullable|string|max:800',
            'latitude' => 'nullable|numeric|between:-90,90',
            'longitude' => 'nullable|numeric|between:-180,180',
        ]);

        $num = strtoupper(trim($data['numero_ligne']));
        $ligne = DB::table('abonne_lignes')->whereRaw('UPPER(numero_ligne) = ?', [$num])->first();
        if (!$ligne) {
            return response()->json(['message' => 'Numéro de ligne introuvable.'], 404);
        }

        $etat = $this->verifierPanneSecteurPourLigne($ligne);
        $seq = DB::table('moona_tickets_sav')->count() + 1;
        $ref = sprintf('SAV-%s-%04d', now()->format('Y'), $seq);

        $diagIa = $etat['panne_secteur']
            ? 'Panne secteur GFO déjà détectée en amont sur cette zone.'
            : 'Réseau infrastructure normal : probable défaut box, jarretière ou câble abonné (intervention équipe MOONA recommandée).';

        DB::table('moona_tickets_sav')->insert([
            'entreprise_id' => $ligne->entreprise_id,
            'reference' => $ref,
            'ligne_id' => $ligne->id,
            'numero_ligne' => $ligne->numero_ligne,
            'nom_abonne' => $ligne->nom_abonne,
            'telephone' => $ligne->telephone,
            'ville_zone' => $ligne->ville_zone,
            'quartier' => $ligne->quartier,
            'pbo_code' => $ligne->pbo_code,
            'cable_code' => $ligne->cable_code,
            'symptome' => $data['symptome'],
            'description' => $data['details'] ?? null,
            'diagnostic_ia' => $diagIa,
            'statut' => 'ouvert',
            'latitude' => $data['latitude'] ?? null,
            'longitude' => $data['longitude'] ?? null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json([
            'reference' => $ref,
            'message' => "Votre demande {$ref} a bien été transmise au support technique.",
        ], 201);
    }

    /**
     * POST /api/v1/public/abonne/assistant
     * Vrai Assistant IA OpenAI (gpt-4o-mini) branché sur config('services.openai.key').
     */
    public function assistant(Request $request)
    {
        $data = $request->validate([
            'numero_ligne' => 'required|string|min:4|max:50',
            'message' => 'required|string|min:2|max:600',
            'historique' => 'nullable|array|max:8',
        ]);

        $num = strtoupper(trim($data['numero_ligne']));
        $ligne = DB::table('abonne_lignes')->whereRaw('UPPER(numero_ligne) = ?', [$num])->first();
        if (!$ligne) {
            return response()->json(['message' => 'Numéro de ligne introuvable.'], 404);
        }

        $etat = $this->verifierPanneSecteurPourLigne($ligne);
        $prenom = explode(' ', trim($ligne->nom_abonne))[0] ?: 'Client';
        $apiKey = (string) (config('services.openai.key') ?: env('OPENAI_API_KEY') ?: '');

        $systemPrompt = "Tu es l'assistant client officiel de ChapTech Assistance Fibre (en Guinée). "
            . "Tu parles à {$prenom} (ligne {$ligne->numero_ligne}, secteur {$ligne->ville_zone}). "
            . "État réel vérifié automatiquement pour sa ligne : {$etat['message']} "
            . "RÈGLES ABSOLUES DE CONFIDENTIALITÉ : "
            . "1. Ne mentionne JAMAIS le nom 'GFO', ni aucun code technique interne (PBO, FAT, SPC, SRO, câble, OLT). "
            . "2. Parle toujours au nom de l'assistance ChapTech, en français clair, humain, courtois et concis (3 à 5 phrases max). "
            . "3. Si une panne secteur est déjà active, rassure le client : inutile de toucher sa box ni de créer un ticket, les équipes travaillent déjà dessus. "
            . "4. Si le réseau secteur est normal et que le client a un voyant LOS rouge ou pas d'Internet : guide-le en 2-3 étapes simples (vérifier câble fibre non plié, alimentation, redémarrer la box 30s) et invite-le à cliquer sur le bouton « Signaler une panne » si le souci persiste afin qu'une équipe intervienne.";

        $messages = [['role' => 'system', 'content' => $systemPrompt]];
        foreach ((array) ($data['historique'] ?? []) as $h) {
            if (!empty($h['text']) && in_array($h['role'] ?? '', ['user', 'bot'], true)) {
                $messages[] = [
                    'role' => $h['role'] === 'user' ? 'user' : 'assistant',
                    'content' => mb_substr((string) $h['text'], 0, 500),
                ];
            }
        }
        $messages[] = ['role' => 'user', 'content' => trim($data['message'])];

        if ($apiKey !== '') {
            try {
                $resp = Http::withToken($apiKey)
                    ->timeout(8)
                    ->post('https://api.openai.com/v1/chat/completions', [
                        'model' => 'gpt-4o-mini',
                        'temperature' => 0.3,
                        'max_tokens' => 180,
                        'messages' => $messages,
                    ]);
                if ($resp->successful()) {
                    $reply = trim((string) $resp->json('choices.0.message.content'));
                    if ($reply !== '') {
                        return response()->json([
                            'reponse' => $reply,
                            'moteur' => 'openai',
                            'panne_secteur' => $etat['panne_secteur'],
                        ]);
                    }
                }
            } catch (\Throwable $e) {
                // Repli gracieux ci-dessous
            }
        }

        return response()->json([
            'reponse' => $etat['panne_secteur']
                ? "Bonjour {$prenom}. {$etat['message']} Vous n'avez aucune manipulation à faire sur votre box."
                : "Bonjour {$prenom}. Le réseau de votre secteur fonctionne normalement. Vérifiez que le câble fibre derrière votre box n'est pas plié, redémarrez votre box 30 secondes, puis cliquez sur « Signaler une panne à MOONA » si le voyant reste rouge.",
            'moteur' => 'local_fallback',
            'panne_secteur' => $etat['panne_secteur'],
        ]);
    }

    // =========================================================================
    // ENDPOINTS AUTHENTIFIÉS MOONA / GFO (Gestion SAV Abonnés & Escalade GFO)
    // =========================================================================

    public function listeSavMoona()
    {
        $eid = Tenant::entrepriseId() ?: $this->resolveGfoEntrepriseId();
        $tickets = DB::table('moona_tickets_sav')
            ->where('entreprise_id', $eid)
            ->orderByDesc('created_at')
            ->limit(150)
            ->get();

        $lignes = DB::table('abonne_lignes')
            ->where('entreprise_id', $eid)
            ->orderByDesc('created_at')
            ->limit(150)
            ->get();

        return response()->json([
            'tickets_sav' => $tickets,
            'lignes' => $lignes,
        ]);
    }

    public function storeLigneAbonne(Request $request)
    {
        $data = $request->validate([
            'numero_ligne' => 'required|string|min:4|max:50',
            'nom_abonne' => 'required|string|max:140',
            'telephone' => 'nullable|string|max:40',
            'ville_zone' => 'nullable|string|max:80',
            'quartier' => 'nullable|string|max:140',
            'pbo_code' => 'nullable|string|max:140',
            'pbo_port' => 'nullable|integer|min:1|max:32',
        ]);

        $eid = Tenant::entrepriseId() ?: $this->resolveGfoEntrepriseId();
        $pbo = !empty($data['pbo_code'])
            ? FtthEquipement::where('code', trim($data['pbo_code']))->first()
            : null;

        DB::table('abonne_lignes')->updateOrInsert(
            ['numero_ligne' => strtoupper(trim($data['numero_ligne']))],
            [
                'entreprise_id' => $eid,
                'nom_abonne' => trim($data['nom_abonne']),
                'telephone' => $data['telephone'] ?? null,
                'ville_zone' => $data['ville_zone'] ?: ($pbo?->ville_zone ?: 'Matoto'),
                'quartier' => $data['quartier'] ?? null,
                'pbo_code' => $pbo?->code ?: ($data['pbo_code'] ?? null),
                'pbo_port' => $data['pbo_port'] ?? null,
                'cable_code' => $pbo?->cable_code,
                'statut' => 'actif',
                'updated_at' => now(),
                'created_at' => now(),
            ]
        );

        return response()->json(['message' => 'Ligne abonné enregistrée.'], 201);
    }

    public function updateSavMoona(Request $request, int $id)
    {
        $data = $request->validate([
            'statut' => 'required|in:ouvert,equipe_envoyee,resolu',
        ]);
        $eid = Tenant::entrepriseId() ?: $this->resolveGfoEntrepriseId();
        $upd = ['statut' => $data['statut'], 'updated_at' => now()];
        if ($data['statut'] === 'resolu') {
            $upd['resolu_at'] = now();
        }
        DB::table('moona_tickets_sav')->where('id', $id)->where('entreprise_id', $eid)->update($upd);
        return response()->json(['message' => 'Ticket SAV MOONA mis à jour.']);
    }

    /**
     * POST /api/v1/ftth/moona-sav/{id}/escalader-gfo
     * MOONA escalade le ticket vers GFO Guinée -> crée le ticket maintenance GFO pré-rempli !
     */
    public function escaladerVersGfo(Request $request, int $id)
    {
        $data = $request->validate([
            'motif_escalade' => 'required|string|min:4|max:500',
            'cause' => 'nullable|in:cable_brule,cable_coupe,cable_vandalise,pbo_sature,poteau_endommage,defaut_soudure,densification,autre',
        ]);

        $eid = Tenant::entrepriseId() ?: $this->resolveGfoEntrepriseId();
        $sav = DB::table('moona_tickets_sav')->where('id', $id)->where('entreprise_id', $eid)->first();
        if (!$sav) {
            return response()->json(['message' => 'Ticket SAV introuvable.'], 404);
        }
        if ($sav->ticket_gfo_id) {
            return response()->json(['message' => "Déjà escaladé vers GFO ({$sav->ticket_gfo_ref})."], 422);
        }

        $gfoEid = $this->resolveGfoEntrepriseId();
        $pbo = !empty($sav->pbo_code)
            ? FtthEquipement::withoutGlobalScopes()->where('entreprise_id', $gfoEid)->where('code', $sav->pbo_code)->first()
            : null;
        $seq = FtthTicketMaintenance::withoutGlobalScopes()->where('entreprise_id', $gfoEid)->count() + 1;
        $refGfo = sprintf('MNT-%s-%04d', now()->format('Y'), $seq);

        $ticketGfo = FtthTicketMaintenance::withoutGlobalScopes()->create([
            'entreprise_id' => $gfoEid,
            'ville_zone' => $sav->ville_zone ?: 'Matoto',
            'reference' => $refGfo,
            'sro_code' => $pbo?->sro_code,
            'element_type' => $sav->pbo_code ? 'pbo' : 'cable',
            'element_code' => $sav->pbo_code ?: ($sav->cable_code ?: $sav->numero_ligne),
            'priorite' => 'haute',
            'statut' => 'ouvert',
            'cause' => $data['cause'] ?: 'defaut_soudure',
            'titre' => "Escalade MOONA ({$sav->reference}) · " . ($sav->pbo_code ?: $sav->numero_ligne),
            'description' => "Escaladé par MOONA Fibre suite au ticket SAV {$sav->reference} (Ligne {$sav->numero_ligne}).\nMotif terrain MOONA : {$data['motif_escalade']}",
            'latitude' => $pbo?->latitude ?: $sav->latitude,
            'longitude' => $pbo?->longitude ?: $sav->longitude,
            'cree_par_compte_id' => Tenant::compte()?->id,
            'mode_materiel' => 'stock_tampon',
            'brin_valide_gfo' => true,
            'garantie_jours' => 60,
        ]);

        DB::table('moona_tickets_sav')->where('id', $id)->update([
            'statut' => 'escalade_gfo',
            'ticket_gfo_id' => $ticketGfo->id,
            'ticket_gfo_ref' => $ticketGfo->reference,
            'motif_escalade' => $data['motif_escalade'],
            'updated_at' => now(),
        ]);

        Cache::forever("ftth:ver:ent:{$gfoEid}", ((int) Cache::get("ftth:ver:ent:{$gfoEid}", 1)) + 1);

        return response()->json([
            'message' => "Ticket escaladé vers GFO Guinée sous la référence {$ticketGfo->reference}.",
            'ticket_gfo_ref' => $ticketGfo->reference,
        ], 201);
    }
}
