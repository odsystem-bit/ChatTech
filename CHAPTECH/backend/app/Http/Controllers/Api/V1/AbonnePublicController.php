<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Dossier;
use App\Models\Entreprise;
use App\Models\FtthTicketMaintenance;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;

/**
 * Portail Public Abonné (clients finaux fibre optique).
 * Zéro exposition de données internes : aucun code équipement sensible,
 * aucune donnée d'autre abonné, aucune cartographie interne.
 */
class AbonnePublicController extends Controller
{
    private function resolveEntrepriseId(?string $ville = null): int
    {
        // Privilégier l'organisation dédiée GFO si existante, sinon entreprise 1
        $gfo = Entreprise::where('nom', 'like', '%GFO%')->first();
        if ($gfo) {
            return (int) $gfo->id;
        }
        $first = Entreprise::orderBy('id')->first();
        return $first ? (int) $first->id : 1;
    }

    /**
     * GET /api/v1/public/abonne/statut-reseau?ville=Matoto
     * Retourne uniquement un statut public agrégé par quartier/ville.
     */
    public function statutReseau(Request $request)
    {
        $ville = trim((string) $request->query('ville', ''));
        $eid = $this->resolveEntrepriseId($ville);

        $q = FtthTicketMaintenance::withoutGlobalScopes()
            ->where('entreprise_id', $eid)
            ->whereNotIn('statut', ['cloture', 'rejete'])
            ->whereIn('priorite', ['critique', 'haute']);

        if ($ville !== '') {
            $q->where('ville_zone', 'like', "%{$ville}%");
        }

        $nbIncidents = (clone $q)->count();
        $villesDispo = ['Matoto', 'Sonfonia', 'Ratoma', 'Kaloum', 'Dixinn', 'Coyah'];

        return response()->json([
            'ville' => $ville !== '' ? $ville : 'Toutes les zones',
            'statut' => $nbIncidents > 0 ? 'incident_en_cours' : 'normal',
            'incidents_majeurs' => $nbIncidents,
            'message' => $nbIncidents > 0
                ? "Un incident réseau est actuellement en cours de résolution" . ($ville ? " sur {$ville}" : '') . ". Nos équipes techniques interviennent sur le terrain."
                : "Aucun incident majeur signalé" . ($ville ? " sur {$ville}" : '') . ". Le réseau fibre fonctionne normalement.",
            'villes' => $villesDispo,
            'verifie_le' => now()->format('d/m/Y H:i'),
        ]);
    }

    /**
     * GET /api/v1/public/abonne/suivi?q=MNT-2026-0001 ou téléphone
     * Retourne uniquement l'état d'avancement sans exposer de données confidentielles.
     */
    public function suivi(Request $request)
    {
        $q = trim((string) $request->query('q', ''));
        if (strlen($q) < 4) {
            return response()->json(['message' => 'Saisissez votre numéro de suivi (ex. MNT-2026-0001) ou votre numéro de téléphone.'], 422);
        }

        $resultats = [];

        // 1. Recherche dans les tickets de maintenance réseau (par référence ou téléphone mentionné dans la description)
        $tickets = FtthTicketMaintenance::withoutGlobalScopes()
            ->where(function ($sub) use ($q) {
                $sub->where('reference', 'like', "%{$q}%")
                    ->orWhere('description', 'like', "%{$q}%");
            })
            ->orderByDesc('created_at')
            ->limit(5)
            ->get(['reference', 'ville_zone', 'statut', 'priorite', 'titre', 'created_at', 'repare_at', 'cloture_at']);

        $labels = [
            'ouvert' => 'Signalement enregistré (en attente d\'attribution)',
            'assigne' => 'Pris en charge par une équipe technique',
            'en_route' => 'Technicien en route vers votre secteur',
            'sur_place' => 'Intervention technique en cours sur place',
            'diagnostique' => 'Diagnostic effectué, réparation en cours',
            'repare' => 'Réparation terminée (contrôle qualité en cours)',
            'cloture' => 'Intervention clôturée et rétablie',
            'rejete' => 'Demande clôturée',
        ];

        foreach ($tickets as $t) {
            $resultats[] = [
                'type' => 'panne',
                'reference' => $t->reference,
                'zone' => $t->ville_zone ?: 'Conakry',
                'statut' => $t->statut,
                'statut_libelle' => $labels[$t->statut] ?? $t->statut,
                'cree_le' => optional($t->created_at)->format('d/m/Y H:i'),
                'etape' => match ($t->statut) {
                    'ouvert' => 1,
                    'assigne' => 2,
                    'en_route' => 3,
                    'sur_place', 'diagnostique' => 4,
                    'repare', 'cloture' => 5,
                    default => 1,
                },
            ];
        }

        // 2. Recherche dans les dossiers de raccordement (par téléphone exact/partiel)
        $digits = preg_replace('/\D+/', '', $q);
        if (strlen($digits) >= 6) {
            $dossiers = Dossier::withoutGlobalScopes()
                ->where('client_telephone', 'like', "%{$digits}%")
                ->orderByDesc('created_at')
                ->limit(3)
                ->get(['id', 'client_nom', 'statut', 'statut_distribution', 'created_at']);

            foreach ($dossiers as $d) {
                $st = $d->statut ?: ($d->statut_distribution ?: 'en_attente');
                $resultats[] = [
                    'type' => 'raccordement',
                    'reference' => 'RACC-' . $d->id,
                    'zone' => 'Raccordement fibre',
                    'statut' => $st,
                    'statut_libelle' => match ($st) {
                        'termine', 'cloture' => 'Raccordement installé et activé',
                        'en_cours' => 'Technicien en cours d\'installation chez vous',
                        'distribue', 'assigne' => 'Technicien planifié pour votre raccordement',
                        default => 'Dossier enregistré, planification en cours',
                    },
                    'cree_le' => optional($d->created_at)->format('d/m/Y H:i'),
                    'etape' => in_array($st, ['termine', 'cloture'], true) ? 5 : ($st === 'en_cours' ? 4 : 2),
                ];
            }
        }

        return response()->json([
            'recherche' => $q,
            'resultats' => $resultats,
        ]);
    }

