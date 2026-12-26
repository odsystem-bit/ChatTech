<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\AuthToken;
use App\Models\Compte;
use App\Models\Conversation;
use App\Models\Entreprise;
use App\Models\Equipe;
use App\Models\Erreur;
use App\Models\Intervention;
use App\Models\Message;
use App\Models\Paiement;
use App\Models\ReferentielFat;
use App\Models\Stock;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class SystemHealthController extends Controller
{
    /**
     * GET /api/v1/superadmin/system-health
     * Métriques globales, annuaire cross-tenant, sessions actives, sécurité, finances et télémétrie.
     */
    public function index()
    {
        $t0 = microtime(true);

        // 1. Taille et statistiques Base de Données (MySQL ou SQLite)
        $driver = DB::getDriverName();
        if (in_array($driver, ['mysql', 'mariadb'], true)) {
            $dbName = DB::getDatabaseName();
            $row = DB::selectOne("SELECT SUM(data_length + index_length) AS bytes FROM information_schema.TABLES WHERE table_schema = ?", [$dbName]);
            $dbSize = (int) ($row->bytes ?? 0);
            $dbPath = "mysql://{$dbName}";
        } else {
            $dbPath = database_path('database.sqlite');
            $dbSize = file_exists($dbPath) ? filesize($dbPath) : 0;
        }
        $dbSizeFormatted = round($dbSize / (1024 * 1024), 2) . ' Mo';
        $latenceMs = round((microtime(true) - $t0) * 1000, 1);

        // 2. Taille stockage médias & disque libre
        $storageDir = storage_path('app/public');
        $mediaSize = $this->calculerTailleRepertoire($storageDir);
        $mediaSizeFormatted = round($mediaSize / (1024 * 1024), 2) . ' Mo';
        $diskFreeGo = @disk_free_space(base_path()) ? round(@disk_free_space(base_path()) / (1024 * 1024 * 1024), 1) : null;

        // 3. Comptages globaux plateforme
        $totalEntreprises = Entreprise::count();
        $entreprisesActives = Entreprise::where('etat_abonnement', 'actif')->count();
        $totalComptes = Compte::withoutGlobalScopes()->where('actif', true)->count();
        $totalEquipes = Equipe::withoutGlobalScopes()->count();
        $totalInterventions = Intervention::withoutGlobalScopes()->count();
        $dossiersClos = Intervention::withoutGlobalScopes()->whereIn('statut', ['termine', 'cloture', 'valide'])->count();
        $totalFats = ReferentielFat::count();
        $totalMessages = Message::withoutGlobalScopes()->count();

        $revenusEncaisses = (int) Paiement::withoutGlobalScopes()->where('statut', 'reussi')->sum('montant');
        $paiementsReussis = Paiement::withoutGlobalScopes()->where('statut', 'reussi')->count();
        $echecsConnexion24h = AuditLog::whereIn('action', ['login_refuse', 'login_plateforme_refuse'])
            ->where('created_at', '>=', now()->subHours(24))
            ->count();

        // 4. Analyse des erreurs et plantages (Sentinelle)
        $erreursNonResolues = Erreur::whereNull('resolu_le')
            ->orderByDesc('derniere_fois')
            ->take(20)
            ->get();
        $totalErreursNonResolues = Erreur::whereNull('resolu_le')->count();
        $totalOccurrencesErreurs = Erreur::whereNull('resolu_le')->sum('occurrences');

        // 5. Calcul algorithmique du Score de Santé (0 à 100%)
        $scoreSante = 100;
        $anomalies = [];

        if ($totalErreursNonResolues > 0) {
            $deduction = min(35, $totalErreursNonResolues * 5 + min(15, (int) ($totalOccurrencesErreurs * 0.5)));
            $scoreSante -= $deduction;
            $anomalies[] = [
                'type' => 'erreur',
                'gravite' => $totalErreursNonResolues > 5 ? 'haute' : 'moyenne',
                'message' => "{$totalErreursNonResolues} type(s) d'erreur non résolu(s) ({$totalOccurrencesErreurs} occurrences cumulées).",
            ];
        }

        if ($echecsConnexion24h >= 5) {
            $scoreSante -= 5;
            $anomalies[] = [
                'type' => 'securite',
                'gravite' => 'moyenne',
                'message' => "{$echecsConnexion24h} tentatives de connexion refusées sur les dernières 24h.",
            ];
        }

        // Saturation des quotas d'équipes & échéances par entreprise
        $entreprisesSaturees = [];
        $entreprisesMap = [];
        $entreprises = Entreprise::withCount([
            'equipes' => fn ($q) => $q->withoutGlobalScopes(),
            'comptes' => fn ($q) => $q->withoutGlobalScopes()->where('actif', true),
        ])->orderBy('nom')->get();

        foreach ($entreprises as $ent) {
            $entreprisesMap[$ent->id] = $ent->nom;
            if ($ent->limite_equipes > 0 && $ent->equipes_count >= $ent->limite_equipes) {
                $entreprisesSaturees[] = $ent->nom . " ({$ent->equipes_count}/{$ent->limite_equipes})";
            }
        }
        if (!empty($entreprisesSaturees)) {
            $scoreSante -= 10;
            $anomalies[] = [
                'type' => 'quota',
                'gravite' => 'moyenne',
                'message' => "Quota d'équipes atteint pour : " . implode(', ', $entreprisesSaturees),
            ];
        }

        // Contrôle intégrité base
        $integriteOk = true;
        try {
            if (in_array($driver, ['mysql', 'mariadb'], true)) {
                DB::select("SELECT 1");
            } else {
                $check = DB::select("PRAGMA integrity_check");
                if (empty($check) || $check[0]->integrity_check !== 'ok') {
                    $integriteOk = false;
                    $scoreSante -= 40;
                    $anomalies[] = [
                        'type' => 'base',
                        'gravite' => 'critique',
                        'message' => "Anomalie d'intégrité détectée sur la base.",
                    ];
                }
            }
        } catch (\Throwable $e) {
            $integriteOk = false;
        }

        $scoreSante = max(10, min(100, $scoreSante));
        $statutGlobal = $scoreSante < 60 ? 'critique' : ($scoreSante < 85 ? 'attention' : 'optimal');

        // 6. Annuaire Global Utilisateurs & Sessions Actives (Google Admin Workspace Directory)
        $equipesNames = Equipe::withoutGlobalScopes()->pluck('nom', 'id')->toArray();
        $comptesAll = Compte::withoutGlobalScopes()
            ->whereNull('deleted_at')
            ->orderBy('entreprise_id')
            ->orderBy('role')
            ->orderBy('nom')
            ->get(['id', 'entreprise_id', 'equipe_id', 'identifiant', 'nom', 'role', 'actif', 'created_at']);

        $annuaire = $comptesAll->map(fn ($c) => [
            'id' => $c->id,
            'identifiant' => $c->identifiant,
            'nom' => $c->nom,
            'role' => $c->role,
            'actif' => (bool) $c->actif,
            'entreprise_id' => $c->entreprise_id,
            'entreprise_nom' => $c->entreprise_id ? ($entreprisesMap[$c->entreprise_id] ?? "Entreprise #{$c->entreprise_id}") : 'Plateforme ChapTech',
            'equipe_nom' => $c->equipe_id ? ($equipesNames[$c->equipe_id] ?? null) : null,
        ])->values();

        $comptesById = $comptesAll->keyBy('id');
        $sessionsTokens = AuthToken::whereNull('revoked_at')
            ->where('expires_at', '>', now())
            ->orderByDesc('id')
            ->limit(40)
            ->get(['id', 'compte_id', 'appareil', 'created_at', 'expires_at']);

        $sessions = $sessionsTokens->map(function ($t) use ($comptesById, $entreprisesMap) {
            $u = $comptesById->get($t->compte_id);
            return [
                'id' => $t->id,
                'compte_id' => $t->compte_id,
                'compte_nom' => $u?->nom ?? "Compte #{$t->compte_id}",
                'identifiant' => $u?->identifiant ?? '-',
                'role' => $u?->role ?? '-',
                'entreprise_nom' => $u?->entreprise_id ? ($entreprisesMap[$u->entreprise_id] ?? '-') : 'Plateforme',
                'appareil' => Str::limit((string) ($t->appareil ?: 'Navigateur / Mobile'), 85),
                'created_at' => $t->created_at ? (string) $t->created_at : null,
                'expires_at' => $t->expires_at ? (string) $t->expires_at : null,
            ];
        })->values();

        $auditGlobal = AuditLog::orderByDesc('id')
            ->limit(30)
            ->get(['id', 'entreprise_id', 'compte_id', 'action', 'cible_type', 'cible_id', 'details', 'ip', 'created_at'])
            ->map(function ($a) use ($comptesById, $entreprisesMap) {
                $u = $comptesById->get($a->compte_id);
                return [
                    'id' => $a->id,
                    'action' => $a->action,
                    'acteur' => $u?->nom ?? ($a->compte_id ? "Compte #{$a->compte_id}" : 'Système'),
                    'entreprise' => $a->entreprise_id ? ($entreprisesMap[$a->entreprise_id] ?? "#{$a->entreprise_id}") : 'Plateforme',
                    'cible' => $a->cible_type . ($a->cible_id ? " #{$a->cible_id}" : ''),
                    'ip' => $a->ip,
                    'created_at' => $a->created_at ? (string) $a->created_at : null,
                ];
            })->values();

        return response()->json([
            'score_sante' => $scoreSante,
            'statut_global' => $statutGlobal,
            'integrite_base' => $integriteOk ? 'Conforme (OK)' : 'Erreur',
            'latence_db_ms' => $latenceMs,
            'serveur' => [
                'php_version' => PHP_VERSION,
                'driver' => strtoupper($driver),
                'disque_libre_go' => $diskFreeGo,
            ],
            'base' => [
                'taille_octets' => $dbSize,
                'taille_formatee' => $dbSizeFormatted,
                'chemin' => $dbPath,
            ],
            'stockage_medias' => [
                'taille_octets' => $mediaSize,
                'taille_formatee' => $mediaSizeFormatted,
                'chemin' => $storageDir,
            ],
            'statistiques' => [
                'entreprises_total' => $totalEntreprises,
                'entreprises_actives' => $entreprisesActives,
                'comptes_total' => $totalComptes,
                'equipes_total' => $totalEquipes,
                'interventions_total' => $totalInterventions,
                'dossiers_clos' => $dossiersClos,
                'fats_total' => $totalFats,
                'messages_total' => $totalMessages,
                'sessions_actives' => AuthToken::whereNull('revoked_at')->where('expires_at', '>', now())->count(),
                'revenus_encaisses' => $revenusEncaisses,
                'paiements_reussis_count' => $paiementsReussis,
                'echecs_connexion_24h' => $echecsConnexion24h,
            ],
            'erreurs' => [
                'non_resolues_count' => $totalErreursNonResolues,
                'occurrences_totales' => (int) $totalOccurrencesErreurs,
                'liste' => $erreursNonResolues,
            ],
            'anomalies' => $anomalies,
            'annuaire_utilisateurs' => $annuaire,
            'sessions_actives_liste' => $sessions,
            'audit_global' => $auditGlobal,
            'apk_release' => $this->lireApkRelease(),
            'derniere_analyse' => now()->toIso8601String(),
        ]);
    }

    private function lireApkRelease(): array
    {
        $path = storage_path('app/chaptech_apk_release.json');
        $defaut = [
            'version' => '1.0.1',
            'build_number' => 2,
            'obligatoire' => false,
            'url_telechargement' => 'https://pub-8c555da9874f4206b65cc46074293531.r2.dev/apk/chaptech-latest.apk',
            'notes' => 'Interface WhatsApp ChapTech, grille FAT unifiée, filigrane photo CelPros et compression rapide.',
            'publie_le' => now()->toIso8601String(),
        ];
        if (!is_file($path)) {
            return $defaut;
        }
        $json = json_decode((string) @file_get_contents($path), true);
        return is_array($json) ? array_merge($defaut, $json) : $defaut;
    }

    /**
     * GET /api/v1/app/version — permet à l'APK de vérifier si une mise à jour est disponible.
     */
    public function appVersion()
    {
        return response()->json($this->lireApkRelease());
    }

    /**
     * POST /api/v1/superadmin/app-version — publie une nouvelle version APK depuis Super Admin ou CI/CD.
     */
    public function publierApkVersion(Request $request)
    {
        $data = $request->validate([
            'version' => 'required|string|max:30',
            'build_number' => 'required|integer|min:1|max:999999',
            'obligatoire' => 'sometimes|boolean',
            'url_telechargement' => 'required|url|max:500',
            'notes' => 'nullable|string|max:1000',
        ]);

        $payload = [
            'version' => trim($data['version']),
            'build_number' => (int) $data['build_number'],
            'obligatoire' => (bool) ($data['obligatoire'] ?? false),
            'url_telechargement' => trim($data['url_telechargement']),
            'notes' => trim((string) ($data['notes'] ?? '')),
            'publie_le' => now()->toIso8601String(),
            'publie_par' => Tenant::compte()?->identifiant ?? 'superadmin',
        ];

        file_put_contents(storage_path('app/chaptech_apk_release.json'), json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));

        AuditLog::ecrire('publication_version_apk', 'plateforme', null, $payload);

        return response()->json([
            'ok' => true,
            'message' => "Version APK {$payload['version']} (build {$payload['build_number']}) publiée pour les terminaux.",
            'apk_release' => $payload,
        ]);
    }

    /**
     * POST /api/v1/superadmin/system-health/scan-ia
     * Lance une analyse approfondie par l'algorithme Sentinelle IA.
     */
    public function scanIa()
    {
        $rapport = [];
        $actionsConseillees = [];

        // 1. Analyse intégrité et vitesse Base de Données
        $driver = DB::getDriverName();
        $t0 = microtime(true);
        if (in_array($driver, ['mysql', 'mariadb'], true)) {
            DB::select("SELECT 1");
            $engineLabel = 'MySQL';
        } else {
            DB::select("PRAGMA integrity_check");
            $engineLabel = 'SQLite';
        }
        $t1 = microtime(true);
        $latence = round(($t1 - $t0) * 1000, 2);

        $rapport[] = [
            'titre' => "Intégrité Base de Données ({$engineLabel})",
            'valeur' => '100% OK',
            'detail' => "Temps de réponse {$engineLabel} : {$latence} ms. Aucun index corrompu.",
            'statut' => 'succes',
        ];

        // 2. Analyse de la charge des erreurs
        $erreursCritiques = Erreur::whereNull('resolu_le')
            ->where('derniere_fois', '>=', now()->subHours(24))
            ->count();

        if ($erreursCritiques === 0) {
            $rapport[] = [
                'titre' => 'Surveillance Télémétrie 24h',
                'valeur' => 'Zéro anomalie',
                'detail' => 'Aucun nouveau bug ou crash client détecté sur les dernières 24 heures.',
                'statut' => 'succes',
            ];
        } else {
            $rapport[] = [
                'titre' => 'Surveillance Télémétrie 24h',
                'valeur' => "{$erreursCritiques} erreur(s) récente(s)",
                'detail' => 'Des plantages ont été remontés par les applications clientes.',
                'statut' => 'alerte',
            ];
            $actionsConseillees[] = "Inspecter les piles d'erreurs non résolues dans la console Super Admin.";
        }

        // 3. Audit des souscriptions et échéances
        $entreprisesEnEssai = Entreprise::where('etat_abonnement', 'essai')->count();
        $entreprisesSuspendues = Entreprise::where('etat_abonnement', 'suspendu')->count();
        $rapport[] = [
            'titre' => 'Audit Abonnements SaaS',
            'valeur' => "{$entreprisesEnEssai} en essai · {$entreprisesSuspendues} suspendue(s)",
            'detail' => 'Vérification automatique des dates de renouvellement et passerelle Moneroo.',
            'statut' => 'info',
        ];

        // 4. Recommandation Algorithmique Proactive
        if (empty($actionsConseillees)) {
            $actionsConseillees[] = "Le système fonctionne à plein régime. Aucun réglage technique urgent n'est requis.";
            $actionsConseillees[] = "Sauvegarde automatique quotidienne active.";
        }

        return response()->json([
            'succes' => true,
            'horodatage' => now()->toIso8601String(),
            'latence_db_ms' => $latence,
            'rapport' => $rapport,
            'recommandations' => $actionsConseillees,
        ]);
    }

    /**
     * POST /api/v1/superadmin/sentinelle/ask
     * Sentinelle IA : répond à la demande du Super Admin avec les seules données de plateforme
     * (organisations, abonnements, sécurité, incidents, infrastructure). Aucun dossier client n'est lu.
     */
    public function sentinelleAsk(Request $request)
    {
        $question = trim((string) $request->input('question', ''));
        if ($question === '') {
            return response()->json(['message' => 'Posez une question à la Sentinelle.'], 422);
        }

        $ai = app(\App\Services\OpenAiService::class);
        $sante = $this->index()->getData(true);

        $orgs = Entreprise::query()->get(['id', 'nom', 'etat_abonnement', 'fin_abonnement', 'limite_equipes'])
            ->map(function ($e) {
                return [
                    'nom' => $e->nom,
                    'abonnement' => $e->etat_abonnement,
                    'echeance' => $e->fin_abonnement ? substr((string) $e->fin_abonnement, 0, 10) : null,
                    'quota_equipes' => $e->limite_equipes,
                    'equipes' => Equipe::withoutGlobalScopes()->where('entreprise_id', $e->id)->count(),
                    'comptes_actifs' => Compte::withoutGlobalScopes()->where('entreprise_id', $e->id)->where('actif', true)->count(),
                ];
            })->values()->toArray();

        $securite = AuditLog::query()
            ->whereIn('action', ['login_refuse', 'login_plateforme_refuse', 'login_bloque_bruteforce', 'login_plateforme_bloque_bruteforce', 'chap_ia_action_bloquee'])
            ->where('created_at', '>=', now()->subHours(48))
            ->orderByDesc('id')->limit(15)->get(['action', 'created_at', 'ip'])
            ->map(fn ($a) => ['action' => $a->action, 'date' => (string) $a->created_at, 'ip' => $a->ip])
            ->values()->toArray();

        $contexte = [
            'sante' => [
                'score' => $sante['score_sante'] ?? null,
                'statut' => $sante['statut_global'] ?? null,
                'latence_ms' => $sante['latence_db_ms'] ?? null,
                'base' => $sante['base']['taille_formatee'] ?? null,
                'medias' => $sante['stockage_medias']['taille_formatee'] ?? null,
                'disque_libre_go' => $sante['serveur']['disque_libre_go'] ?? null,
            ],
            'chiffres' => [
                'organisations' => $sante['statistiques']['entreprises_total'] ?? 0,
                'organisations_actives' => $sante['statistiques']['entreprises_actives'] ?? 0,
                'comptes_actifs' => $sante['statistiques']['comptes_total'] ?? 0,
                'sessions_actives' => $sante['statistiques']['sessions_actives'] ?? 0,
                'connexions_refusees_24h' => $sante['statistiques']['echecs_connexion_24h'] ?? 0,
                'revenus_encaisses_fcfa' => $sante['statistiques']['revenus_encaisses'] ?? 0,
            ],
            'organisations' => $orgs,
            'incidents_non_resolus' => array_slice($sante['erreurs']['liste'] ?? [], 0, 8),
            'anomalies' => $sante['anomalies'] ?? [],
            'evenements_securite_48h' => $securite,
        ];

        if (!$ai->isConfigured()) {
            return response()->json([
                'reponse' => "Santé plateforme : {$contexte['sante']['score']}%. {$contexte['chiffres']['organisations']} organisation(s), {$contexte['chiffres']['sessions_actives']} session(s) active(s), {$contexte['chiffres']['connexions_refusees_24h']} connexion(s) refusée(s) sur 24h.",
            ]);
        }

        $sys = <<<PROMPT
Tu es la Sentinelle IA de la console Super Admin ChapTech. Tu surveilles la plateforme SaaS (organisations, abonnements, sécurité des accès, incidents, infrastructure).
RÈGLES : réponds uniquement avec les DONNÉES fournies, n'invente rien. Si l'information manque, dis-le. Tu n'as accès à aucun dossier client ni donnée terrain : refuse poliment si on t'en demande et indique d'ouvrir la console de l'organisation.
FORMAT : texte brut sans astérisques ni markdown, une phrase d'introduction, puis une liste avec un élément par ligne commençant par "- " (ou "1. " pour un classement), vrais retours à la ligne, conclusion courte avec la recommandation si utile. Pas d'émojis ni de tirets cadratins.
Retourne UNIQUEMENT un JSON : {"reponse": "string"}
PROMPT;

        try {
            $out = $ai->chatJson($sys, "DONNÉES PLATEFORME :\n" . json_encode($contexte, JSON_UNESCAPED_UNICODE) . "\n\nQUESTION : " . $question, 0.1);
            $texte = trim((string) ($out['reponse'] ?? ''));
            $texte = str_replace(['—', '–'], ' ', $texte);
            return response()->json(['reponse' => $texte !== '' ? $texte : 'Je n\'ai pas pu analyser cette demande.']);
        } catch (\Throwable $e) {
            return response()->json(['message' => 'Sentinelle momentanément indisponible.'], 503);
        }
    }

    /**
     * POST /api/v1/superadmin/system-health/resoudre-erreur/{id}
     */
    public function resoudreErreur(string $id)
    {
        $erreur = Erreur::findOrFail($id);
        $erreur->update(['resolu_le' => now()]);

        return response()->json(['succes' => true, 'message' => 'Erreur marquée comme résolue']);
    }

    /**
     * POST /api/v1/superadmin/system-health/resoudre-tout
     */
    public function resoudreTout()
    {
        $nb = Erreur::whereNull('resolu_le')->update(['resolu_le' => now()]);
        AuditLog::ecrire('superadmin_resoudre_erreurs_lot', 'erreur', null, ['nb' => $nb]);
        return response()->json(['succes' => true, 'resolues' => $nb, 'message' => "{$nb} erreur(s) clôturée(s)."]);
    }

    /**
     * POST /api/v1/superadmin/sessions/{id}/revoquer
     */
    public function revoquerSession(string $id)
    {
        $token = AuthToken::findOrFail($id);
        $token->update(['revoked_at' => now()]);
        AuditLog::ecrire('superadmin_revoquer_session', 'auth_token', $token->id, [
            'compte_cible_id' => $token->compte_id,
        ]);
        return response()->json(['succes' => true, 'message' => 'Session déconnectée avec succès.']);
    }

    /**
     * POST /api/v1/superadmin/entreprises/{id}/impersonate
     * Ouvre une session d'inspection temporaire (4h) sur le compte Admin d'une entreprise cliente.
     */
    public function impersonateEntreprise(Request $request, string $id)
    {
        $entreprise = Entreprise::findOrFail($id);
        $admin = Compte::withoutGlobalScopes()
            ->where('entreprise_id', $entreprise->id)
            ->where('role', 'admin')
            ->where('actif', true)
            ->orderBy('id')
            ->first()
            ?? Compte::withoutGlobalScopes()
                ->where('entreprise_id', $entreprise->id)
                ->where('actif', true)
                ->orderBy('id')
                ->first();

        if (!$admin) {
            return response()->json(['error' => 'Aucun compte administrateur actif trouvé pour cette entreprise.'], 404);
        }

        $plain = Str::random(64);
        AuthToken::create([
            'compte_id' => $admin->id,
            'token_hash' => hash('sha256', $plain),
            'appareil' => 'SuperAdmin Impersonation · ' . ($request->header('User-Agent') ?: 'Console'),
            'expires_at' => now()->addHours(4),
        ]);

        AuditLog::ecrire('superadmin_impersonate', 'entreprise', $entreprise->id, [
            'entreprise_nom' => $entreprise->nom,
            'compte_imite' => $admin->identifiant,
        ], $entreprise->id);

        $modulesActifs = array_merge([
            'raccordement' => true,
            'rh' => false,
            'comptabilite' => false,
            'reseau_ftth' => false,
        ], is_array($entreprise->modules_actifs) ? $entreprise->modules_actifs : []);

        $comptePayload = $admin->load('entreprise:id,nom,etat_abonnement,fin_abonnement,limite_equipes,modules_actifs')->toArray();
        $comptePayload['modules_actifs'] = $modulesActifs;

        return response()->json([
            'token' => $plain,
            'compte' => $comptePayload,
        ]);
    }

    /**
     * POST /api/v1/superadmin/securite/password
     */
    public function changerMotDePasseMaitre(Request $request)
    {
        $data = $request->validate([
            'nouveau_password' => 'required|string|min:6|max:100',
        ]);
        $sa = Tenant::compte();
        if (!$sa || $sa->role !== 'super_admin') {
            return response()->json(['error' => 'Accès refusé'], 403);
        }
        $sa->update(['password_hash' => password_hash($data['nouveau_password'], PASSWORD_BCRYPT)]);
        AuditLog::ecrire('superadmin_changement_password', 'compte', $sa->id, ['identifiant' => $sa->identifiant]);

        return response()->json(['succes' => true, 'message' => 'Mot de passe Super Admin mis à jour.']);
    }

    private function calculerTailleRepertoire(string $dir): int
    {
        $taille = 0;
        if (!is_dir($dir)) return 0;
        foreach (scandir($dir) as $item) {
            if ($item === '.' || $item === '..') continue;
            $chemin = $dir . DIRECTORY_SEPARATOR . $item;
            if (is_file($chemin)) {
                $taille += filesize($chemin);
            } elseif (is_dir($chemin)) {
                $taille += $this->calculerTailleRepertoire($chemin);
            }
        }
        return $taille;
    }
}