    /**
     * POST /api/v1/public/abonne/signaler-panne
     * Permet à un abonné de déclarer une panne -> crée un ticket GFO et renvoie sa référence de suivi.
     */
    public function signalerPanne(Request $request)
    {
        $data = $request->validate([
            'nom' => 'required|string|min:2|max:120',
            'telephone' => 'required|string|min:6|max:40',
            'ville_zone' => 'required|string|max:80',
            'quartier' => 'nullable|string|max:120',
            'symptome' => 'required|in:voyant_los_rouge,cable_arrache,connexion_coupee,debit_lent,autre',
            'details' => 'nullable|string|max:800',
            'latitude' => 'nullable|numeric|between:-90,90',
            'longitude' => 'nullable|numeric|between:-180,180',
        ]);

        $eid = $this->resolveEntrepriseId($data['ville_zone']);
        $causeMap = [
            'voyant_los_rouge' => 'cable_coupe',
            'cable_arrache' => 'cable_coupe',
            'connexion_coupee' => 'defaut_soudure',
            'debit_lent' => 'defaut_soudure',
            'autre' => 'autre',
        ];
        $symptomeLabels = [
            'voyant_los_rouge' => 'Voyant LOS rouge sur la box',
            'cable_arrache' => 'Câble fibre arraché / endommagé',
            'connexion_coupee' => 'Coupure totale Internet',
            'debit_lent' => 'Débit très lent / instable',
            'autre' => 'Incident fibre abonné',
        ];

        $seq = FtthTicketMaintenance::withoutGlobalScopes()->where('entreprise_id', $eid)->count() + 1;
        $ref = sprintf('ABN-%s-%04d', now()->format('Y'), $seq);

        $desc = "Signalement Portail Abonné\n"
            . "Abonné : {$data['nom']}\n"
            . "Téléphone : {$data['telephone']}\n"
            . "Quartier : " . ($data['quartier'] ?: $data['ville_zone']) . "\n"
            . "Symptôme : " . ($symptomeLabels[$data['symptome']] ?? $data['symptome'])
            . (!empty($data['details']) ? "\nDétails : {$data['details']}" : '');

        $ticket = FtthTicketMaintenance::withoutGlobalScopes()->create([
            'entreprise_id' => $eid,
            'ville_zone' => $data['ville_zone'],
            'reference' => $ref,
            'element_type' => 'pbo',
            'element_code' => 'ABONNE-' . preg_replace('/\D+/', '', $data['telephone']),
            'priorite' => $data['symptome'] === 'cable_arrache' ? 'haute' : 'normale',
            'statut' => 'ouvert',
            'cause' => $causeMap[$data['symptome']] ?? 'autre',
            'titre' => ($symptomeLabels[$data['symptome']] ?? 'Panne abonné') . ' · ' . ($data['quartier'] ?: $data['ville_zone']),
            'description' => $desc,
            'latitude' => $data['latitude'] ?? null,
            'longitude' => $data['longitude'] ?? null,
            'mode_materiel' => 'stock_tampon',
            'brin_valide_gfo' => true,
        ]);

        return response()->json([
            'reference' => $ticket->reference,
            'message' => "Votre signalement a bien été enregistré sous la référence {$ticket->reference}. Conservez ce numéro pour suivre l'intervention en direct.",
        ], 201);
    }

    /**
     * POST /api/v1/public/abonne/assistant
     * Assistant Abonné dédié : répond aux questions clients sans aucun accès aux données internes.
     */
    public function assistant(Request $request)
    {
        $data = $request->validate([
            'message' => 'required|string|min:2|max:600',
            'ville' => 'nullable|string|max:80',
        ]);

        $msg = trim($data['message']);
        $ville = trim((string) ($data['ville'] ?? ''));
        $eid = $this->resolveEntrepriseId($ville);

        $nbIncidents = FtthTicketMaintenance::withoutGlobalScopes()
            ->where('entreprise_id', $eid)
            ->whereNotIn('statut', ['cloture', 'rejete'])
            ->whereIn('priorite', ['critique', 'haute'])
            ->when($ville !== '', fn ($q) => $q->where('ville_zone', 'like', "%{$ville}%"))
            ->count();

        $etatContexte = $nbIncidents > 0
            ? "Il y a actuellement {$nbIncidents} incident(s) réseau majeur(s) en cours de résolution" . ($ville ? " sur {$ville}" : '') . "."
            : "Aucun incident réseau majeur n'est signalé actuellement" . ($ville ? " sur {$ville}" : '') . ".";

        $apiKey = env('OPENAI_API_KEY') ?: config('services.openai.key');
        if ($apiKey) {
            try {
                $resp = Http::withToken($apiKey)
                    ->timeout(20)
                    ->post('https://api.openai.com/v1/chat/completions', [
                        'model' => 'gpt-4o-mini',
                        'max_tokens' => 280,
                        'messages' => [
                            [
                                'role' => 'system',
                                'content' => "Tu es l'Assistant Abonné Fibre Optique ChapTech. Tu aides uniquement les clients finaux en français clair, chaleureux et concis (3 à 5 lignes max). "
                                    . "État temps réel du réseau : {$etatContexte} "
                                    . "Règles strictes : ne divulgue JAMAIS de données internes, mots de passe, noms d'employés ou codes techniques internes. "
                                    . "Si le client a un voyant LOS rouge ou une coupure, conseille de vérifier que le câble fibre n'est pas plié/débranché, de redémarrer la box 30s, et s'il n'y a pas d'incident général, de cliquer sur l'onglet 'Signaler une panne' pour obtenir un numéro de suivi.",
                            ],
                            ['role' => 'user', 'content' => $msg],
                        ],
                    ]);
                if ($resp->successful()) {
                    $reply = trim((string) $resp->json('choices.0.message.content'));
                    if ($reply !== '') {
                        return response()->json(['reponse' => $reply]);
                    }
                }
            } catch (\Throwable $e) {
                // Repli local instantané ci-dessous
            }
        }

        // Repli intelligent déterministe
        $low = mb_strtolower($msg);
        if (str_contains($low, 'los') || str_contains($low, 'rouge') || str_contains($low, 'coup')) {
            $reponse = "{$etatContexte}\n1. Vérifiez que le câble fibre blanc/jaune derrière votre box n'est ni plié ni débranché.\n2. Redémarrez votre box pendant 30 secondes.\n3. Si le voyant reste rouge, ouvrez l'onglet « Signaler une panne » pour déclencher une intervention technique.";
        } elseif (str_contains($low, 'suivi') || str_contains($low, 'raccord') || str_contains($low, 'technicien')) {
            $reponse = "Vous pouvez suivre votre raccordement ou votre dépannage en temps réel dans l'onglet « Suivre mon intervention » avec votre numéro de téléphone ou votre référence (ex. ABN-2026-0001).";
        } else {
            $reponse = "{$etatContexte} Je peux vous aider à vérifier l'état du réseau de votre quartier, faire un premier diagnostic de votre box fibre, ou vous guider pour déclarer et suivre une panne.";
        }

        return response()->json(['reponse' => $reponse]);
    }
}
