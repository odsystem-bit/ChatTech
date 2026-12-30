<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AlerteStock;
use App\Models\Article;
use App\Models\AuditLog;
use App\Models\Compte;
use App\Models\Conversation;
use App\Models\ConversationMembre;
use App\Models\DemandeDotation;
use App\Models\DemandeDotationLigne;
use App\Models\Entreprise;
use App\Models\EpiDelegation;
use App\Models\EpiJournalier;
use App\Models\Equipe;
use App\Models\Erreur;
use App\Models\Intervention;
use App\Models\Message;
use App\Models\ModeleFiche;
use App\Models\MouvementStock;
use App\Models\Paiement;
use App\Models\Photo;
use App\Models\PointGps;
use App\Models\ReferentielFat;
use App\Models\Stock;
use App\Models\Ville;
use App\Services\OpenAiService;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

class AiAdminController extends Controller
{
    /** @var array<int, array<string, mixed>> */
    private array $stagedCopilotActions = [];

    public function __construct(protected OpenAiService $openAi)
    {
    }

    private function cleanChatText(?string $raw): string
    {
        if (!$raw) return '';
        $s = preg_replace('/[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}\x{FE00}-\x{FE0F}\x{200D}]/u', '', $raw);
        $s = str_replace(['—', '–'], ' ', (string) $s);
        $s = str_replace(["\r\n", "\r"], "\n", (string) $s);
        // Conserve les retours à la ligne (listes) : ne réduit que les espaces multiples
        $s = preg_replace('/[ \t]{2,}/u', ' ', (string) $s);
        $s = preg_replace('/[ \t]+\n/u', "\n", (string) $s);
        $s = preg_replace('/\n{3,}/u', "\n\n", (string) $s);
        return trim((string) $s);
    }

    /**
     * Construit un contexte chiffré exact filtré par TenantScope (0 hallucination) :
     * inclut à la fois l'activité temps réel du jour ET le bilan cumulé global / 7j / 30j + stocks par équipe + ports FAT exacts.
     */
    private function buildOperationalSnapshot(): array
    {
        $today = Carbon::today()->toDateString();
        $since7d = Carbon::now()->subDays(7);
        $since30d = Carbon::now()->subDays(30);

        $villes = Ville::query()->pluck('nom', 'id')->toArray();
        $equipes = Equipe::query()->get(['id', 'nom', 'ville_id']);
        $equipeMap = $equipes->keyBy('id');

        // 1. Bilan cumulé global (aligné à 100% avec les cartes KPI de Supervision)
        $toutesIntv = Intervention::query()->get([
            'id', 'client_nom', 'adresse', 'ville_id', 'equipe_id', 'statut',
            'statut_distribution', 'type_intervention', 'motif_non_traite', 'motif_sav',
            'fat_ref', 'port', 'lineaire_m', 'nb_poteaux_traverses', 'nb_poteaux_implantes', 'nb_poteaux_armes',
            'puissance_fat_dbm', 'puissance_pto_dbm', 'ont_sn', 'date_dossier',
            'accepte_a', 'en_route_a', 'sur_place_a', 'cloture_a', 'created_at',
        ]);

        $statutsClos = ['termine', 'cloture', 'valide'];
        $statutsEchec = ['non_traite', 'echec', 'annule'];

        $totalCumule = $toutesIntv->count();
        $terminesCumule = $toutesIntv->filter(fn ($i) => in_array($i->statut, $statutsClos, true))->count();
        $enCoursGlobal = $toutesIntv->where('statut', 'en_cours')->count();
        $enAttenteGlobal = $toutesIntv->where('statut', 'en_attente')->count();
        $aDispatcherCount = $toutesIntv->where('statut_distribution', 'a_dispatcher')->count();
        $nonAssignesGlobal = $toutesIntv->filter(fn ($i) => empty($i->equipe_id) && in_array($i->statut, ['en_attente', 'en_cours'], true))->count();
        $nonTraiteCumule = $toutesIntv->filter(fn ($i) => in_array($i->statut, $statutsEchec, true))->count();
        $cableTotalM = round((float) $toutesIntv->sum('lineaire_m'), 1);
        $poteauxTraversesTotal = (int) $toutesIntv->sum('nb_poteaux_traverses');
        $poteauxImplantesTotal = (int) $toutesIntv->sum('nb_poteaux_implantes');
        $poteauxArmesTotal = (int) $toutesIntv->sum('nb_poteaux_armes');

        // Qualité optique (puissance PTO & FAT en dBm, norme CelPros FTTH : -15 dBm à -25 dBm, hors norme si < -25 dBm) & SAV
        $mesuresPto = $toutesIntv
            ->map(fn ($i) => is_numeric($i->puissance_pto_dbm) ? (float) $i->puissance_pto_dbm : null)
            ->filter(fn ($v) => $v !== null && $v != 0.0)
            ->values();
        $mesuresFat = $toutesIntv
            ->map(fn ($i) => is_numeric($i->puissance_fat_dbm) ? (float) $i->puissance_fat_dbm : null)
            ->filter(fn ($v) => $v !== null && $v != 0.0)
            ->values();

        $qualiteOptiqueSav = [
            'norme_optique_ftth_dbm' => 'Conforme entre -15 dBm et -25 dBm (atténuation critique si < -25 dBm)',
            'nb_dossiers_avec_mesure_pto' => $mesuresPto->count(),
            'puissance_pto_moyenne_dbm' => $mesuresPto->isNotEmpty() ? round((float) $mesuresPto->avg(), 2) : null,
            'puissance_pto_min_dbm' => $mesuresPto->isNotEmpty() ? round((float) $mesuresPto->min(), 2) : null,
            'puissance_pto_max_dbm' => $mesuresPto->isNotEmpty() ? round((float) $mesuresPto->max(), 2) : null,
            'nb_dossiers_pto_hors_norme_inf_moins25_dbm' => $mesuresPto->filter(fn ($v) => $v < -25.0)->count(),
            'nb_dossiers_avec_mesure_fat' => $mesuresFat->count(),
            'puissance_fat_moyenne_dbm' => $mesuresFat->isNotEmpty() ? round((float) $mesuresFat->avg(), 2) : null,
            'sav_total' => $toutesIntv->where('type_intervention', 'sav')->count(),
            'sav_ouverts' => $toutesIntv->filter(fn ($i) => $i->type_intervention === 'sav' && !in_array($i->statut, $statutsClos, true) && !in_array($i->statut, $statutsEchec, true))->count(),
        ];

        $bilanCumule = [
            'total_dossiers' => $totalCumule,
            'clotures_total' => $terminesCumule,
            'taux_reussite_global_pct' => $totalCumule > 0 ? round(($terminesCumule / $totalCumule) * 100, 1) : 0.0,
            'en_cours_actuels' => $enCoursGlobal,
            'en_attente_actuels' => $enAttenteGlobal,
            'a_dispatcher_actuels' => $aDispatcherCount,
            'non_assignes_actuels' => $nonAssignesGlobal,
            'non_traites_total' => $nonTraiteCumule,
            'lineaire_cable_total_m' => $cableTotalM,
            'poteaux_traverses_total' => $poteauxTraversesTotal,
            'poteaux_implantes_total' => $poteauxImplantesTotal,
            'poteaux_armes_total' => $poteauxArmesTotal,
            'clotures_7_derniers_jours' => $toutesIntv->filter(fn ($i) => in_array($i->statut, $statutsClos, true) && (($i->cloture_a && Carbon::parse($i->cloture_a)->gte($since7d)) || ($i->created_at && Carbon::parse($i->created_at)->gte($since7d))))->count(),
        ];

        // 2. Interventions du jour ou actuellement actives en file terrain
        $intvJour = $toutesIntv->filter(function ($iv) use ($today) {
            $dDossier = $iv->date_dossier ? substr((string) $iv->date_dossier, 0, 10) : null;
            $dCreated = $iv->created_at ? Carbon::parse($iv->created_at)->toDateString() : null;
            $dCloture = $iv->cloture_a ? Carbon::parse($iv->cloture_a)->toDateString() : null;
            return $dDossier === $today
                || $dCreated === $today
                || $dCloture === $today
                || in_array($iv->statut, ['en_cours', 'en_attente'], true);
        });

        $statsStatut = [
            'total_actifs_ou_jour' => $intvJour->count(),
            'termine' => $intvJour->filter(fn ($i) => in_array($i->statut, $statutsClos, true))->count(),
            'clotures_aujourd_hui' => $toutesIntv->filter(fn ($i) => in_array($i->statut, $statutsClos, true) && $i->cloture_a && Carbon::parse($i->cloture_a)->toDateString() === $today)->count(),
            'en_cours' => $enCoursGlobal,
            'en_attente' => $enAttenteGlobal,
            'non_assignes' => $nonAssignesGlobal,
            'non_traite' => $intvJour->filter(fn ($i) => in_array($i->statut, $statutsEchec, true))->count(),
        ];

        // 3. Stocks détaillés (Central + Équipes avec focus ONT / PTO / Câble)
        $articles = Article::query()->get(['id', 'code', 'libelle', 'unite'])->keyBy('id');
        $stocksEquipeRaw = Stock::query()
            ->where('proprietaire_type', 'equipe')
            ->get(['proprietaire_id', 'article_id', 'quantite']);

        $stockCleParEquipe = [];
        foreach ($stocksEquipeRaw as $se) {
            $art = $articles->get($se->article_id);
            if (!$art) continue;
            $eid = (int) $se->proprietaire_id;
            if (!isset($stockCleParEquipe[$eid])) {
                $stockCleParEquipe[$eid] = ['ont' => 0.0, 'pto' => 0.0, 'cable_m' => 0.0, 'jarretieres' => 0.0];
            }
            $c = strtolower($art->code . ' ' . $art->libelle);
            $q = (float) $se->quantite;
            if (str_contains($c, 'ont') || str_contains($c, 'modem')) {
                $stockCleParEquipe[$eid]['ont'] += $q;
            } elseif (str_contains($c, 'pto') || str_contains($c, 'prise')) {
                $stockCleParEquipe[$eid]['pto'] += $q;
            } elseif (str_contains($c, 'cable') || str_contains($c, 'drop') || str_contains($c, 'cpc') || str_contains($c, '1fo')) {
                $stockCleParEquipe[$eid]['cable_m'] += $q;
            } elseif (str_contains($c, 'jarret') || str_contains($c, 'patch')) {
                $stockCleParEquipe[$eid]['jarretieres'] += $q;
            }
        }

        $parEquipe = [];
        foreach ($equipes as $eq) {
            $lotJour = $intvJour->where('equipe_id', $eq->id);
            $lotCumul = $toutesIntv->where('equipe_id', $eq->id);
            $closCumul = $lotCumul->filter(fn ($i) => in_array($i->statut, $statutsClos, true));
            $stEq = $stockCleParEquipe[$eq->id] ?? ['ont' => 0, 'pto' => 0, 'cable_m' => 0, 'jarretieres' => 0];

            $parEquipe[] = [
                'equipe_id' => $eq->id,
                'equipe' => $eq->nom,
                'ville' => $villes[$eq->ville_id] ?? 'Non définie',
                'total' => $lotJour->count(),
                'termines' => $lotJour->filter(fn ($i) => in_array($i->statut, $statutsClos, true))->count(),
                'en_cours' => $lotJour->where('statut', 'en_cours')->count(),
                'en_attente' => $lotJour->where('statut', 'en_attente')->count(),
                'echecs' => $lotJour->filter(fn ($i) => in_array($i->statut, $statutsEchec, true))->count(),
                'cable_m' => round((float) $lotJour->sum('lineaire_m'), 1),
                'cumul_clotures' => $closCumul->count(),
                'cumul_cable_m' => round((float) $closCumul->sum('lineaire_m'), 1),
                'stock_equipe' => $stEq,
            ];
        }

        $parVille = [];
        foreach ($villes as $vid => $vnom) {
            $lotCumul = $toutesIntv->where('ville_id', $vid);
            $lotJour = $intvJour->where('ville_id', $vid);
            if ($lotCumul->isEmpty() && $lotJour->isEmpty()) continue;
            $parVille[] = [
                'ville' => $vnom,
                'total' => $lotJour->count(),
                'termines' => $lotJour->filter(fn ($i) => in_array($i->statut, $statutsClos, true))->count(),
                'en_attente_ou_cours' => $lotJour->whereIn('statut', ['en_attente', 'en_cours'])->count(),
                'echecs' => $lotJour->filter(fn ($i) => in_array($i->statut, $statutsEchec, true))->count(),
                'cumul_total' => $lotCumul->count(),
                'cumul_clotures' => $lotCumul->filter(fn ($i) => in_array($i->statut, $statutsClos, true))->count(),
            ];
        }

        // 4. EPI du jour
        $episJour = EpiJournalier::query()->whereDate('date', $today)->get(['id', 'equipe_id', 'statut', 'motif', 'envoye_le']);
        $epiStats = [
            'soumis' => $episJour->count(),
            'valides' => $episJour->where('statut', 'valide')->count(),
            'en_attente' => $episJour->where('statut', 'en_attente')->count(),
            'rejetes' => $episJour->where('statut', 'rejete')->count(),
            'equipes_sans_epi' => max(0, $equipes->count() - $episJour->pluck('equipe_id')->unique()->count()),
            'ids_en_attente' => $episJour->where('statut', 'en_attente')->pluck('id')->values()->toArray(),
        ];

        // 5. Stock central
        $stocksCentraux = Stock::query()
            ->where('proprietaire_type', 'central')
            ->get(['article_id', 'quantite']);
        $stockCentralList = [];
        foreach ($stocksCentraux as $st) {
            $art = $articles->get($st->article_id);
            if (!$art) continue;
            $stockCentralList[] = [
                'code' => $art->code,
                'article' => $art->libelle,
                'quantite' => (float) $st->quantite,
                'unite' => $art->unite,
            ];
        }

        $demandesEnCours = DemandeDotation::query()
            ->whereIn('statut', ['soumise', 'bordereau_emis', 'contestee'])
            ->count();

        // 6. État exact des ports FAT (issus des fiches d'intervention via FatController)
        $etatFats = ['total_boitiers' => 0, 'ports_utilises' => 0, 'ports_restants' => 0, 'satures' => [], 'presque_satures' => []];
        try {
            $fatsEnrichis = app(FatController::class)->chargerFatsEnrichisDepuisFiches();
            $etatFats['total_boitiers'] = $fatsEnrichis->count();
            $etatFats['ports_utilises'] = (int) $fatsEnrichis->sum('ports_occupes');
            $etatFats['ports_restants'] = (int) $fatsEnrichis->sum('ports_restants');
            $etatFats['satures'] = $fatsEnrichis->filter(fn ($f) => (int) ($f['ports_restants'] ?? 0) <= 0)
                ->map(fn ($f) => $f['reference'] . ' (' . ($f['ports_occupes'] ?? 0) . '/' . ($f['capacite_ports'] ?? 8) . ')')
                ->values()->slice(0, 8)->toArray();
            $etatFats['presque_satures'] = $fatsEnrichis->filter(fn ($f) => (int) ($f['ports_restants'] ?? 0) === 1)
                ->map(fn ($f) => $f['reference'] . ' (1 port libre)')
                ->values()->slice(0, 8)->toArray();
        } catch (\Throwable) {
        }

        // Top FAT en SAV / échec sur 30 jours
        $topFatsSav = Intervention::query()
            ->whereNotNull('fat_ref')
            ->where('fat_ref', '!=', '')
            ->where('created_at', '>=', $since30d)
            ->where(function ($q) {
                $q->where('type_intervention', 'sav')
                    ->orWhereIn('statut', ['non_traite', 'echec']);
            })
            ->selectRaw('fat_ref, COUNT(*) as incidents')
            ->groupBy('fat_ref')
            ->orderByDesc('incidents')
            ->limit(6)
            ->get()
            ->toArray();

        // 7. Blocages terrain (sur_place > 90 min sans clôture)
        $blocages = [];
        foreach ($intvJour as $iv) {
            if (in_array($iv->statut, ['termine', 'cloture', 'valide', 'non_traite', 'annule'], true)) {
                continue;
            }
            if ($iv->sur_place_a && Carbon::parse($iv->sur_place_a)->diffInMinutes(now()) > 90) {
                $blocages[] = [
                    'id' => $iv->id,
                    'client' => $iv->client_nom,
                    'equipe' => $equipeMap->get($iv->equipe_id)?->nom ?? 'Non assignée',
                    'type' => 'sur_place_prolonge',
                    'minutes' => Carbon::parse($iv->sur_place_a)->diffInMinutes(now()),
                ];
            }
        }

        // 8. Effectifs & Comptes réels de l'entreprise (Techniciens, Chefs d'équipe, Encadrement)
        $comptesEnt = Compte::query()
            ->with(['equipe:id,nom', 'ville:id,nom'])
            ->where('role', '!=', 'super_admin')
            ->get(['id', 'nom', 'identifiant', 'role', 'actif', 'equipe_id', 'ville_id']);

        $comptesActifs = $comptesEnt->where('actif', true)->values();
        $comptesInactifs = $comptesEnt->where('actif', false)->values();

        $listeTechniciens = $comptesActifs->where('role', 'technicien')->map(fn ($c) => [
            'nom' => $c->nom,
            'identifiant' => $c->identifiant,
            'equipe' => $c->equipe?->nom ?? 'Non assignée',
            'ville' => $c->ville?->nom ?? 'Non définie',
        ])->values()->toArray();

        $listeChefs = $comptesActifs->filter(fn ($c) => in_array($c->role, ['chef', 'chef_equipe'], true))->map(fn ($c) => [
            'nom' => $c->nom,
            'identifiant' => $c->identifiant,
            'equipe' => $c->equipe?->nom ?? 'Non assignée',
            'ville' => $c->ville?->nom ?? 'Non définie',
        ])->values()->toArray();

        $ressourcesHumaines = [
            'note_importante' => 'Les chiffres ci-dessous représentent UNIQUEMENT les comptes actifs de l\'entreprise.',
            'nb_techniciens_actifs' => count($listeTechniciens),
            'nb_chefs_equipe_actifs' => count($listeChefs),
            'effectif_terrain_total_actifs' => count($listeTechniciens) + count($listeChefs),
            'nb_coordonnateurs_actifs' => $comptesActifs->where('role', 'coordonnateur')->count(),
            'nb_superviseurs_actifs' => $comptesActifs->where('role', 'superviseur')->count(),
            'nb_conformite_actifs' => $comptesActifs->where('role', 'conformite')->count(),
            'nb_gestionnaires_actifs' => $comptesActifs->where('role', 'gestionnaire')->count(),
            'nb_admins_actifs' => $comptesActifs->where('role', 'admin')->count(),
            'total_comptes_actifs' => $comptesActifs->count(),
            'total_comptes_desactives_archives' => $comptesInactifs->count(),
            'nb_equipes' => $equipes->count(),
            'techniciens_actifs' => $listeTechniciens,
            'chefs_equipe_actifs' => $listeChefs,
        ];

        $villesConfigurees = [];
        foreach ($villes as $vid => $vnom) {
            $villesConfigurees[] = ['id' => (int) $vid, 'nom' => $vnom];
        }

        return [
            'entreprise' => Tenant::compte()?->entreprise?->nom ?? 'Organisation ChapTech',
            'date' => $today,
            'heure_serveur' => now()->format('H:i'),
            'villes_configurees' => $villesConfigurees,
            'ressources_humaines' => $ressourcesHumaines,
            'bilan_global_cumule' => $bilanCumule,
            'qualite_optique_et_sav' => $qualiteOptiqueSav,
            'interventions' => $statsStatut,
            'par_ville' => $parVille,
            'par_equipe' => $parEquipe,
            'epi_jour' => $epiStats,
            'stock_central' => array_slice($stockCentralList, 0, 25),
            'demandes_dotation_actives' => $demandesEnCours,
            'referentiel_fats' => $etatFats,
            'top_fats_incidents_30j' => $topFatsSav,
            'blocages_terrain' => array_slice($blocages, 0, 10),
            'mouvements_stock_7j' => MouvementStock::query()->where('created_at', '>=', $since7d)->count(),
            'plaintes_sav_abonnes' => $this->buildPlaintesSavSummary(false),
            'reseau_ftth_gfo' => $this->buildFtthSummary(),
        ];
    }

    /**
     * Synthétise les plaintes abonnés (/abonne -> moona_tickets_sav) et les motifs les plus récurrents :
     * - Pour MOONA / FAI : plaintes de ses abonnés + top motifs/quartiers/PBO récurrents.
     * - Pour GFO Guinée : signalements abonnés liés aux PBO/secteurs de son réseau (sans exposer de données commerciales privées).
     */
    private function buildPlaintesSavSummary(bool $modeGfoInfrastructure): array
    {
        try {
            if (!\Illuminate\Support\Facades\Schema::hasTable('moona_tickets_sav')) {
                return [];
            }
            $entId = Tenant::entrepriseId();
            $q = \Illuminate\Support\Facades\DB::table('moona_tickets_sav');
            if (!$modeGfoInfrastructure && $entId) {
                $q->where('entreprise_id', $entId);
            }

            $rows = (clone $q)->orderByDesc('created_at')->limit(200)->get();
            if ($rows->isEmpty()) {
                return [
                    'total_plaintes' => 0,
                    'plaintes_ouvertes' => 0,
                    'plaintes_recurrentes_par_symptome' => [],
                    'zones_ou_pbo_les_plus_touches' => [],
                    'dernieres_plaintes' => [],
                ];
            }

            $labelsSymptome = [
                'voyant_los_rouge' => 'Voyant LOS rouge (coupure optique)',
                'connexion_coupee' => 'Plus aucune connexion Internet',
                'cable_arrache' => 'Câble fibre coupé ou arraché',
                'debit_lent' => 'Débit lent / coupures répétées',
                'autre' => 'Autre problème ligne',
            ];

            $parSymptome = [];
            $parZonePbo = [];
            $ouvertes = 0;

            foreach ($rows as $r) {
                if (($r->statut ?? '') !== 'resolu') {
                    $ouvertes++;
                }
                $sym = $labelsSymptome[$r->symptome ?? ''] ?? ($r->symptome ?: 'Non précisé');
                $parSymptome[$sym] = ($parSymptome[$sym] ?? 0) + 1;

                $cleZone = trim(($r->ville_zone ?: 'Secteur') . ($r->pbo_code ? " · PBO {$r->pbo_code}" : ($r->quartier ? " · {$r->quartier}" : '')));
                $parZonePbo[$cleZone] = ($parZonePbo[$cleZone] ?? 0) + 1;
            }

            arsort($parSymptome);
            arsort($parZonePbo);

            $topSymptomes = [];
            foreach ($parSymptome as $motif => $nb) {
                $topSymptomes[] = ['motif' => $motif, 'occurrences' => $nb];
            }

            $topZones = [];
            foreach (array_slice($parZonePbo, 0, 10, true) as $zone => $nb) {
                $topZones[] = ['secteur_ou_pbo' => $zone, 'nb_plaintes' => $nb];
            }

            $dernieres = $rows->take(12)->map(fn ($r) => [
                'reference' => $r->reference,
                'secteur' => trim(($r->ville_zone ?: '') . ($r->quartier ? " / {$r->quartier}" : '')),
                'pbo_code' => $r->pbo_code,
                'motif' => $labelsSymptome[$r->symptome ?? ''] ?? $r->symptome,
                'details_abonne' => $r->description,
                'statut' => $r->statut,
                'escalade_reseau_ref' => $r->ticket_gfo_ref,
                'date' => $r->created_at ? substr((string) $r->created_at, 0, 16) : null,
            ])->values()->all();

            return [
                'total_plaintes' => $rows->count(),
                'plaintes_ouvertes' => $ouvertes,
                'plaintes_recurrentes_par_symptome' => $topSymptomes,
                'zones_ou_pbo_les_plus_touches' => $topZones,
                'dernieres_plaintes' => $dernieres,
            ];
        } catch (\Throwable) {
            return [];
        }
    }

    private function resolveModulesActifs(): array
    {
        $ent = Tenant::entrepriseId() ? Entreprise::find(Tenant::entrepriseId()) : null;
        return array_merge([
            'raccordement' => true,
            'rh' => false,
            'comptabilite' => false,
            'reseau_ftth' => false,
        ], is_array($ent?->modules_actifs) ? $ent->modules_actifs : []);
    }

    private function buildFtthSummary(): array
    {
        try {
            if (!\Illuminate\Support\Facades\Schema::hasTable('ftth_cables')) {
                return [];
            }
            $params = \App\Models\FtthParametre::first();
            $seuilJoints = $params?->seuil_alerte_joints ?? 3;
            $seuilPannes = $params?->seuil_alerte_pannes ?? 5;

            $pboSatures = \App\Models\FtthEquipement::whereIn('type', ['pbo', 'pbi'])
                ->whereRaw('ports_utilises >= GREATEST(COALESCE(NULLIF(ports_total, 0), NULLIF(capacite, 0), 8), 1)')
                ->limit(25)
                ->get(['code', 'ville_zone', 'sro_code', 'ports_utilises', 'ports_total', 'capacite'])
                ->map(fn ($p) => [
                    'code' => $p->code,
                    'ville' => $p->ville_zone,
                    'sro' => $p->sro_code,
                    'ports' => ($p->ports_utilises ?? 0) . '/' . ($p->ports_total ?: $p->capacite ?: 8),
                ])->values()->all();

            $ticketsOuverts = \App\Models\FtthTicketMaintenance::with('prestataire:id,nom')
                ->whereNotIn('statut', ['cloture', 'rejete'])
                ->orderByDesc('created_at')
                ->limit(20)
                ->get(['reference', 'element_code', 'element_type', 'ville_zone', 'cause', 'priorite', 'statut', 'distance_otdr_m', 'poteau_proche_code', 'tube_assigne', 'fibre_assignee', 'est_sous_garantie', 'prestataire_compte_id'])
                ->map(fn ($t) => [
                    'reference' => $t->reference,
                    'element' => $t->element_code,
                    'ville' => $t->ville_zone,
                    'cause' => $t->cause,
                    'priorite' => $t->priorite,
                    'statut' => $t->statut,
                    'distance_otdr_m' => $t->distance_otdr_m,
                    'poteau' => $t->poteau_proche_code,
                    'brin' => $t->fibre_assignee ? "T{$t->tube_assigne}/F{$t->fibre_assignee}" : null,
                    'prestataire' => $t->prestataire?->nom ?? 'Non assigné',
                    'sous_garantie' => (bool) $t->est_sous_garantie,
                ])->values()->all();

            $stockTampon = \App\Models\FtthStockTampon::with('prestataire:id,nom')
                ->where('periode_mois', now()->format('Y-m'))
                ->limit(30)
                ->get()
                ->map(fn ($s) => [
                    'prestataire' => $s->prestataire?->nom ?? ('#' . $s->prestataire_compte_id),
                    'article' => $s->article_nom,
                    'code' => $s->article_code,
                    'dote' => $s->quantite_dotee,
                    'consomme' => $s->quantite_consommee,
                    'restant' => $s->quantite_restante,
                    'unite' => $s->unite,
                    'alerte_bas' => $s->quantite_restante <= $s->seuil_alerte,
                ])->values()->all();

            $eqParVille = \App\Models\FtthEquipement::whereNotNull('ville_zone')
                ->selectRaw("ville_zone, SUM(CASE WHEN type = 'spc' THEN 1 ELSE 0 END) as nb_spc, SUM(CASE WHEN type IN ('pbo','pbi') THEN 1 ELSE 0 END) as nb_pbo, SUM(CASE WHEN type = 'poteau' THEN 1 ELSE 0 END) as nb_poteaux")
                ->groupBy('ville_zone')
                ->get()
                ->keyBy('ville_zone');

            $villesZones = \App\Models\FtthCable::whereNotNull('ville_zone')
                ->selectRaw('ville_zone, COUNT(*) as nb_cables, ROUND(SUM(COALESCE(longueur_m, 0))/1000, 2) as km')
                ->groupBy('ville_zone')
                ->get()
                ->map(function ($r) use ($eqParVille) {
                    $eq = $eqParVille->get($r->ville_zone);
                    return [
                        'ville' => $r->ville_zone,
                        'nb_cables' => (int) $r->nb_cables,
                        'km' => (float) $r->km,
                        'nb_spc' => (int) ($eq?->nb_spc ?? 0),
                        'nb_pbo' => (int) ($eq?->nb_pbo ?? 0),
                        'nb_poteaux' => (int) ($eq?->nb_poteaux ?? 0),
                    ];
                })
                ->values()->all();

            return [
                'villes_reseau' => $villesZones,
                'nb_cables' => \App\Models\FtthCable::count(),
                'lineaire_total_km' => round(((float) \App\Models\FtthCable::sum('longueur_m')) / 1000, 2),
                'nb_spc' => \App\Models\FtthEquipement::where('type', 'spc')->count(),
                'nb_pbo' => \App\Models\FtthEquipement::whereIn('type', ['pbo', 'pbi'])->count(),
                'nb_poteaux' => \App\Models\FtthEquipement::where('type', 'poteau')->count(),
                'nb_joints_poses' => \App\Models\FtthJoint::count(),
                'nb_pbo_satures' => count($pboSatures),
                'pbo_satures_liste' => $pboSatures,
                'tickets_maintenance_ouverts' => count($ticketsOuverts),
                'tickets_ouverts_liste' => $ticketsOuverts,
                'tickets_clotures_total' => \App\Models\FtthTicketMaintenance::where('statut', 'cloture')->count(),
                'cables_alerte_multi_joints' => \App\Models\FtthCable::where('nb_joints', '>=', $seuilJoints)->pluck('code_cable')->take(10)->values()->all(),
                'cables_alerte_pannes_recurrentes' => \App\Models\FtthCable::where('nb_pannes', '>=', $seuilPannes)->pluck('code_cable')->take(10)->values()->all(),
                'stock_tampon_mois' => $stockTampon,
                'prestataires_actifs' => Compte::where('role', 'prestataire')->where('actif', true)->pluck('nom')->values()->all(),
            ];
        } catch (\Throwable) {
            return [];
        }
    }

    private function buildFtthOnlySnapshot(): array
    {
        $ent = Tenant::entrepriseId() ? Entreprise::find(Tenant::entrepriseId()) : null;
        return [
            'entreprise' => $ent?->nom ?? 'GFO',
            'mode_dashboard' => 'MAINTENANCE_RESEAU_FTTH_UNIQUEMENT',
            'modules_actifs' => $this->resolveModulesActifs(),
            'date' => now()->toDateString(),
            'heure_serveur' => now()->format('H:i'),
            'reseau_ftth_gfo' => $this->buildFtthSummary(),
            'plaintes_abonnes_reseau' => $this->buildPlaintesSavSummary(true),
        ];
    }

    /**
     * Définitions des outils temps réel disponibles pour OpenAI Function Calling.
     */
    private function getCopilotTools(): array
    {
        return [
            [
                'type' => 'function',
                'function' => [
                    'name' => 'consulter_personnel_et_equipes',
                    'description' => 'Retourne la liste exacte et le décompte réel des comptes utilisateurs de l\'entreprise (techniciens, chefs d\'équipe, coordonnateurs, superviseurs, conformité, gestionnaires, admins) ainsi que la composition de chaque équipe terrain.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'role' => [
                                'type' => 'string',
                                'description' => 'Filtre optionnel : technicien, chef, coordonnateur, superviseur, conformite, gestionnaire, admin, ou vide pour tous.',
                            ],
                            'inclure_inactifs' => [
                                'type' => 'boolean',
                                'description' => 'Mettre true uniquement si l\'utilisateur demande aussi les anciens comptes désactivés/archivés.',
                            ],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'rechercher_interventions',
                    'description' => 'Recherche des dossiers clients / interventions réels et calcule leurs statistiques exactes (compte, métrage câble, poteaux) par statut, type (raccordement/sav), ville, équipe, date ou référence FAT.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'statut' => ['type' => 'string', 'description' => 'Ex: en_attente, en_cours, termine, non_traite, non_assigne'],
                            'type_intervention' => ['type' => 'string', 'description' => 'Ex: raccordement, sav'],
                            'recherche' => ['type' => 'string', 'description' => 'Nom client, téléphone, ID, adresse ou référence FAT'],
                            'equipe' => ['type' => 'string', 'description' => 'Nom partiel de l\'équipe'],
                            'ville' => ['type' => 'string', 'description' => 'Nom partiel de la ville'],
                            'date_debut' => ['type' => 'string', 'description' => 'Date min YYYY-MM-DD (optionnel)'],
                            'date_fin' => ['type' => 'string', 'description' => 'Date max YYYY-MM-DD (optionnel)'],
                            'limite' => ['type' => 'integer', 'description' => 'Nombre max de dossiers détaillés (défaut 15, max 30)'],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'consulter_boitiers_fat',
                    'description' => 'Retourne l\'état exact des ports utilisés par nos fiches, autres ports occupés et ports restants libres sur les boîtiers FAT/PBO.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'recherche' => ['type' => 'string', 'description' => 'Référence FAT (ex: FAT04, FAT114) ou quartier'],
                            'ville' => ['type' => 'string', 'description' => 'Filtre optionnel par ville'],
                            'satures_uniquement' => ['type' => 'boolean', 'description' => 'True pour voir uniquement les FAT à 0 port libre'],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'consulter_stocks_et_dotations',
                    'description' => 'Consulte le stock central exact, le stock détaillé de chaque équipe, les alertes de rupture, les demandes de dotation (avec lignes articles/quantités) et les derniers mouvements de stock.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'equipe' => ['type' => 'string', 'description' => 'Nom partiel de l\'équipe (ou "central" pour le dépôt central)'],
                            'article' => ['type' => 'string', 'description' => 'Code ou libellé d\'article (ex: ONT, PTO, câble, cheville)'],
                            'inclure_mouvements' => ['type' => 'boolean', 'description' => 'Inclure l\'historique des derniers mouvements de stock (défaut true)'],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'consulter_epi_et_poteaux',
                    'description' => 'Consulte les contrôles EPI du jour (validés, en attente, rejetés, équipes manquantes, délégations) et le détail des poteaux terrain (traversés, implantés, armés, GPS).',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'date' => ['type' => 'string', 'description' => 'Date YYYY-MM-DD (défaut aujourd\'hui)'],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'consulter_fiches_et_messagerie',
                    'description' => 'Consulte les modèles de fiches numériques entreprise actifs, les dernières réponses saisies sur les chantiers et les conversations/messages récents de ChatTech.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'limite_messages' => ['type' => 'integer', 'description' => 'Nombre de derniers messages à lire (défaut 15)'],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'consulter_villes_abonnement_et_photos',
                    'description' => 'Consulte les villes configurées, l\'état d\'abonnement et les paiements de l\'entreprise, ainsi que le bilan des photos terrain associées aux dossiers.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'intervention_id' => ['type' => 'string', 'description' => 'ID optionnel d\'une intervention pour voir ses emplacements photos exacts'],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'consulter_journal_audit_et_systeme',
                    'description' => 'Consulte le journal d\'audit des actions console (modifications de comptes, codes, suppressions, dispatches, ajustements stock) et l\'état technique/erreurs.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'action' => ['type' => 'string', 'description' => 'Filtre optionnel par type d\'action (ex: modification_compte, creation_compte)'],
                            'limite' => ['type' => 'integer', 'description' => 'Nombre max d\'entrées (défaut 15)'],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'preparer_creation_fiche_dossier',
                    'description' => 'Prépare en toute sécurité (sans écriture immédiate, avec carte de confirmation humaine) la création d\'une fiche / dossier client FTTH (raccordement ou SAV), et optionnellement son dispatching immédiat à une équipe de la même ville.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'client_nom' => ['type' => 'string', 'description' => 'Nom complet du client (obligatoire)'],
                            'ville' => ['type' => 'string', 'description' => 'Nom de la ville du chantier (obligatoire si l\'entreprise a plusieurs villes)'],
                            'adresse' => ['type' => 'string', 'description' => 'Quartier, rue ou repère du client (fortement recommandé)'],
                            'client_tel' => ['type' => 'string', 'description' => 'Numéro de téléphone du client'],
                            'fat_ref' => ['type' => 'string', 'description' => 'Référence du boîtier FAT/PBO si connue (ex: FAT04)'],
                            'type_intervention' => ['type' => 'string', 'description' => 'raccordement (défaut) ou sav'],
                            'motif_sav' => ['type' => 'string', 'description' => 'Motif de panne si type_intervention = sav'],
                            'offre_souscrite' => ['type' => 'string', 'description' => 'Offre client éventuelle (ex: Fibre 50M, 100M)'],
                            'msan' => ['type' => 'string', 'description' => 'Référence MSAN/OLT éventuelle'],
                            'notes' => ['type' => 'string', 'description' => 'Instructions complémentaires pour l\'équipe terrain'],
                            'equipe' => ['type' => 'string', 'description' => 'Nom de l\'équipe si l\'utilisateur demande aussi de dispatcher ce nouveau dossier immédiatement (ou "auto" pour choisir la meilleure équipe de la ville)'],
                        ],
                        'required' => ['client_nom'],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'preparer_dispatch_dossiers',
                    'description' => 'Prépare en toute sécurité (sans écriture immédiate, avec carte de confirmation humaine) le dispatching ou la réaffectation d\'un ou plusieurs dossiers existants vers une équipe précise de la même ville ou vers la meilleure équipe optimale.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'dossier_recherche' => ['type' => 'string', 'description' => 'Nom du client, ID du dossier, téléphone ou référence FAT du dossier à dispatcher (laisser vide si mode_lot = tous_a_dispatcher)'],
                            'mode_lot' => ['type' => 'string', 'description' => 'Mettre "tous_a_dispatcher" uniquement si l\'utilisateur demande de dispatcher tous les dossiers en attente'],
                            'ville' => ['type' => 'string', 'description' => 'Filtre ville optionnel (ex: Cotonou)'],
                            'equipe' => ['type' => 'string', 'description' => 'Nom de l\'équipe cible, ou "auto" si l\'utilisateur demande à Chap IA de proposer la meilleure équipe optimale de la même ville'],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'preparer_retrait_dossier',
                    'description' => 'Prépare en toute sécurité (sans suppression, avec carte de confirmation humaine) le retrait de l\'affectation d\'un dossier client de son équipe actuelle pour le remettre dans la file À dispatcher (et le retirer de la tournée mobile de l\'équipe).',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'dossier_recherche' => ['type' => 'string', 'description' => 'Nom du client, ID du dossier, téléphone ou référence FAT du dossier à retirer de son équipe'],
                            'ville' => ['type' => 'string', 'description' => 'Filtre ville optionnel'],
                        ],
                        'required' => ['dossier_recherche'],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'tracer_reseau_gfo',
                    'description' => 'Interroge en temps réel le réseau optique FTTH / GFO : trace la chaîne optique complète d\'un PBO/SPC jusqu\'à l\'OLT (SRO, Splitter, câble, tube, fibre), liste les câbles multi-joints ou à pannes récurrentes, ou le bilan des garanties par prestataire.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'code_element' => ['type' => 'string', 'description' => 'Code exact ou partiel d\'un PBO, SPC ou Câble (ex: CKYMTT01-044, CKYMTT01-SPC144-13)'],
                            'ville_zone' => ['type' => 'string', 'description' => 'Nom de la ville/zone optionnel (ex: Matoto, Sonfonia)'],
                            'mode' => ['type' => 'string', 'description' => 'trace_optique (défaut), alertes_cables, ou garanties_prestataires'],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'simuler_coupure_gfo',
                    'description' => 'Simule en temps réel la coupure d\'un câble optique GFO (via moteur graphe Python) : renvoie le nombre de SPC, PBO et abonnés impactés, les OLT sources et les brins de secours libres.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'code_cable' => ['type' => 'string', 'description' => 'Code exact du câble (ex: CKYMTT01-144FO-02)'],
                        ],
                        'required' => ['code_cable'],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'preparer_ticket_gfo',
                    'description' => 'Prépare en toute sécurité (avec carte de confirmation humaine avant création) un ticket de maintenance réseau GFO sur un câble, SPC, PBO ou poteau, avec brin de soudure (tube/fibre) et assignation prestataire.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'element_type' => ['type' => 'string', 'description' => 'cable, spc, pbo, poteau ou autre'],
                            'element_code' => ['type' => 'string', 'description' => 'Code de l\'élément (ex: CKYMTT01-SPC144-13)'],
                            'cause' => ['type' => 'string', 'description' => 'cable_coupe, cable_brule, cable_vandalise, pbo_sature, poteau_endommage, defaut_soudure, densification, autre'],
                            'priorite' => ['type' => 'string', 'description' => 'critique, haute ou normale'],
                            'tube_assigne' => ['type' => 'integer', 'description' => 'Numéro du tube de soudure (1..24)'],
                            'fibre_assignee' => ['type' => 'integer', 'description' => 'Numéro du brin / fibre à souder (1..288)'],
                            'prestataire_nom' => ['type' => 'string', 'description' => 'Nom du prestataire à assigner'],
                            'titre' => ['type' => 'string', 'description' => 'Titre court du ticket'],
                        ],
                        'required' => ['element_code'],
                    ],
                ],
            ],
        ];
    }

    /**
     * Exécute un outil lecture seule Chap IA strictement cloisonné par TenantScope.
     */
    private function executeCopilotTool(string $name, array $args): array
    {
        if ($name === 'simuler_coupure_gfo') {
            $codeCable = trim((string) ($args['code_cable'] ?? ''));
            if ($codeCable === '') {
                return ['erreur' => 'Précisez le code du câble (ex: CKYMTT01-144FO-02).'];
            }
            $entId = Tenant::entrepriseId() ?: 1;
            try {
                $r = Http::timeout(15)->get('http://chaptech-sig:8101/sig/simuler-coupure', [
                    'entreprise_id' => $entId,
                    'code_cable' => $codeCable,
                ]);
                if ($r->successful()) {
                    return $r->json() ?: ['erreur' => 'Réponse vide du moteur SIG.'];
                }
            } catch (\Throwable $e) {
                return ['erreur' => 'Moteur de simulation Python indisponible : ' . $e->getMessage()];
            }
            return ['erreur' => "Impossible de simuler la coupure sur {$codeCable}."];
        }

        if ($name === 'preparer_ticket_gfo') {
            $elCode = trim((string) ($args['element_code'] ?? ''));
            if ($elCode === '') {
                return ['erreur' => 'Précisez le code de l\'élément (câble, SPC, PBO ou poteau).'];
            }
            $elType = strtolower(trim((string) ($args['element_type'] ?? 'spc')));
            if (!in_array($elType, ['cable', 'spc', 'pbo', 'poteau', 'autre'], true)) {
                $elType = 'spc';
            }
            $cause = trim((string) ($args['cause'] ?? 'defaut_soudure'));
            if (!in_array($cause, ['cable_brule', 'cable_coupe', 'cable_vandalise', 'pbo_sature', 'poteau_endommage', 'defaut_soudure', 'densification', 'autre'], true)) {
                $cause = 'defaut_soudure';
            }
            $priorite = trim((string) ($args['priorite'] ?? 'haute'));
            if (!in_array($priorite, ['critique', 'haute', 'normale'], true)) {
                $priorite = 'haute';
            }
            $fibre = !empty($args['fibre_assignee']) ? (int) $args['fibre_assignee'] : null;
            $tube = !empty($args['tube_assigne']) ? (int) $args['tube_assigne'] : ($fibre ? (int) ceil($fibre / 12) : null);

            $prest = null;
            if (!empty($args['prestataire_nom'])) {
                $prest = Compte::where('role', 'prestataire')
                    ->where('actif', true)
                    ->where('nom', 'like', '%' . trim((string) $args['prestataire_nom']) . '%')
                    ->first(['id', 'nom']);
            }
            if (!$prest) {
                $prest = Compte::where('role', 'prestataire')->where('actif', true)->first(['id', 'nom']);
            }

            $titre = trim((string) ($args['titre'] ?? '')) ?: (
                $fibre ? "Soudure Tube {$tube} / Brin F{$fibre} sur {$elCode}" : "Intervention {$elType} {$elCode}"
            );

            $action = [
                'code' => 'creer_ticket_gfo_chat',
                'titre' => "Créer Ticket Maintenance GFO : {$elCode}",
                'resume' => "{$titre}" . ($prest ? " -> Assigné à {$prest->nom}" : '') . ($fibre ? " (Tube {$tube} / Brin F{$fibre})" : ''),
                'payload' => [
                    'element_type' => $elType,
                    'element_code' => $elCode,
                    'cause' => $cause,
                    'priorite' => $priorite,
                    'tube_assigne' => $tube,
                    'fibre_assignee' => $fibre,
                    'prestataire_compte_id' => $prest?->id,
                    'titre' => $titre,
                ],
            ];
            $this->pendingActions[] = $action;
            return [
                'statut_preparation' => 'pret_pour_confirmation_humaine',
                'action_proposee' => $action,
                'instruction_ia' => 'Présente clairement le résumé du ticket GFO proposé et invite l\'utilisateur à cliquer sur Confirmer pour le créer.',
            ];
        }

        if ($name === 'tracer_reseau_gfo') {
            $mode = strtolower(trim((string) ($args['mode'] ?? 'trace_optique')));
            $code = trim((string) ($args['code_element'] ?? ''));
            $ville = trim((string) ($args['ville_zone'] ?? ''));

            if ($mode === 'alertes_cables') {
                $params = \App\Models\FtthParametre::first();
                $seuilJ = $params?->seuil_alerte_joints ?? 3;
                $seuilP = $params?->seuil_alerte_pannes ?? 5;
                $multiJoints = \App\Models\FtthCable::query()
                    ->when($ville !== '', fn ($q) => $q->where('ville_zone', $ville))
                    ->where('nb_joints', '>=', max(1, $seuilJ - 1))
                    ->orderByDesc('nb_joints')
                    ->limit(20)
                    ->get(['code_cable', 'ville_zone', 'sro_code', 'capacite', 'longueur_m', 'nb_joints', 'nb_pannes'])
                    ->toArray();
                $multiPannes = \App\Models\FtthCable::query()
                    ->when($ville !== '', fn ($q) => $q->where('ville_zone', $ville))
                    ->where('nb_pannes', '>=', max(1, $seuilP - 1))
                    ->orderByDesc('nb_pannes')
                    ->limit(20)
                    ->get(['code_cable', 'ville_zone', 'sro_code', 'nb_pannes', 'nb_joints'])
                    ->toArray();
                return ['seuil_joints' => $seuilJ, 'seuil_pannes' => $seuilP, 'cables_joints' => $multiJoints, 'cables_pannes' => $multiPannes];
            }

            if ($mode === 'garanties_prestataires') {
                $rows = \App\Models\FtthTicketMaintenance::with('prestataire:id,nom')
                    ->whereNotNull('prestataire_compte_id')
                    ->get(['prestataire_compte_id', 'statut', 'est_sous_garantie', 'reference', 'element_code']);
                $grouped = [];
                foreach ($rows as $r) {
                    $pNom = $r->prestataire?->nom ?: ('Prestataire #' . $r->prestataire_compte_id);
                    if (!isset($grouped[$pNom])) {
                        $grouped[$pNom] = ['prestataire' => $pNom, 'total_tickets' => 0, 'clotures' => 0, 'reprises_sous_garantie' => 0];
                    }
                    $grouped[$pNom]['total_tickets']++;
                    if ($r->statut === 'cloture') $grouped[$pNom]['clotures']++;
                    if ($r->est_sous_garantie) $grouped[$pNom]['reprises_sous_garantie']++;
                }
                return ['bilan_prestataires' => array_values($grouped)];
            }

            if ($code === '') {
                return ['erreur' => 'Précisez un code PBO, SPC ou Câble (ex: CKYMTT01-044).'];
            }
            $eq = \App\Models\FtthEquipement::where('code', 'like', "%{$code}%")->first();
            $routes = \App\Models\FtthRoutingFibre::where('pbo_destination', 'like', "%{$code}%")
                ->orWhere('objet_nom', 'like', "%{$code}%")
                ->orWhere('cable_entrant', 'like', "%{$code}%")
                ->orderBy('ordre_saut')
                ->limit(20)
                ->get(['ville_zone', 'sro_code', 'olt_name', 'olt_carte', 'olt_port', 'splitter_name', 'splitter_output', 'cable_entrant', 'tube_entrant', 'fibre_entrant', 'action', 'objet_nom', 'cable_sortant', 'pbo_destination'])
                ->toArray();
            return [
                'element' => $eq ? $eq->only(['type', 'code', 'ville_zone', 'sro_code', 'cable_code', 'fibre_range', 'pole_id', 'ports_utilises', 'ports_total', 'statut']) : null,
                'routes_optiques' => $routes,
            ];
        }

        if ($name === 'consulter_personnel_et_equipes') {
            $inclureInactifs = !empty($args['inclure_inactifs']);
            $roleFiltre = strtolower(trim((string) ($args['role'] ?? '')));
            if ($roleFiltre === 'chef_equipe') $roleFiltre = 'chef';

            $q = Compte::query()
                ->with(['equipe:id,nom', 'ville:id,nom'])
                ->where('role', '!=', 'super_admin')
                ->orderBy('role')
                ->orderBy('nom');

            if (!$inclureInactifs) {
                $q->where('actif', true);
            }
            if ($roleFiltre !== '') {
                $q->where('role', $roleFiltre);
            }

            $comptes = $q->get(['id', 'nom', 'identifiant', 'role', 'actif', 'equipe_id', 'ville_id']);
            $parRole = [];
            foreach ($comptes->where('actif', true) as $c) {
                $parRole[$c->role] = ($parRole[$c->role] ?? 0) + 1;
            }

            $equipes = Equipe::query()->with(['ville:id,nom', 'chef:id,nom'])->get();
            $equipesDetail = $equipes->map(function ($eq) use ($comptes) {
                $membres = $comptes->where('equipe_id', $eq->id)->where('actif', true)
                    ->map(fn ($m) => ['nom' => $m->nom, 'role' => $m->role, 'identifiant' => $m->identifiant])
                    ->values()->toArray();
                return [
                    'id' => $eq->id,
                    'equipe' => $eq->nom,
                    'ville' => $eq->ville?->nom ?? 'Non définie',
                    'chef_equipe' => $eq->chef?->nom ?? 'Non désigné',
                    'nb_membres_actifs' => count($membres),
                    'membres' => $membres,
                ];
            })->values()->toArray();

            return [
                'total_comptes_retournes' => $comptes->count(),
                'decompte_actifs_par_role' => $parRole,
                'comptes' => $comptes->map(fn ($c) => [
                    'id' => $c->id,
                    'nom' => $c->nom,
                    'identifiant' => $c->identifiant,
                    'role' => $c->role,
                    'actif' => (bool) $c->actif,
                    'equipe' => $c->equipe?->nom ?? 'Aucune',
                    'ville' => $c->ville?->nom ?? 'Toutes / Siège',
                ])->values()->toArray(),
                'equipes' => $equipesDetail,
            ];
        }

        if ($name === 'rechercher_interventions') {
            $statut = trim((string) ($args['statut'] ?? ''));
            $typeInt = trim((string) ($args['type_intervention'] ?? ''));
            $rech = trim((string) ($args['recherche'] ?? ''));
            $eqFilter = trim((string) ($args['equipe'] ?? ''));
            $villeFilter = trim((string) ($args['ville'] ?? ''));
            $dateDebut = trim((string) ($args['date_debut'] ?? ''));
            $dateFin = trim((string) ($args['date_fin'] ?? ''));
            $limite = min(30, max(1, (int) ($args['limite'] ?? 15)));

            $q = Intervention::query()->with(['equipe:id,nom', 'ville:id,nom'])->orderByDesc('updated_at');
            if ($statut === 'non_assigne') {
                $q->whereNull('equipe_id')->whereIn('statut', ['en_attente', 'en_cours']);
            } elseif ($statut !== '') {
                $q->where('statut', $statut);
            }
            if ($typeInt !== '') {
                $q->where('type_intervention', $typeInt);
            }
            if ($rech !== '') {
                $this->appliquerRechercheDossierSouple($q, $rech);
            }
            if ($eqFilter !== '') {
                $eqIds = Equipe::query()->where('nom', 'like', '%' . $eqFilter . '%')->pluck('id');
                $q->whereIn('equipe_id', $eqIds);
            }
            if ($villeFilter !== '') {
                $vIds = Ville::query()->where('nom', 'like', '%' . $villeFilter . '%')->pluck('id');
                $q->whereIn('ville_id', $vIds);
            }
            if ($dateDebut !== '') {
                $q->where(function ($sub) use ($dateDebut) {
                    $sub->whereDate('date_dossier', '>=', $dateDebut)
                        ->orWhereDate('created_at', '>=', $dateDebut);
                });
            }
            if ($dateFin !== '') {
                $q->where(function ($sub) use ($dateFin) {
                    $sub->whereDate('date_dossier', '<=', $dateFin)
                        ->orWhereDate('created_at', '<=', $dateFin);
                });
            }

            $allMatched = (clone $q)->get([
                'id', 'statut', 'statut_distribution', 'lineaire_m',
                'nb_poteaux_traverses', 'nb_poteaux_implantes', 'nb_poteaux_armes',
                'puissance_pto_dbm', 'puissance_fat_dbm',
            ]);
            $rows = $q->limit($limite)->get();

            $ptoVals = $allMatched
                ->map(fn ($i) => is_numeric($i->puissance_pto_dbm) ? (float) $i->puissance_pto_dbm : null)
                ->filter(fn ($v) => $v !== null && $v != 0.0)
                ->values();
            $fatVals = $allMatched
                ->map(fn ($i) => is_numeric($i->puissance_fat_dbm) ? (float) $i->puissance_fat_dbm : null)
                ->filter(fn ($v) => $v !== null && $v != 0.0)
                ->values();

            return [
                'total_correspondants' => $allMatched->count(),
                'repartition_statuts' => $allMatched->countBy('statut')->toArray(),
                'repartition_distribution' => $allMatched->countBy('statut_distribution')->toArray(),
                'lineaire_total_m' => round((float) $allMatched->sum('lineaire_m'), 1),
                'poteaux_traverses_total' => (int) $allMatched->sum('nb_poteaux_traverses'),
                'poteaux_implantes_total' => (int) $allMatched->sum('nb_poteaux_implantes'),
                'poteaux_armes_total' => (int) $allMatched->sum('nb_poteaux_armes'),
                'puissance_pto_moyenne_dbm' => $ptoVals->isNotEmpty() ? round((float) $ptoVals->avg(), 2) : null,
                'nb_dossiers_avec_mesure_pto' => $ptoVals->count(),
                'nb_pto_hors_norme_inf_moins25_dbm' => $ptoVals->filter(fn ($v) => $v < -25.0)->count(),
                'puissance_fat_moyenne_dbm' => $fatVals->isNotEmpty() ? round((float) $fatVals->avg(), 2) : null,
                'dossiers' => $rows->map(fn ($d) => [
                    'id' => $d->id,
                    'client' => $d->client_nom,
                    'tel' => $d->client_tel,
                    'adresse' => $d->adresse,
                    'statut' => $d->statut,
                    'statut_distribution' => $d->statut_distribution,
                    'type' => $d->type_intervention,
                    'equipe' => $d->equipe?->nom ?? 'Non assignée',
                    'ville' => $d->ville?->nom ?? '-',
                    'fat_ref' => $d->fat_ref,
                    'port' => $d->port,
                    'ports_restants' => $d->ports_disponibles ?? $d->port_disponible,
                    'lineaire_m' => $d->lineaire_m,
                    'puissance_fat_dbm' => $d->puissance_fat_dbm,
                    'puissance_pto_dbm' => $d->puissance_pto_dbm,
                    'ont_sn' => $d->ont_sn ?: $d->sn,
                    'motif_non_traite' => $d->motif_non_traite,
                    'date_dossier' => $d->date_dossier,
                    'cloture_a' => $d->cloture_a ? (string) $d->cloture_a : null,
                ])->values()->toArray(),
            ];
        }

        if ($name === 'consulter_boitiers_fat') {
            $fats = app(FatController::class)->chargerFatsEnrichisDepuisFiches(
                $args['ville'] ?? null,
                $args['recherche'] ?? null
            );
            if (!empty($args['satures_uniquement'])) {
                $fats = $fats->filter(fn ($f) => (int) ($f['ports_restants'] ?? 0) <= 0);
            }
            return [
                'total_boitiers' => $fats->count(),
                'total_ports_utilises' => (int) $fats->sum('ports_occupes'),
                'total_ports_restants' => (int) $fats->sum('ports_restants'),
                'boitiers' => $fats->take(25)->map(fn ($f) => [
                    'reference' => $f['reference'],
                    'ville' => $f['ville'],
                    'quartier' => $f['quartier'],
                    'capacite' => $f['capacite_ports'],
                    'ports_utilises_total' => $f['ports_occupes'],
                    'ports_restants_total' => $f['ports_restants'],
                    'ports_utilises_nos_fiches' => $f['ports_utilises_liste'] ?? [],
                    'ports_autres_occupes_boitier' => $f['ports_autres_occupes_liste'] ?? [],
                    'nb_autres_occupes_boitier' => $f['nb_autres_occupes'] ?? 0,
                    'ports_libres_coches' => $f['ports_libres_liste'] ?? [],
                    'ports_libres_explicite' => (bool) ($f['ports_libres_explicite'] ?? false),
                    'details_clients_fiches' => $f['ports_utilises_details'] ?? [],
                ])->values()->toArray(),
            ];
        }

        if ($name === 'consulter_stocks_et_dotations') {
            $eqFilter = strtolower(trim((string) ($args['equipe'] ?? '')));
            $artFilter = strtolower(trim((string) ($args['article'] ?? '')));
            $inclureMvt = !array_key_exists('inclure_mouvements', $args) || !empty($args['inclure_mouvements']);
            $articles = Article::query()->get(['id', 'code', 'libelle', 'unite'])->keyBy('id');
            $equipes = Equipe::query()->pluck('nom', 'id')->toArray();

            $stocks = Stock::query()->get(['proprietaire_type', 'proprietaire_id', 'article_id', 'quantite']);
            $lignes = [];
            foreach ($stocks as $st) {
                $art = $articles->get($st->article_id);
                if (!$art) continue;
                $propNom = $st->proprietaire_type === 'central'
                    ? 'Dépôt Central'
                    : ($equipes[$st->proprietaire_id] ?? "Équipe #{$st->proprietaire_id}");
                if ($eqFilter !== '' && !str_contains(strtolower($propNom), $eqFilter)) continue;
                if ($artFilter !== '' && !str_contains(strtolower($art->code . ' ' . $art->libelle), $artFilter)) continue;

                $lignes[] = [
                    'detenteur' => $propNom,
                    'type' => $st->proprietaire_type,
                    'code' => $art->code,
                    'article' => $art->libelle,
                    'quantite' => (float) $st->quantite,
                    'unite' => $art->unite,
                ];
            }

            $demandes = DemandeDotation::query()->with(['equipe:id,nom', 'lignes.article:id,code,libelle,unite'])->orderByDesc('created_at')->limit(10)->get();
            $alertes = AlerteStock::query()->with('article:id,code,libelle')->whereNull('resolue_le')->limit(15)->get();

            $mouvements = [];
            if ($inclureMvt) {
                $mvts = MouvementStock::query()->with(['article:id,code,libelle,unite', 'auteur:id,nom'])
                    ->orderByDesc('id')->limit(20)->get();
                $mouvements = $mvts->map(fn ($m) => [
                    'date' => (string) $m->created_at,
                    'article' => $m->article?->libelle ?? $m->article_id,
                    'code' => $m->article?->code ?? '',
                    'de' => $m->de_type === 'equipe' ? ($equipes[$m->de_id] ?? "Équipe #{$m->de_id}") : $m->de_type,
                    'vers' => $m->vers_type === 'equipe' ? ($equipes[$m->vers_id] ?? "Équipe #{$m->vers_id}") : $m->vers_type,
                    'quantite' => (float) $m->quantite,
                    'motif' => $m->motif,
                    'auteur' => $m->auteur?->nom ?? '-',
                ])->values()->toArray();
            }

            return [
                'nb_lignes_stock' => count($lignes),
                'stocks' => array_slice($lignes, 0, 60),
                'alertes_stock_actives' => $alertes->map(fn ($a) => [
                    'article' => $a->article?->libelle ?? $a->article_id,
                    'proprietaire' => $a->proprietaire_type === 'equipe' ? ($equipes[$a->proprietaire_id] ?? "Équipe #{$a->proprietaire_id}") : $a->proprietaire_type,
                    'quantite' => (float) $a->quantite,
                ])->values()->toArray(),
                'dernieres_demandes_dotation' => $demandes->map(fn ($d) => [
                    'id' => $d->id,
                    'reference' => $d->reference,
                    'equipe' => $d->equipe?->nom ?? '-',
                    'statut' => $d->statut,
                    'date' => (string) $d->created_at,
                    'lignes' => $d->relationLoaded('lignes') ? $d->lignes->map(fn ($l) => ($l->article?->libelle ?? $l->article_id) . ': ' . ($l->quantite_accordee ?? $l->quantite_demandee))->toArray() : [],
                ])->values()->toArray(),
                'derniers_mouvements' => $mouvements,
            ];
        }

        if ($name === 'consulter_epi_et_poteaux') {
            $date = trim((string) ($args['date'] ?? Carbon::today()->toDateString()));
            $equipes = Equipe::query()->pluck('nom', 'id')->toArray();
            $epis = EpiJournalier::query()->whereDate('date', $date)->get();
            $delegations = EpiDelegation::query()->whereDate('date', $date)->get();
            $soumisIds = $epis->pluck('equipe_id')->unique()->toArray();
            $manquantes = [];
            foreach ($equipes as $eid => $enom) {
                if (!in_array($eid, $soumisIds, true)) $manquantes[] = $enom;
            }

            return [
                'date' => $date,
                'epis' => $epis->map(fn ($e) => [
                    'id' => $e->id,
                    'equipe' => $equipes[$e->equipe_id] ?? "Équipe #{$e->equipe_id}",
                    'statut' => $e->statut,
                    'motif' => $e->motif,
                    'envoye_le' => (string) $e->envoye_le,
                ])->values()->toArray(),
                'nb_delegations_epi' => $delegations->count(),
                'equipes_sans_epi_ce_jour' => $manquantes,
                'poteaux_cumules' => [
                    'traverses' => (int) Intervention::query()->sum('nb_poteaux_traverses'),
                    'implantes' => (int) Intervention::query()->sum('nb_poteaux_implantes'),
                    'armes' => (int) Intervention::query()->sum('nb_poteaux_armes'),
                    'points_gps_enregistres' => PointGps::query()->count(),
                    'points_par_type' => PointGps::query()->selectRaw('type, COUNT(*) as nb')->groupBy('type')->pluck('nb', 'type')->toArray(),
                ],
            ];
        }

        if ($name === 'consulter_fiches_et_messagerie') {
            $lim = min(25, max(1, (int) ($args['limite_messages'] ?? 15)));
            $fiches = ModeleFiche::query()->orderBy('ordre')->get(['id', 'code', 'titre', 'type', 'actif']);
            $msgs = Message::with(['auteur:id,nom,role', 'conversation:id,titre'])
                ->whereNotNull('contenu')->where('contenu', '!=', '')
                ->orderByDesc('id')->limit($lim)->get();

            $dossiersAvecFiches = Intervention::query()
                ->whereNotNull('fiches_custom_json')
                ->orderByDesc('updated_at')
                ->limit(10)
                ->get(['id', 'client_nom', 'fat_ref', 'port', 'ports_disponibles', 'fiches_custom_json']);

            return [
                'modeles_fiches' => $fiches->toArray(),
                'dossiers_avec_fiches_personnalisees' => $dossiersAvecFiches->map(fn ($d) => [
                    'id' => $d->id,
                    'client' => $d->client_nom,
                    'fat_ref' => $d->fat_ref,
                    'fiches_custom_json' => $d->fiches_custom_json,
                ])->values()->toArray(),
                'derniers_messages_chattech' => $msgs->map(fn ($m) => [
                    'heure' => $m->created_at?->format('d/m H:i'),
                    'canal' => $this->cleanChatText($m->conversation?->titre ?? 'Canal'),
                    'auteur' => $this->cleanChatText($m->auteur?->nom ?? 'Membre'),
                    'message' => $this->cleanChatText($m->contenu),
                ])->values()->toArray(),
            ];
        }

        if ($name === 'consulter_villes_abonnement_et_photos') {
            $villes = Ville::query()->get(['id', 'nom', 'code'])->toArray();
            $entId = Tenant::entrepriseId() ?: 1;
            $entreprise = Entreprise::find($entId);
            $paiements = Paiement::query()->orderByDesc('id')->limit(5)->get(['id', 'montant', 'devise', 'statut', 'periode_mois', 'nb_equipes', 'paye_le']);

            $intId = trim((string) ($args['intervention_id'] ?? ''));
            $photosQuery = Photo::query()->orderByDesc('id');
            if ($intId !== '') {
                $photosQuery->where('intervention_id', $intId);
            }
            $totalPhotos = (clone $photosQuery)->count();
            $photosExtrait = $photosQuery->limit(25)->get(['id', 'intervention_id', 'type', 'nom', 'created_at']);

            return [
                'villes' => $villes,
                'entreprise' => $entreprise ? [
                    'id' => $entreprise->id,
                    'nom' => $entreprise->nom,
                    'etat_abonnement' => $entreprise->etat_abonnement,
                    'fin_abonnement' => $entreprise->fin_abonnement ? (string) $entreprise->fin_abonnement : null,
                    'limite_equipes' => $entreprise->limite_equipes,
                    'epi_obligatoire' => (bool) $entreprise->epi_obligatoire,
                ] : null,
                'paiements' => $paiements->toArray(),
                'total_photos_terrain' => $totalPhotos,
                'dernieres_photos' => $photosExtrait->toArray(),
            ];
        }

        if ($name === 'consulter_journal_audit_et_systeme') {
            $lim = min(30, max(1, (int) ($args['limite'] ?? 15)));
            $actFilter = trim((string) ($args['action'] ?? ''));

            $q = AuditLog::query()->orderByDesc('id');
            if ($entId = Tenant::entrepriseId()) {
                $q->where('entreprise_id', $entId);
            }
            if ($actFilter !== '') {
                $q->where('action', 'like', '%' . $actFilter . '%');
            }
            $logs = $q->limit($lim)->get(['id', 'compte_id', 'action', 'cible_type', 'cible_id', 'details', 'created_at']);
            $comptesMap = Compte::query()->pluck('nom', 'id')->toArray();

            $erreursActives = Erreur::query()
                ->when(Tenant::entrepriseId(), fn ($sub, $eid) => $sub->where('entreprise_id', $eid))
                ->whereNull('resolu_le')
                ->orderByDesc('derniere_fois')
                ->limit(8)
                ->get(['id', 'source', 'message', 'occurrences', 'derniere_fois']);

            return [
                'journal_audit' => $logs->map(fn ($l) => [
                    'date' => (string) $l->created_at,
                    'auteur' => $comptesMap[$l->compte_id] ?? "Compte #{$l->compte_id}",
                    'action' => $l->action,
                    'cible' => $l->cible_type . ($l->cible_id ? " #{$l->cible_id}" : ''),
                    'details' => $l->details,
                ])->values()->toArray(),
                'incidents_techniques_actifs' => $erreursActives->toArray(),
            ];
        }

        if ($name === 'preparer_creation_fiche_dossier') {
            return $this->preparerCreationFicheDossierTool($args);
        }

        if ($name === 'preparer_dispatch_dossiers') {
            return $this->preparerDispatchDossiersTool($args);
        }

        if ($name === 'preparer_retrait_dossier') {
            return $this->preparerRetraitDossierTool($args);
        }

        return ['erreur' => "Outil inconnu: {$name}"];
    }

    /**
     * Recherche souple sur les dossiers (tolère fautes d'orthographe légères ex: MARGUERITE / MARGUERITTE, espaces multiples).
     */
    private function appliquerRechercheDossierSouple($query, string $rech): void
    {
        $rech = trim($rech);
        if ($rech === '') return;

        $mots = array_values(array_filter(
            preg_split('/[\s,;\-_]+/u', $rech) ?: [],
            fn ($w) => mb_strlen($w) >= 3
        ));

        $query->where(function ($sub) use ($rech, $mots) {
            $like = '%' . $rech . '%';
            $sub->where('client_nom', 'like', $like)
                ->orWhere('id', 'like', $like)
                ->orWhere('fat_ref', 'like', $like)
                ->orWhere('adresse', 'like', $like)
                ->orWhere('client_tel', 'like', $like)
                ->orWhere('ont_sn', 'like', $like);

            if (count($mots) >= 1) {
                $sub->orWhere(function ($tokQ) use ($mots) {
                    foreach ($mots as $idx => $mot) {
                        $pref = mb_strlen($mot) >= 6 ? mb_substr($mot, 0, 6) : $mot;
                        $fn = $idx === 0 ? 'where' : 'orWhere';
                        $tokQ->{$fn}('client_nom', 'like', '%' . $pref . '%')
                            ->orWhere('id', 'like', '%' . $mot . '%')
                            ->orWhere('fat_ref', 'like', '%' . $mot . '%');
                    }
                });
            }
        });
    }

    /**
     * Prépare le retrait d'un dossier de son équipe actuelle (remet dans À dispatcher, sans supprimer le dossier).
     */
    private function preparerRetraitDossierTool(array $args): array
    {
        $compte = Tenant::compte();
        if (!$compte || !in_array($compte->role, ['super_admin', 'admin', 'coordonnateur', 'superviseur'], true)) {
            return [
                'statut_preparation' => 'refuse_droits',
                'motif' => 'Seuls les profils Admin, Coordonnateur ou Superviseur peuvent retirer un dossier d\'une équipe.',
            ];
        }

        $rech = trim((string) ($args['dossier_recherche'] ?? ''));
        $villeFiltre = trim((string) ($args['ville'] ?? ''));
        if ($rech === '') {
            return [
                'statut_preparation' => 'informations_manquantes',
                'motif' => 'Précisez le nom du client ou l\'identifiant du dossier à retirer de son équipe.',
            ];
        }

        $q = Intervention::with(['ville:id,nom', 'equipe:id,nom']);
        if ($compte->isDeVille() && $compte->ville_id) {
            $q->where('ville_id', $compte->ville_id);
        } elseif ($villeFiltre !== '') {
            $vIds = Ville::query()->where('nom', 'like', '%' . $villeFiltre . '%')->pluck('id');
            if ($vIds->isNotEmpty()) $q->whereIn('ville_id', $vIds);
        }

        $this->appliquerRechercheDossierSouple($q, $rech);
        $candidats = $q->orderByDesc('updated_at')->limit(8)->get();

        if ($candidats->isEmpty()) {
            return [
                'statut_preparation' => 'dossier_introuvable',
                'motif' => "Aucun dossier client ne correspond à '{$rech}'.",
            ];
        }

        $statutsClos = ['termine', 'cloture', 'valide', 'annule'];
        $ouverts = $candidats->filter(fn ($d) => !in_array($d->statut, $statutsClos, true))->values();
        if ($ouverts->isEmpty()) {
            return [
                'statut_preparation' => 'refuse_dossier_cloture',
                'motif' => "Le dossier trouvé ({$candidats->first()->client_nom}) est déjà clôturé et ne peut pas être retiré.",
            ];
        }

        $exact = $ouverts->first(fn ($d) => mb_strtolower((string) $d->client_nom) === mb_strtolower($rech));
        $dossier = $exact ?? $ouverts->first();

        if (!$exact && $ouverts->count() > 1) {
            return [
                'statut_preparation' => 'choix_dossier_requis',
                'motif' => "Plusieurs dossiers ouverts correspondent à '{$rech}'. Précisez lequel retirer.",
                'dossiers_candidats' => $ouverts->map(fn ($d) => [
                    'id_court' => substr($d->id, 0, 8),
                    'client' => $d->client_nom,
                    'ville' => $d->ville?->nom ?? '-',
                    'equipe_actuelle' => $d->equipe?->nom ?? 'Aucune',
                    'statut' => $d->statut,
                ])->values()->toArray(),
            ];
        }

        if (empty($dossier->equipe_id) && $dossier->statut_distribution === 'a_dispatcher') {
            return [
                'statut_preparation' => 'deja_non_assigne',
                'motif' => "Le dossier {$dossier->client_nom} n'est actuellement assigné à aucune équipe (il est déjà dans la file À dispatcher).",
            ];
        }

        $eqNom = $dossier->equipe?->nom ?? 'Équipe #' . $dossier->equipe_id;
        $recap = [
            ['label' => 'Client', 'valeur' => $dossier->client_nom],
            ['label' => 'Ville', 'valeur' => $dossier->ville?->nom ?? '-'],
            ['label' => 'Équipe actuelle', 'valeur' => $eqNom],
            ['label' => 'Action', 'valeur' => 'Retirer de la tournée et remettre en file À dispatcher (non supprimé)'],
        ];

        $actionCard = [
            'code' => 'retirer_dossier_chat',
            'badge' => 'Retrait d\'équipe',
            'titre' => "Retirer {$dossier->client_nom} de {$eqNom}",
            'description' => 'Le dossier sera retiré de la tournée mobile de l\'équipe et remis dans À dispatcher (aucune suppression).',
            'recap' => $recap,
            'alertes' => $dossier->statut === 'en_cours'
                ? ["Attention : ce dossier est actuellement en cours sur le terrain par {$eqNom}."]
                : [],
            'payload' => [
                'dossier_id' => $dossier->id,
                'client_nom' => $dossier->client_nom,
            ],
            'lien_page' => '/dispatching',
        ];

        $this->stagedCopilotActions[] = $actionCard;

        return [
            'statut_preparation' => 'pret_pour_confirmation_humaine',
            'note_importante' => 'Le retrait N\'EST PAS ENCORE exécuté. L\'administrateur doit cliquer sur Confirmer et Exécuter ci-dessous.',
            'dossier' => [
                'id_court' => substr($dossier->id, 0, 8),
                'client' => $dossier->client_nom,
                'equipe_actuelle' => $eqNom,
                'statut' => $dossier->statut,
            ],
        ];
    }

    /**
     * Valide et prépare une carte de confirmation pour créer une fiche client (avec option de dispatch immédiat).
     * Aucune écriture SQL n'est effectuée tant que l'utilisateur n'a pas cliqué sur "Confirmer et Exécuter".
     */
    private function preparerCreationFicheDossierTool(array $args): array
    {
        $compte = Tenant::compte();
        if (!$compte || !in_array($compte->role, ['super_admin', 'admin', 'coordonnateur', 'superviseur'], true)) {
            return [
                'statut_preparation' => 'refuse_droits',
                'motif' => 'Seuls les profils Admin, Coordonnateur ou Superviseur peuvent créer une fiche client.',
            ];
        }

        $clientNom = trim((string) ($args['client_nom'] ?? ''));
        $adresse = trim((string) ($args['adresse'] ?? ''));
        $clientTel = trim((string) ($args['client_tel'] ?? ''));
        $villeSaisie = trim((string) ($args['ville'] ?? ''));
        $fatRef = strtoupper(trim((string) ($args['fat_ref'] ?? '')));
        $typeInt = strtolower(trim((string) ($args['type_intervention'] ?? 'raccordement')));
        if (!in_array($typeInt, ['raccordement', 'sav'], true)) {
            $typeInt = 'raccordement';
        }
        $motifSav = trim((string) ($args['motif_sav'] ?? ''));
        $offre = trim((string) ($args['offre_souscrite'] ?? ''));
        $msan = trim((string) ($args['msan'] ?? ''));
        $notes = trim((string) ($args['notes'] ?? ''));
        $equipeSaisie = trim((string) ($args['equipe'] ?? ''));

        $villes = Ville::query()->orderBy('nom')->get(['id', 'nom', 'code']);
        if ($villes->isEmpty()) {
            return [
                'statut_preparation' => 'erreur_configuration',
                'motif' => 'Aucune ville n\'est encore configurée dans l\'entreprise. Créez d\'abord une ville dans Villes & Dépôts.',
            ];
        }

        $manquants = [];
        if ($clientNom === '' || mb_strlen($clientNom) < 2) {
            $manquants[] = 'Nom complet du client';
        }
        if ($adresse === '' && $fatRef === '') {
            $manquants[] = 'Adresse / quartier du client (ou référence du boîtier FAT)';
        }

        // Résolution stricte de la ville sans deviner au hasard
        $villeChoisie = null;
        if ($compte->isDeVille() && $compte->ville_id) {
            $villeChoisie = $villes->firstWhere('id', $compte->ville_id);
            if ($villeSaisie !== '' && $villeChoisie && mb_strtolower($villeChoisie->nom) !== mb_strtolower($villeSaisie)) {
                return [
                    'statut_preparation' => 'refuse_ville',
                    'motif' => "Votre profil est rattaché uniquement à {$villeChoisie->nom}. Vous ne pouvez pas créer un dossier sur {$villeSaisie}.",
                ];
            }
        } elseif ($villeSaisie !== '') {
            $villeChoisie = $villes->first(fn ($v) => mb_strtolower($v->nom) === mb_strtolower($villeSaisie) || mb_strtolower((string) $v->code) === mb_strtolower($villeSaisie))
                ?? $villes->first(fn ($v) => str_contains(mb_strtolower($v->nom), mb_strtolower($villeSaisie)));
            if (!$villeChoisie) {
                return [
                    'statut_preparation' => 'informations_manquantes',
                    'motif' => "La ville '{$villeSaisie}' n'existe pas dans votre entreprise.",
                    'villes_disponibles' => $villes->pluck('nom')->values()->toArray(),
                ];
            }
        } elseif ($villes->count() === 1) {
            $villeChoisie = $villes->first();
        } else {
            $manquants[] = 'Ville du dossier (' . $villes->pluck('nom')->implode(', ') . ')';
        }

        if (!empty($manquants)) {
            return [
                'statut_preparation' => 'informations_manquantes',
                'champs_manquants' => $manquants,
                'villes_disponibles' => $villes->pluck('nom')->values()->toArray(),
                'instruction_ia' => 'Demande poliment à l\'utilisateur de préciser les champs manquants avant de préparer la fiche.',
            ];
        }

        $alertes = [];

        // Contrôle anti-doublon sur les dossiers actifs / du jour
        $today = Carbon::today()->toDateString();
        $doublon = Intervention::query()
            ->where(function ($q) use ($clientNom, $clientTel) {
                $q->whereRaw('LOWER(client_nom) = ?', [mb_strtolower($clientNom)]);
                if ($clientTel !== '' && strlen(preg_replace('/\D+/', '', $clientTel)) >= 8) {
                    $q->orWhere('client_tel', $clientTel);
                }
            })
            ->where(function ($q) use ($today) {
                $q->whereDate('date_dossier', $today)
                    ->orWhereIn('statut', ['en_attente', 'en_cours']);
            })
            ->first(['id', 'client_nom', 'statut', 'equipe_id']);

        if ($doublon) {
            $alertes[] = "Un dossier actif porte déjà le nom ou téléphone '{$doublon->client_nom}' (#" . substr($doublon->id, 0, 8) . ", statut {$doublon->statut}). Vérifiez qu'il ne s'agit pas d'un doublon.";
        }

        // Vérification du boîtier FAT et de ses ports libres
        $portsLibresFat = null;
        if ($fatRef !== '') {
            try {
                $fats = app(FatController::class)->chargerFatsEnrichisDepuisFiches(null, $fatRef);
                $cleCible = FatController::normaliserCleFat($fatRef);
                $fatTrouve = $fats->first(fn ($f) => FatController::normaliserCleFat($f['reference'] ?? '') === $cleCible);
                if ($fatTrouve) {
                    $fatRef = (string) $fatTrouve['reference'];
                    $portsLibresFat = (int) ($fatTrouve['ports_restants'] ?? 0);
                    if ($portsLibresFat <= 0 && $typeInt === 'raccordement') {
                        $alertes[] = "Le boîtier {$fatRef} affiche 0 port libre restant (saturé). Vérifiez sur le terrain ou prévoyez un FAT voisin.";
                    }
                } else {
                    $alertes[] = "Le boîtier {$fatRef} n'est pas encore référencé dans le Référentiel FAT (il sera enregistré sur la fiche).";
                }
            } catch (\Throwable) {
            }
        }

        // Option de dispatching immédiat dans la même ville
        $equipeChoisie = null;
        if ($equipeSaisie !== '') {
            $equipesVille = Equipe::with('chef:id,nom')
                ->where('actif', true)
                ->where('ville_id', $villeChoisie->id)
                ->get();

            if ($equipesVille->isEmpty()) {
                $alertes[] = "Aucune équipe active n'est rattachée à {$villeChoisie->nom} : la fiche sera créée dans la file 'À dispatcher'.";
            } elseif (in_array(mb_strtolower($equipeSaisie), ['auto', 'optimale', 'meilleure', 'ia'], true)) {
                $best = $this->choisirMeilleureEquipePourVille($villeChoisie->id, $typeInt === 'sav');
                $equipeChoisie = $best['equipe'] ?? null;
                if (!empty($best['alerte'])) {
                    $alertes[] = $best['alerte'];
                }
            } else {
                $toutesEquipes = Equipe::with(['chef:id,nom', 'ville:id,nom'])->where('actif', true)->get();
                $match = $toutesEquipes->first(fn ($e) => mb_strtolower($e->nom) === mb_strtolower($equipeSaisie))
                    ?? $toutesEquipes->first(fn ($e) => str_contains(mb_strtolower($e->nom), mb_strtolower($equipeSaisie)))
                    ?? $toutesEquipes->first(fn ($e) => $e->chef && str_contains(mb_strtolower($e->chef->nom), mb_strtolower($equipeSaisie)));

                if (!$match) {
                    return [
                        'statut_preparation' => 'equipe_introuvable',
                        'motif' => "Aucune équipe active ne correspond à '{$equipeSaisie}'.",
                        'equipes_disponibles_dans_la_ville' => $equipesVille->map(fn ($e) => $e->nom . ($e->chef ? " (chef: {$e->chef->nom})" : ''))->values()->toArray(),
                    ];
                }
                if ((int) $match->ville_id !== (int) $villeChoisie->id) {
                    $nomVilleEq = $match->ville?->nom ?? 'une autre ville';
                    return [
                        'statut_preparation' => 'erreur_regle_metier_ville',
                        'motif' => "Règle stricte ChapTech : l'équipe {$match->nom} appartient à {$nomVilleEq} et ne peut pas recevoir un dossier de {$villeChoisie->nom}.",
                        'equipes_disponibles_dans_la_ville' => $equipesVille->map(fn ($e) => $e->nom . ($e->chef ? " (chef: {$e->chef->nom})" : ''))->values()->toArray(),
                    ];
                }
                $equipeChoisie = $match;
                $verifEq = $this->verifierPretEquipe($equipeChoisie->id, $typeInt === 'sav');
                foreach ($verifEq['alertes'] as $al) {
                    $alertes[] = $al;
                }
            }
        }

        $recap = [
            ['label' => 'Client', 'valeur' => $clientNom],
            ['label' => 'Ville', 'valeur' => $villeChoisie->nom],
            ['label' => 'Adresse', 'valeur' => $adresse !== '' ? $adresse : 'Non précisée'],
            ['label' => 'Téléphone', 'valeur' => $clientTel !== '' ? $clientTel : 'Non renseigné'],
            ['label' => 'Type', 'valeur' => $typeInt === 'sav' ? 'SAV / Dépannage' : 'Raccordement FTTH'],
        ];
        if ($fatRef !== '') {
            $recap[] = [
                'label' => 'Boîtier FAT',
                'valeur' => $fatRef . ($portsLibresFat !== null ? " ({$portsLibresFat} port(s) libre(s))" : ''),
            ];
        }
        if ($offre !== '') {
            $recap[] = ['label' => 'Offre', 'valeur' => $offre];
        }
        $recap[] = [
            'label' => 'Affectation',
            'valeur' => $equipeChoisie
                ? "Dispatch immédiat -> {$equipeChoisie->nom}" . ($equipeChoisie->chef ? " ({$equipeChoisie->chef->nom})" : '')
                : 'File À dispatcher (Dossiers du jour)',
        ];

        $actionCard = [
            'code' => 'creer_fiche_dossier',
            'badge' => $equipeChoisie ? 'Création + Dispatch' : 'Nouvelle Fiche',
            'titre' => $equipeChoisie
                ? "Créer la fiche {$clientNom} et dispatcher à {$equipeChoisie->nom}"
                : "Créer la fiche client {$clientNom} ({$villeChoisie->nom})",
            'description' => 'Vérifiez le récapitulatif ci-dessous puis cliquez sur Confirmer et Exécuter pour enregistrer la fiche.',
            'recap' => $recap,
            'alertes' => array_values(array_unique($alertes)),
            'payload' => [
                'client_nom' => $clientNom,
                'ville_id' => (int) $villeChoisie->id,
                'adresse' => $adresse !== '' ? $adresse : null,
                'client_tel' => $clientTel !== '' ? $clientTel : null,
                'fat_ref' => $fatRef !== '' ? $fatRef : null,
                'type_intervention' => $typeInt,
                'motif_sav' => $motifSav !== '' ? $motifSav : null,
                'offre_souscrite' => $offre !== '' ? $offre : null,
                'msan' => $msan !== '' ? $msan : null,
                'notes' => $notes !== '' ? $notes : null,
                'equipe_id' => $equipeChoisie?->id,
            ],
            'lien_page' => $equipeChoisie ? '/dispatching' : '/dossiers',
        ];

        $this->stagedCopilotActions[] = $actionCard;

        return [
            'statut_preparation' => 'pret_pour_confirmation_humaine',
            'note_importante' => 'La fiche N\'EST PAS ENCORE enregistrée. Une carte Confirmer et Exécuter vient d\'être affichée à l\'administrateur.',
            'recapitulatif' => $recap,
            'alertes' => $actionCard['alertes'],
        ];
    }

    /**
     * Valide et prépare une carte de confirmation pour dispatcher 1 ou plusieurs dossiers existants.
     */
    private function preparerDispatchDossiersTool(array $args): array
    {
        $compte = Tenant::compte();
        if (!$compte || !in_array($compte->role, ['super_admin', 'admin', 'coordonnateur', 'superviseur'], true)) {
            return [
                'statut_preparation' => 'refuse_droits',
                'motif' => 'Seuls les profils Admin, Coordonnateur ou Superviseur peuvent dispatcher des dossiers.',
            ];
        }

        $rech = trim((string) ($args['dossier_recherche'] ?? ''));
        $modeLot = trim((string) ($args['mode_lot'] ?? ''));
        $villeFiltre = trim((string) ($args['ville'] ?? ''));
        $equipeSaisie = trim((string) ($args['equipe'] ?? 'auto'));
        if ($equipeSaisie === '') {
            $equipeSaisie = 'auto';
        }

        $statutsClos = ['termine', 'cloture', 'valide', 'annule'];
        $q = Intervention::with(['ville:id,nom', 'equipe:id,nom']);

        if ($compte->isDeVille() && $compte->ville_id) {
            $q->where('ville_id', $compte->ville_id);
        } elseif ($villeFiltre !== '') {
            $vIds = Ville::query()->where('nom', 'like', '%' . $villeFiltre . '%')->pluck('id');
            if ($vIds->isEmpty()) {
                return [
                    'statut_preparation' => 'ville_introuvable',
                    'motif' => "Aucune ville ne correspond à '{$villeFiltre}'.",
                    'villes_disponibles' => Ville::query()->pluck('nom')->values()->toArray(),
                ];
            }
            $q->whereIn('ville_id', $vIds);
        }

        if ($modeLot === 'tous_a_dispatcher') {
            $dossiers = $q->whereNull('equipe_id')
                ->whereNotIn('statut', $statutsClos)
                ->where(function ($sub) {
                    $sub->where('statut_distribution', 'a_dispatcher')
                        ->orWhereIn('statut', ['en_attente', 'en_cours']);
                })
                ->orderByDesc('created_at')
                ->limit(25)
                ->get();
        } else {
            if ($rech === '') {
                return [
                    'statut_preparation' => 'informations_manquantes',
                    'motif' => 'Précisez le nom du client, l\'identifiant du dossier, ou indiquez que vous souhaitez dispatcher tous les dossiers en attente.',
                ];
            }
            $this->appliquerRechercheDossierSouple($q, $rech);
            $candidats = $q->orderByDesc('created_at')->limit(8)->get();

            if ($candidats->isEmpty()) {
                return [
                    'statut_preparation' => 'dossier_introuvable',
                    'motif' => "Aucun dossier client ne correspond à '{$rech}'.",
                ];
            }

            $ouverts = $candidats->filter(fn ($d) => !in_array($d->statut, $statutsClos, true))->values();
            if ($ouverts->isEmpty()) {
                return [
                    'statut_preparation' => 'refuse_dossier_cloture',
                    'motif' => "Le dossier trouvé pour '{$rech}' est déjà clôturé ({$candidats->first()->statut}) et ne peut pas être redispatché.",
                ];
            }

            if ($ouverts->count() > 1 && mb_strtolower((string) $ouverts->first()->client_nom) !== mb_strtolower($rech)) {
                return [
                    'statut_preparation' => 'choix_dossier_requis',
                    'motif' => "Plusieurs dossiers ouverts correspondent à '{$rech}'. Demandez à l'utilisateur lequel choisir.",
                    'dossiers_candidats' => $ouverts->map(fn ($d) => [
                        'id_court' => substr($d->id, 0, 8),
                        'client' => $d->client_nom,
                        'ville' => $d->ville?->nom ?? '-',
                        'adresse' => $d->adresse,
                        'equipe_actuelle' => $d->equipe?->nom ?? 'Non assignée',
                    ])->values()->toArray(),
                ];
            }

            $dossiers = collect([$ouverts->first()]);
        }

        if ($dossiers->isEmpty()) {
            return [
                'statut_preparation' => 'aucun_dossier_en_attente',
                'motif' => 'Aucun dossier en attente de dispatching n\'a été trouvé pour ces critères.',
            ];
        }

        $toutesEquipes = Equipe::with(['chef:id,nom', 'ville:id,nom'])->where('actif', true)->get();
        $estAuto = in_array(mb_strtolower($equipeSaisie), ['auto', 'optimale', 'meilleure', 'ia'], true);

        $equipeFixe = null;
        if (!$estAuto) {
            $equipeFixe = $toutesEquipes->first(fn ($e) => mb_strtolower($e->nom) === mb_strtolower($equipeSaisie))
                ?? $toutesEquipes->first(fn ($e) => str_contains(mb_strtolower($e->nom), mb_strtolower($equipeSaisie)))
                ?? $toutesEquipes->first(fn ($e) => $e->chef && str_contains(mb_strtolower($e->chef->nom), mb_strtolower($equipeSaisie)));

            if (!$equipeFixe) {
                return [
                    'statut_preparation' => 'equipe_introuvable',
                    'motif' => "Aucune équipe active ne correspond à '{$equipeSaisie}'.",
                    'equipes_actives' => $toutesEquipes->map(fn ($e) => $e->nom . ' (' . ($e->ville?->nom ?? '-') . ')')->values()->toArray(),
                ];
            }
        }

        $assignations = [];
        $recap = [];
        $alertes = [];

        foreach ($dossiers as $dos) {
            if ($equipeFixe) {
                if ($dos->ville_id && $equipeFixe->ville_id && (int) $dos->ville_id !== (int) $equipeFixe->ville_id) {
                    return [
                        'statut_preparation' => 'erreur_regle_metier_ville',
                        'motif' => "Règle stricte ChapTech : le dossier {$dos->client_nom} est à " . ($dos->ville?->nom ?? 'Ville #' . $dos->ville_id) . " alors que l'équipe {$equipeFixe->nom} est rattachée à " . ($equipeFixe->ville?->nom ?? 'une autre ville') . ".",
                        'equipes_valides_meme_ville' => $toutesEquipes->where('ville_id', $dos->ville_id)->map(fn ($e) => $e->nom)->values()->toArray(),
                    ];
                }
                $cibleEq = $equipeFixe;
                $verif = $this->verifierPretEquipe($cibleEq->id, $dos->type_intervention === 'sav');
                foreach ($verif['alertes'] as $al) {
                    $alertes[] = $al;
                }
            } else {
                $best = $this->choisirMeilleureEquipePourVille((int) $dos->ville_id, $dos->type_intervention === 'sav');
                $cibleEq = $best['equipe'] ?? null;
                if (!$cibleEq) {
                    $alertes[] = "Aucune équipe active trouvée dans la ville de {$dos->client_nom} (" . ($dos->ville?->nom ?? '-') . ").";
                    continue;
                }
                if (!empty($best['alerte'])) {
                    $alertes[] = $best['alerte'];
                }
            }

            if ($dos->equipe_id && (int) $dos->equipe_id !== (int) $cibleEq->id) {
                $alertes[] = "Le dossier {$dos->client_nom} était déjà assigné à {$dos->equipe?->nom} : il sera réaffecté à {$cibleEq->nom}.";
            }
            if (in_array($dos->statut, ['non_traite', 'echec'], true)) {
                $alertes[] = "Le dossier {$dos->client_nom} était classé non traité : il sera réactivé et reprogrammé aujourd'hui dans la tournée de {$cibleEq->nom}.";
            }

            $assignations[] = [
                'dossier_id' => $dos->id,
                'client_nom' => $dos->client_nom,
                'equipe_id' => $cibleEq->id,
                'equipe_nom' => $cibleEq->nom,
                'reassignation' => !empty($dos->equipe_id) && (int) $dos->equipe_id !== (int) $cibleEq->id,
            ];

            if (count($recap) < 6) {
                $recap[] = [
                    'label' => $dos->client_nom . ' (' . ($dos->ville?->nom ?? '-') . ')',
                    'valeur' => '-> ' . $cibleEq->nom . ($cibleEq->chef ? " ({$cibleEq->chef->nom})" : ''),
                ];
            }
        }

        if (empty($assignations)) {
            return [
                'statut_preparation' => 'aucune_equipe_compatible',
                'motif' => 'Aucune équipe active de la même ville n\'est disponible pour ces dossiers.',
                'alertes' => $alertes,
            ];
        }

        if (count($assignations) > 6) {
            $recap[] = ['label' => 'Total lot', 'valeur' => count($assignations) . ' dossiers prêts à être dispatchés'];
        }

        $nb = count($assignations);
        $titre = $nb === 1
            ? "Dispatcher {$assignations[0]['client_nom']} vers {$assignations[0]['equipe_nom']}"
            : "Dispatcher {$nb} dossiers vers les équipes de leur ville";

        $actionCard = [
            'code' => 'dispatcher_dossiers_chat',
            'badge' => $nb === 1 ? 'Dispatch unitaire' : "Lot ({$nb} dossiers)",
            'titre' => $titre,
            'description' => 'Contrôle ville, EPI et stock effectué. Confirmez pour affecter et envoyer la notification mobile.',
            'recap' => $recap,
            'alertes' => array_values(array_unique($alertes)),
            'payload' => ['assignations' => $assignations],
            'lien_page' => '/dispatching',
        ];

        $this->stagedCopilotActions[] = $actionCard;

        return [
            'statut_preparation' => 'pret_pour_confirmation_humaine',
            'note_importante' => 'Le dispatching N\'EST PAS ENCORE exécuté. L\'administrateur doit cliquer sur Confirmer et Exécuter.',
            'nb_dossiers_prepares' => $nb,
            'assignations' => $assignations,
            'alertes' => $actionCard['alertes'],
        ];
    }

    /**
     * Vérifie l'état EPI du matin et le kit matériel (ONT/PTO/Câble) d'une équipe avant dispatch.
     */
    private function verifierPretEquipe(int $equipeId, bool $isSav = false): array
    {
        $today = Carbon::today()->toDateString();
        $equipe = Equipe::find($equipeId);
        $nom = $equipe?->nom ?? "Équipe #{$equipeId}";
        $alertes = [];

        $epiValide = EpiJournalier::query()
            ->where('equipe_id', $equipeId)
            ->whereDate('date', $today)
            ->where('statut', 'valide')
            ->exists();

        if (!$epiValide) {
            $alertes[] = "{$nom} n'a pas encore son contrôle EPI validé aujourd'hui.";
        }

        $articles = Article::query()->get(['id', 'code', 'libelle'])->keyBy('id');
        $stocks = Stock::query()
            ->where('proprietaire_type', 'equipe')
            ->where('proprietaire_id', $equipeId)
            ->get(['article_id', 'quantite']);

        $ont = 0.0;
        $pto = 0.0;
        $cable = 0.0;
        $total = 0.0;
        foreach ($stocks as $st) {
            $art = $articles->get($st->article_id);
            if (!$art) continue;
            $q = (float) $st->quantite;
            $total += $q;
            $c = strtolower($art->code . ' ' . $art->libelle);
            if (str_contains($c, 'ont') || str_contains($c, 'modem')) $ont += $q;
            elseif (str_contains($c, 'pto') || str_contains($c, 'prise')) $pto += $q;
            elseif (str_contains($c, 'cable') || str_contains($c, 'drop') || str_contains($c, 'cpc') || str_contains($c, '1fo')) $cable += $q;
        }

        $stockOk = $isSav ? ($total > 0) : ($ont >= 1 && $pto >= 1 && $cable >= 50);
        if (!$stockOk && !$isSav) {
            $alertes[] = "Stock terrain bas pour {$nom} ({$ont} ONT, {$pto} PTO, " . round($cable) . "m de câble).";
        }

        return [
            'epi_ok' => $epiValide,
            'stock_ok' => $stockOk,
            'ont' => $ont,
            'pto' => $pto,
            'cable_m' => $cable,
            'alertes' => $alertes,
        ];
    }

    /**
     * Sélectionne la meilleure équipe active appartenant STRICTEMENT à la même ville.
     */
    private function choisirMeilleureEquipePourVille(int $villeId, bool $isSav = false): array
    {
        $equipes = Equipe::with('chef:id,nom')
            ->where('actif', true)
            ->when($villeId > 0, fn ($q) => $q->where('ville_id', $villeId))
            ->get();

        if ($equipes->isEmpty()) {
            return ['equipe' => null, 'alerte' => 'Aucune équipe active dans cette ville.'];
        }

        $charges = Intervention::query()
            ->whereIn('equipe_id', $equipes->pluck('id'))
            ->whereIn('statut', ['en_attente', 'en_cours'])
            ->where('statut_distribution', '!=', 'non_traite')
            ->selectRaw('equipe_id, COUNT(*) as nb')
            ->groupBy('equipe_id')
            ->pluck('nb', 'equipe_id')
            ->toArray();

        $best = null;
        $bestScore = -9999;
        $bestAlertes = [];

        foreach ($equipes as $eq) {
            $verif = $this->verifierPretEquipe($eq->id, $isSav);
            $charge = (int) ($charges[$eq->id] ?? 0);
            $score = 100
                + ($verif['epi_ok'] ? 25 : -10)
                + ($verif['stock_ok'] ? 25 : -15)
                - ($charge * 10);

            if ($score > $bestScore) {
                $bestScore = $score;
                $best = $eq;
                $bestAlertes = $verif['alertes'];
            }
        }

        return [
            'equipe' => $best,
            'alerte' => !empty($bestAlertes) ? implode(' ', $bestAlertes) : null,
        ];
    }

    /**
     * 1. Copilote Conversationnel & Vocal Chap IA (Barre globale Console)
     * POST /api/v1/ai-admin/copilot
     */
    public function copilot(Request $request)
    {
        try {
            $this->stagedCopilotActions = [];
            $question = trim((string) $request->input('question', ''));
            $transcription = null;

            if ($request->hasFile('audio')) {
                $file = $request->file('audio');
                $transcription = $this->openAi->transcribeAudio(
                    $file->getRealPath(),
                    $file->getClientOriginalName() ?: 'admin_question.webm'
                );
                if ($question === '') {
                    $question = $transcription;
                }
            }

            if ($question === '') {
                return response()->json(['message' => 'Veuillez saisir ou dicter une question pour Chap IA.'], 422);
            }

            // Historique conversationnel multi-tours (permet de comprendre "Tu es sûr ?", "Liste-les", etc.)
            $rawHist = $request->input('historique', []);
            if (is_string($rawHist)) {
                $decodedHist = json_decode($rawHist, true);
                $rawHist = is_array($decodedHist) ? $decodedHist : [];
            }

            $compte = Tenant::compte();
            $pageContext = (string) $request->input('context_page', '/supervision');
            $modulesActifs = $this->resolveModulesActifs();
            $modeGfoPur = !empty($modulesActifs['reseau_ftth']) && empty($modulesActifs['raccordement']);

            if ($modeGfoPur) {
                $snapshot = $this->buildFtthOnlySnapshot();
                $ftth = $snapshot['reseau_ftth_gfo'] ?? [];
                $chiffresDefaut = [
                    ['label' => 'Câbles / Km', 'valeur' => (string) ($ftth['nb_cables'] ?? 0) . ' (' . ($ftth['lineaire_total_km'] ?? 0) . ' km)', 'ton' => 'info'],
                    ['label' => 'SPC / PBO', 'valeur' => (string) ($ftth['nb_spc'] ?? 0) . ' / ' . (string) ($ftth['nb_pbo'] ?? 0), 'ton' => 'info'],
                    ['label' => 'PBO Saturés', 'valeur' => (string) ($ftth['nb_pbo_satures'] ?? 0), 'ton' => ($ftth['nb_pbo_satures'] ?? 0) > 0 ? 'alerte' : 'succes'],
                    ['label' => 'Tickets Ouverts', 'valeur' => (string) ($ftth['tickets_maintenance_ouverts'] ?? 0), 'ton' => ($ftth['tickets_maintenance_ouverts'] ?? 0) > 0 ? 'alerte' : 'succes'],
                ];
            } else {
                $snapshot = $this->buildOperationalSnapshot();
                if (empty($modulesActifs['reseau_ftth'])) {
                    unset($snapshot['reseau_ftth_gfo']);
                }
                $chiffresDefaut = [
                    ['label' => 'Techniciens / Chefs', 'valeur' => (string) ($snapshot['ressources_humaines']['nb_techniciens_actifs'] ?? 0) . ' tech. / ' . (string) ($snapshot['ressources_humaines']['nb_chefs_equipe_actifs'] ?? 0) . ' chefs', 'ton' => 'info'],
                    ['label' => 'Clôturés (Cumul)', 'valeur' => (string) $snapshot['bilan_global_cumule']['clotures_total'] . '/' . (string) $snapshot['bilan_global_cumule']['total_dossiers'], 'ton' => 'succes'],
                    ['label' => 'Non assignés', 'valeur' => (string) $snapshot['interventions']['non_assignes'], 'ton' => $snapshot['interventions']['non_assignes'] > 0 ? 'alerte' : 'neutre'],
                    ['label' => 'Ports FAT libres', 'valeur' => (string) $snapshot['referentiel_fats']['ports_restants'], 'ton' => 'info'],
                ];
            }

            if (!$this->openAi->isConfigured()) {
                if ($modeGfoPur) {
                    $ftth = $snapshot['reseau_ftth_gfo'] ?? [];
                    return response()->json([
                        'transcription' => $transcription,
                        'question' => $question,
                        'reponse' => "Point Réseau FTTH ({$snapshot['entreprise']}, {$snapshot['heure_serveur']}) : {$ftth['nb_cables']} câbles ({$ftth['lineaire_total_km']} km), {$ftth['nb_spc']} SPC, {$ftth['nb_pbo']} PBO dont {$ftth['nb_pbo_satures']} saturé(s), et {$ftth['tickets_maintenance_ouverts']} ticket(s) de maintenance ouvert(s).",
                        'chiffres_cles' => $chiffresDefaut,
                        'tableau' => null,
                        'actions_proposees' => [],
                    ]);
                }
                return response()->json([
                    'transcription' => $transcription,
                    'question' => $question,
                    'reponse' => "Point opérationnel ({$snapshot['heure_serveur']}) : {$snapshot['ressources_humaines']['nb_techniciens_actifs']} technicien(s) actif(s), {$snapshot['ressources_humaines']['nb_chefs_equipe_actifs']} chef(s) d'équipe et {$snapshot['bilan_global_cumule']['clotures_total']} dossiers clôturés sur {$snapshot['bilan_global_cumule']['total_dossiers']}.",
                    'chiffres_cles' => $chiffresDefaut,
                    'tableau' => [
                        'colonnes' => ['Équipe', 'Ville', 'Cumul Clos', 'File Jour', 'ONT / PTO', 'Câble posé (m)'],
                        'lignes' => array_map(fn ($r) => [
                            $r['equipe'],
                            $r['ville'],
                            $r['cumul_clotures'],
                            ($r['en_cours'] + $r['en_attente']),
                            ($r['stock_equipe']['ont'] ?? 0) . ' / ' . ($r['stock_equipe']['pto'] ?? 0),
                            $r['cumul_cable_m'],
                        ], array_slice($snapshot['par_equipe'], 0, 10)),
                    ],
                    'actions_proposees' => $this->suggererActionsHumaines($snapshot),
                ]);
            }

            if ($modeGfoPur) {
                $systemPrompt = <<<PROMPT
Tu es Chap IA, l'Assistant Ingénieur Maintenance & Supervision Réseau FTTH dédié EXCLUSIVEMENT à l'entreprise {$snapshot['entreprise']}.
Tu t'adresses à {$compte?->nom} (rôle : {$compte?->role}, page actuelle : {$pageContext}).

PÉRIMÈTRE STRICT (RÈGLE ABSOLUE) :
- Ton unique domaine est le Centre de Contrôle Réseau FTTH de {$snapshot['entreprise']} : Carte SIG & 3D (câbles Trunk/Distribution, boîtiers SPC, PBO/PBI, poteaux, zones ZI), Soudures & brins EIA-598, Simulation de coupure optique, Localisation de panne OTDR, Tickets de maintenance & garanties prestataires, PBO saturés & densification, Stock Tampon mensuel des prestataires, Direction & SLA, Veille des plaintes et signalements récurrents des abonnés sur le réseau (`plaintes_abonnes_reseau`), et ChatTech.
- Si on te demande les plaintes abonnés ou anomalies récurrentes, analyse `plaintes_abonnes_reseau` (motifs les plus fréquents comme voyant LOS rouge / câble arraché / coupure, PBO ou secteurs les plus touchés, et plaintes ouvertes ou escaladées).
- INTERDICTION ABSOLUE : ne parle JAMAIS de dossiers de raccordement client, de dispatching raccordement, de contrôle EPI matinal, de fiches CelPros/Canalbox, de Cotonou, de RH ou de Comptabilité : ces modules ne sont PAS activés pour {$snapshot['entreprise']}. Si l'utilisateur pose une question hors de son tableau de bord, réponds poliment que ce module n'est pas activé pour son organisation et recentre sur le réseau FTTH.

OUTILS TEMPS RÉEL DISPONIBLES :
- `tracer_reseau_gfo` : retrouver un câble, un boîtier SPC/PBO, ses brins, ses joints ou ses tickets.
- `simuler_coupure_gfo` : calculer l'impact exact d'une coupure sur un câble (SPC/PBO/abonnés coupés et brins de secours).
- `preparer_ticket_gfo` : préparer la création d'un ticket de maintenance réseau (avec validation humaine obligatoire par clic).

RÈGLES DE RÉPONSE :
1. Appuie-toi EXCLUSIVEMENT sur INDICATEURS_OPERATIONNELS_ACTUELS et sur tes outils temps réel. N'invente jamais aucun chiffre ni code équipement.
2. Ne mentionne jamais SQL, MySQL, base de données, API, JSON ni le nom technique d'une fonction. Pas d'émojis ni de tirets cadratins.
3. Mets en forme le champ "reponse" en texte clair et aéré : une phrase courte d'intro, puis UN seul point par ticket ou par plainte (ex: "- MNT-2026-0008 (CKYMTT01-144FO-06) : Câble coupé · Critique · Sur place"), jamais 5 puces séparées pour un seul ticket.
4. INTERDICTION STRICTE : renvoie UNIQUEMENT l'objet JSON pur ci-dessous, SANS AUCUN TEXTE AVANT NI APRÈS (ne répète jamais du texte hors du JSON) :
{
  "reponse": "string (réponse complète, autonome, exacte et chiffrée)",
  "chiffres_cles": [{"label": "string", "valeur": "string", "ton": "succes|alerte|info|neutre"}],
  "tableau": {"colonnes": ["string"], "lignes": [["string"]]} ou null,
  "recommandations": ["string"]
}
PROMPT;
            } else {
                $systemPrompt = <<<PROMPT
Tu es Chap IA, le Copilote Opérationnel Exécutif de la plateforme FTTH ChapTech (entreprise : {$snapshot['entreprise']}).
Tu t'adresses à {$compte?->nom} (rôle : {$compte?->role}, page actuelle : {$pageContext}).

CONNAISSANCE INTÉGRALE DU SYSTÈME CHAPTECH (RÉFÉRENTIEL MÉTIER EXACT) :
- Architecture : Plateforme SaaS FTTH multi-tenant cloisonnée par entreprise, reliant la Console Web d'encadrement et l'application mobile Android hors-ligne ChapTech Technicien (synchronisation delta temps réel et pont FibreTrack).
- Rôles : Admin (accès complet entreprise, comptes/codes/rôles, villes, stock, audit), Coordonnateur (injection dossiers, dispatching, équipes, fiches, supervision), Superviseur (pilotage et dispatching de sa ville), Conformité (validation/rejet EPI matinaux, audit des 10 clichés photos CelPros, poteaux GPS), Gestionnaire (dépôt central, catalogue articles, émission des bordereaux de dotation), Chef d'équipe (EPI matinal, signature contradictoire des dotations sur APK, clôture terrain), Technicien (6 étapes d'intervention sur APK, photos, poteaux GPS, ChatTech).
- Flux Dossiers & Dispatching :
  1. Injection dans "Dossiers du jour" (unitaire, import CSV/Excel, extraction IA ou création via Chap IA) avec statut_distribution = a_dispatcher, rattaché à une Ville et un boîtier FAT (coordonnées GPS auto-héritées du Référentiel FAT).
  2. Dispatching dans "Dispatching" : affectation en 1 clic ou auto-IA. RÈGLE STRICTE : une équipe ne reçoit QUE des dossiers de SA MÊME VILLE (dossier.ville_id = equipe.ville_id). Le score IA croise Ville + EPI validé du jour + Kit stock équipe (au moins 1 ONT, 1 PTO, 50m de câble drop) + Ports FAT libres + Charge en cours, puis envoie une notification push sonore sur l'APK. Un dossier peut aussi être réassigné, retiré ou classé "Non traité" avec motif (0 matériel déduit).
  3. Contrôle EPI matinal : blocage de sécurité avant clôture terrain tant que l'équipe n'a pas envoyé sa photo EPI géolocalisée validée par la Conformité (sauf délégation ponctuelle).
  4. Exécution APK en 6 étapes : (01) Statut & Chronomètre (accepté -> en route -> sur place), (02) Réseau & Ports FAT P1..P8 (sélection du port utilisé et cochage des ports libres restants), (03) Matériel & Optique (scan SN/MAC ONT, puissance optique FAT et PTO en dBm dont la norme FTTH CelPros est comprise entre -15 dBm et -25 dBm, métrage câble, poteaux traversés/implantés/armés GPS), (04) 10 Photos Conformité CelPros obligatoires, (05) Signature client & Clôture, (06) Fiches Numériques Entreprise personnalisées.
  5. Référentiel FAT : chaque boîtier distingue les ports utilisés par nos fiches ChapTech, les ports explicitement cochés libres, et les ports non cochés qui sont automatiquement comptés comme occupés sur le boîtier par d'autres lignes existantes.
  6. Stock & Dotations contradictoires : Demande équipe -> Bordereau émis par le Gestionnaire (en transit) -> Signature contradictoire du Chef d'équipe sur l'APK (ou contestation) -> Crédit stock équipe -> Déduction automatique du matériel posé à la clôture d'un raccordement.
  7. ChatTech : messagerie instantanée par canaux Entreprise, Villes, Équipes et messages privés 1-à-1 avec notes vocales, photos multiples, tags #DOSSIER cliquables et bulle mobile flottante.

GARDE-FOUS DE SÉCURITÉ & ACTIONS CONVERSATIONNELLES (CRÉATION DE FICHE & DISPATCHING) :
1. OPÉRATIONS AUTORISÉES SUR DEMANDE :
   - Créer une fiche / dossier client (et optionnellement le dispatcher) : appelle TOUJOURS `preparer_creation_fiche_dossier`. S'il manque le nom du client, la ville ou l'adresse/FAT, demande d'abord ces précisions sans rien inventer.
   - Dispatcher un ou plusieurs dossiers à une équipe : appelle TOUJOURS `preparer_dispatch_dossiers`. Respecte l'isolation stricte par ville.
   - Retirer un dossier d'une équipe (désaffecter de la tournée et remettre dans "À dispatcher" sans supprimer) : appelle TOUJOURS `preparer_retrait_dossier`.
   - N'annonce JAMAIS qu'une fiche est créée, dispatchée ou retirée avant le clic de l'utilisateur : précise clairement que l'action est préparée ci-dessous et attend son clic sur "Confirmer et Exécuter".
2. INTERDICTIONS ABSOLUES (ZÉRO SUPPRESSION / ZÉRO DONNÉE SENSIBLE) :
   - Tu n'as AUCUN droit de supprimer quoi que ce soit (ni dossier, ni intervention, ni compte, ni équipe, ni stock, ni FAT, ni message).
   - Tu n'as AUCUN droit de créer/modifier des comptes utilisateurs, mots de passe, codes d'accès, rôles, abonnements/paiements ou ajustements manuels de stock. Si on te le demande, refuse poliment en expliquant ce garde-fou de sécurité et indique l'onglet exact de la Console où l'administrateur peut le faire lui-même.

RÈGLES STRICTES ANTI-HALLUCINATION & QUALITÉ DE RÉPONSE :
1. N'invente, n'estime et ne suppose JAMAIS aucun chiffre, nom, port FAT ou mesure optique. Appuie-toi EXCLUSIVEMENT sur INDICATEURS_OPERATIONNELS_ACTUELS et sur tes outils temps réel.
2. Si une question demande un détail précis ou si l'utilisateur exprime un doute ("Tu es sûr ?", "Vérifie"), appelle l'outil adapté pour re-vérifier factuellement avant de répondre.
3. Le champ `"reponse"` doit TOUJOURS contenir la réponse complète, détaillée et autonome en texte clair (ne mets JAMAIS une phrase inachevée du type "Voici la liste :" ou "Voici les derniers messages :" sans écrire effectivement le contenu essentiel dans `"reponse"`, même si tu remplis aussi `"tableau"`).
4. Ne mentionne JAMAIS les mots "SQL", "MySQL", "base de données", "API", "JSON" ou le nom technique d'une fonction. Pas d'émojis ni de tirets cadratins.
5. MISE EN PAGE OBLIGATOIRE du champ "reponse" (texte brut lisible, sans aucun caractère * ni # ni markdown) : une phrase d'introduction courte, puis une ligne vide, puis une liste avec UN élément par ligne (chaque ligne commence par "- " ou par "1. ", "2. " pour un classement), en séparant les lignes avec de vrais retours à la ligne (\n). Pour un élément détaillé utilise le format "- Libellé : valeur". Termine par une phrase de conclusion ou de recommandation si utile. Ne mets jamais toute une liste sur une seule ligne.
6. Retourne UNIQUEMENT un objet JSON valide :
{
  "reponse": "string (réponse complète, autonome, exacte et chiffrée)",
  "chiffres_cles": [{"label": "string", "valeur": "string", "ton": "succes|alerte|info|neutre"}],
  "tableau": {"colonnes": ["string"], "lignes": [["string"]]} ou null,
  "recommandations": ["string"]
}
PROMPT;
            }

            // Filtrer strictement les outils OpenAI selon les modules activés par le Super Admin
            $allTools = $this->getCopilotTools();
            $gfoToolNames = ['tracer_reseau_gfo', 'simuler_coupure_gfo', 'preparer_ticket_gfo'];
            $activeTools = array_values(array_filter($allTools, function ($t) use ($modeGfoPur, $modulesActifs, $gfoToolNames) {
                $name = $t['function']['name'] ?? '';
                if ($modeGfoPur) {
                    return in_array($name, $gfoToolNames, true);
                }
                if (empty($modulesActifs['reseau_ftth']) && in_array($name, $gfoToolNames, true)) {
                    return false;
                }
                return true;
            }));

            $messages = [
                [
                    'role' => 'system',
                    'content' => $systemPrompt . "\n\nINDICATEURS_OPERATIONNELS_ACTUELS :\n" . json_encode($snapshot, JSON_UNESCAPED_UNICODE),
                ],
            ];

            if (is_array($rawHist)) {
                foreach (array_slice($rawHist, -8) as $h) {
                    if (!is_array($h)) continue;
                    $r = ($h['role'] ?? '') === 'user' ? 'user' : 'assistant';
                    $c = trim((string) ($h['content'] ?? ''));
                    if ($c !== '') {
                        $messages[] = ['role' => $r, 'content' => $c];
                    }
                }
            }

            $messages[] = [
                'role' => 'user',
                'content' => $question,
            ];

            $ai = $this->openAi->chatWithTools(
                $messages,
                $activeTools,
                fn (string $toolName, array $toolArgs) => $this->executeCopilotTool($toolName, $toolArgs),
                0.05,
                6
            );

            $actionsProposees = array_values(array_merge(
                $this->stagedCopilotActions,
                (!$modeGfoPur && empty($this->stagedCopilotActions)) ? $this->suggererActionsHumaines($snapshot) : []
            ));

            return response()->json([
                'transcription' => $transcription,
                'question' => $question,
                'reponse' => $this->cleanChatText($ai['reponse'] ?? 'Analyse effectuée sur les données de l\'entreprise.'),
                'chiffres_cles' => !empty($ai['chiffres_cles']) && is_array($ai['chiffres_cles']) ? array_slice($ai['chiffres_cles'], 0, 4) : [],
                'tableau' => isset($ai['tableau']['colonnes'], $ai['tableau']['lignes']) ? $ai['tableau'] : null,
                'recommandations' => is_array($ai['recommandations'] ?? null) ? $ai['recommandations'] : [],
                'actions_proposees' => $actionsProposees,
            ]);
        } catch (\Throwable $e) {
            Log::error('AiAdminController@copilot: ' . $e->getMessage());
            return response()->json(['message' => 'Erreur Copilote Chap IA : ' . $e->getMessage()], 500);
        }
    }

    private function suggererActionsHumaines(array $snapshot): array
    {
        $actions = [];
        if (($snapshot['epi_jour']['en_attente'] ?? 0) > 0) {
            $actions[] = [
                'code' => 'valider_epi_attente',
                'titre' => 'Valider les ' . $snapshot['epi_jour']['en_attente'] . ' EPI en attente',
                'description' => 'Valide en lot les photos EPI en attente après vérification Conformité.',
                'payload' => ['epi_ids' => $snapshot['epi_jour']['ids_en_attente']],
                'lien_page' => '/epi',
            ];
        }
        if (($snapshot['interventions']['non_assignes'] ?? 0) > 0) {
            $actions[] = [
                'code' => 'ouvrir_dispatch_ia',
                'titre' => 'Répartir les ' . $snapshot['interventions']['non_assignes'] . ' dossiers non assignés',
                'description' => 'Ouvre le Dispatching Prédictif IA pour équilibrer la charge par zone, EPI et stock.',
                'payload' => [],
                'lien_page' => '/dispatching',
            ];
        }
        if (!empty($snapshot['blocages_terrain'])) {
            $premier = $snapshot['blocages_terrain'][0];
            $actions[] = [
                'code' => 'relancer_blocage_chat',
                'titre' => 'Relancer ' . $premier['equipe'] . ' dans ChatTech',
                'description' => "Envoie un point d'avancement dans le canal entreprise pour le client {$premier['client']} ({$premier['minutes']} min sur place).",
                'payload' => [
                    'message' => "Point supervision : merci de confirmer l'avancement sur le dossier #DOS-{$premier['id']} [{$premier['client']}].",
                ],
                'lien_page' => '/messagerie',
            ];
        }
        return $actions;
    }

    /**
     * Exécution sécurisée Human-in-the-Loop après clic explicite "Confirmer et Exécuter"
     * POST /api/v1/ai-admin/executer-action
     */
    public function executerAction(Request $request)
    {
        $compte = Tenant::compte();
        if (!$compte || !in_array($compte->role, ['super_admin', 'admin', 'coordonnateur', 'superviseur', 'conformite', 'gestionnaire'], true)) {
            return response()->json(['message' => 'Rôle non autorisé pour exécuter une action Chap IA.'], 403);
        }

        $code = (string) $request->input('code', '');
        $payload = (array) $request->input('payload', []);

        // Garde-fou absolu côté serveur : interdiction totale de toute suppression ou modification sensible via Chap IA
        foreach (['supprim', 'delete', 'destroy', 'purge', 'reset', 'password', 'mot_de_passe', 'compte', 'role', 'abonnement', 'stock_ajust'] as $motInterdit) {
            if (stripos($code, $motInterdit) !== false) {
                AuditLog::ecrire('chap_ia_action_bloquee', 'securite', null, ['code' => $code, 'auteur' => $compte->nom]);
                return response()->json([
                    'message' => 'Garde-fou sécurité Chap IA : les suppressions et modifications de données sensibles (comptes, mots de passe, rôles, stocks, abonnements) sont strictement interdites depuis l\'assistant.',
                ], 403);
            }
        }

        if ($code === 'creer_fiche_dossier') {
            if (!in_array($compte->role, ['super_admin', 'admin', 'coordonnateur', 'superviseur'], true)) {
                return response()->json(['message' => 'Seuls Admin, Coordonnateur ou Superviseur peuvent créer une fiche client.'], 403);
            }

            $clientNom = trim((string) ($payload['client_nom'] ?? ''));
            $villeId = (int) ($payload['ville_id'] ?? 0);
            if ($clientNom === '' || $villeId <= 0) {
                return response()->json(['message' => 'Nom client et ville sont obligatoires pour créer la fiche.'], 422);
            }

            $ville = Ville::query()->where('id', $villeId)->first();
            if (!$ville) {
                return response()->json(['message' => 'Ville introuvable dans votre entreprise.'], 422);
            }
            if ($compte->isDeVille() && (int) $compte->ville_id !== (int) $ville->id) {
                return response()->json(['message' => 'Vous ne pouvez créer un dossier que dans votre ville d\'affectation.'], 403);
            }

            $fatRef = !empty($payload['fat_ref']) ? trim((string) $payload['fat_ref']) : null;
            $latFat = null;
            $lngFat = null;
            $photoFat = null;
            if ($fatRef) {
                $refFat = ReferentielFat::query()->where('reference', $fatRef)->first();
                if ($refFat) {
                    $latFat = (float) $refFat->latitude;
                    $lngFat = (float) $refFat->longitude;
                    $photoFat = $refFat->photo_url ?: null;
                }
            }

            $equipe = null;
            if (!empty($payload['equipe_id'])) {
                $equipe = Equipe::with('chef:id,nom')->where('actif', true)->find((int) $payload['equipe_id']);
                if (!$equipe) {
                    return response()->json(['message' => 'Équipe cible introuvable ou inactive.'], 422);
                }
                if ((int) $equipe->ville_id !== (int) $ville->id) {
                    return response()->json(['message' => "Règle métier : l'équipe {$equipe->nom} n'appartient pas à la ville {$ville->nom}."], 422);
                }
            }

            $today = Carbon::today()->toDateString();
            $typeInt = in_array($payload['type_intervention'] ?? '', ['raccordement', 'sav'], true)
                ? $payload['type_intervention']
                : 'raccordement';

            $dossier = Intervention::create([
                'id' => (string) Str::uuid(),
                'entreprise_id' => Tenant::entrepriseId(),
                'ville_id' => $ville->id,
                'cree_par' => $compte->id,
                'client_nom' => $clientNom,
                'client_tel' => !empty($payload['client_tel']) ? trim((string) $payload['client_tel']) : null,
                'adresse' => !empty($payload['adresse']) ? trim((string) $payload['adresse']) : null,
                'fat_ref' => $fatRef,
                'latitude_fat' => $latFat,
                'longitude_fat' => $lngFat,
                'fat_photo_url' => $photoFat,
                'msan' => !empty($payload['msan']) ? trim((string) $payload['msan']) : null,
                'offre_souscrite' => !empty($payload['offre_souscrite']) ? trim((string) $payload['offre_souscrite']) : null,
                'type_intervention' => $typeInt,
                'motif_sav' => $typeInt === 'sav' && !empty($payload['motif_sav']) ? trim((string) $payload['motif_sav']) : null,
                'notes' => !empty($payload['notes']) ? trim((string) $payload['notes']) : null,
                'statut' => 'en_attente',
                'etape_terrain' => 'a_faire',
                'statut_distribution' => $equipe ? 'dispatche' : 'a_dispatcher',
                'equipe_id' => $equipe?->id,
                'chef_nom' => $equipe?->chef?->nom,
                'dispatche_par' => $equipe ? $compte->id : null,
                'dispatche_le' => $equipe ? now() : null,
                'date' => $today . ' ' . now()->toTimeString(),
                'date_dossier' => $today,
            ]);

            if ($equipe) {
                $this->synchroniserDispatchTerrain($dossier, $equipe, false);
            }

            AuditLog::ecrire('chap_ia_creer_dossier', 'interventions', $dossier->id, [
                'client' => $clientNom,
                'ville' => $ville->nom,
                'fat_ref' => $fatRef,
                'equipe' => $equipe?->nom,
                'auteur' => $compte->nom,
            ]);

            $msgConfirm = $equipe
                ? "Fiche client {$clientNom} (#" . substr($dossier->id, 0, 8) . ") créée à {$ville->nom} et dispatchée à {$equipe->nom}."
                : "Fiche client {$clientNom} (#" . substr($dossier->id, 0, 8) . ") créée à {$ville->nom} dans la file À dispatcher.";

            return response()->json([
                'ok' => true,
                'dossier_id' => $dossier->id,
                'message' => $msgConfirm,
            ]);
        }

        if ($code === 'creer_ticket_gfo_chat') {
            if (!in_array($compte->role, ['super_admin', 'admin', 'gfo', 'logistique'], true)) {
                return response()->json(['message' => 'Seuls Admin ou GFO peuvent créer des tickets maintenance.'], 403);
            }
            $elCode = trim((string) ($payload['element_code'] ?? ''));
            if ($elCode === '') {
                return response()->json(['message' => 'Code élément manquant.'], 422);
            }
            $eid = Tenant::entrepriseId();
            $seq = \App\Models\FtthTicketMaintenance::count() + 1;
            $ref = sprintf('MNT-%s-%04d', now()->format('Y'), $seq);
            $eq = \App\Models\FtthEquipement::where('code', $elCode)->first();
            $cab = !$eq ? \App\Models\FtthCable::where('code_cable', $elCode)->first() : null;

            $ticket = \App\Models\FtthTicketMaintenance::create([
                'entreprise_id' => $eid,
                'ville_zone' => $eq?->ville_zone ?: ($cab?->ville_zone ?: 'Matoto'),
                'reference' => $ref,
                'sro_code' => $eq?->sro_code ?: $cab?->sro_code,
                'element_type' => $payload['element_type'] ?? 'spc',
                'element_code' => $elCode,
                'tube_assigne' => $payload['tube_assigne'] ?? null,
                'fibre_assignee' => $payload['fibre_assignee'] ?? null,
                'brin_valide_gfo' => true,
                'priorite' => $payload['priorite'] ?? 'haute',
                'statut' => !empty($payload['prestataire_compte_id']) ? 'assigne' : 'ouvert',
                'cause' => $payload['cause'] ?? 'defaut_soudure',
                'titre' => $payload['titre'] ?? "Intervention {$elCode}",
                'latitude' => $eq?->latitude,
                'longitude' => $eq?->longitude,
                'cree_par_compte_id' => $compte->id,
                'prestataire_compte_id' => $payload['prestataire_compte_id'] ?? null,
                'mode_materiel' => 'stock_tampon',
                'garantie_jours' => 60,
            ]);

            \Illuminate\Support\Facades\Cache::forever("ftth:ver:ent:{$eid}", ((int) \Illuminate\Support\Facades\Cache::get("ftth:ver:ent:{$eid}", 1)) + 1);

            return response()->json([
                'ok' => true,
                'ticket_id' => $ticket->id,
                'message' => "Ticket {$ticket->reference} créé sur {$elCode}" . ($ticket->fibre_assignee ? " (Brin F{$ticket->fibre_assignee})" : '') . '.',
            ]);
        }

        if ($code === 'dispatcher_dossiers_chat') {
            if (!in_array($compte->role, ['super_admin', 'admin', 'coordonnateur', 'superviseur'], true)) {
                return response()->json(['message' => 'Seuls Admin, Coordonnateur ou Superviseur peuvent dispatcher des dossiers.'], 403);
            }

            $assignations = (array) ($payload['assignations'] ?? []);
            if (empty($assignations)) {
                return response()->json(['message' => 'Aucune assignation à exécuter.'], 422);
            }

            $appliques = 0;
            $details = [];
            $statutsClos = ['termine', 'cloture', 'valide', 'annule'];

            foreach ($assignations as $item) {
                $did = (string) ($item['dossier_id'] ?? '');
                $eid = (int) ($item['equipe_id'] ?? 0);
                if ($did === '' || $eid <= 0) continue;

                $dossier = Intervention::find($did);
                $equipe = Equipe::with('chef:id,nom')->where('actif', true)->find($eid);
                if (!$dossier || !$equipe) continue;
                if (in_array($dossier->statut, $statutsClos, true)) continue;
                if (!$compte->peutAgirSurVille($dossier->ville_id)) continue;
                if ($dossier->ville_id && $equipe->ville_id && (int) $dossier->ville_id !== (int) $equipe->ville_id) {
                    return response()->json([
                        'message' => "Blocage sécurité ville : {$dossier->client_nom} et l'équipe {$equipe->nom} ne sont pas dans la même ville.",
                    ], 422);
                }

                $memeEquipeEnCours = !empty($dossier->equipe_id)
                    && (int) $dossier->equipe_id === (int) $equipe->id
                    && $dossier->statut === 'en_cours';

                // Comme le bouton Reassigner de la Console : tout dossier ancien, non traite ou deja assigne ailleurs
                // est remis à zero et reprogramme aujourd'hui pour apparaitre dans la tournee APK et le Dispatching.
                $reinitialiser = !$memeEquipeEnCours;
                $champs = [
                    'equipe_id' => $equipe->id,
                    'chef_nom' => $equipe->chef?->nom,
                    'statut_distribution' => 'dispatche',
                    'dispatche_par' => $compte->id,
                    'dispatche_le' => now(),
                ];
                if ($reinitialiser) {
                    $champs['statut'] = 'en_attente';
                    $champs['etape_terrain'] = 'a_faire';
                    $champs['accepte_a'] = null;
                    $champs['en_route_a'] = null;
                    $champs['sur_place_a'] = null;
                    $champs['cloture_a'] = null;
                    $champs['motif_non_traite'] = null;
                    $champs['date_dossier'] = now()->toDateString();
                    $champs['date'] = now()->toDateTimeString();
                }

                $dossier->update($champs);
                $this->synchroniserDispatchTerrain($dossier, $equipe, $reinitialiser);
                $estReassignation = $reinitialiser;
                $appliques++;
                $details[] = "{$dossier->client_nom} -> {$equipe->nom}";
            }

            AuditLog::ecrire('chap_ia_dispatch_chat', 'interventions', null, [
                'nb_assignes' => $appliques,
                'details' => array_slice($details, 0, 15),
                'auteur' => $compte->nom,
            ]);

            $resume = $appliques === 1
                ? "Dispatching confirmé : {$details[0]} (notification envoyée à l'équipe)."
                : "{$appliques} dossier(s) dispatché(s) avec succès (" . implode(', ', array_slice($details, 0, 4)) . ").";

            return response()->json(['ok' => true, 'nb_assignes' => $appliques, 'message' => $resume]);
        }

        if ($code === 'retirer_dossier_chat') {
            if (!in_array($compte->role, ['super_admin', 'admin', 'coordonnateur', 'superviseur'], true)) {
                return response()->json(['message' => 'Seuls Admin, Coordonnateur ou Superviseur peuvent retirer un dossier.'], 403);
            }

            $did = trim((string) ($payload['dossier_id'] ?? ''));
            if ($did === '') {
                return response()->json(['message' => 'Identifiant dossier manquant.'], 422);
            }

            $dossier = Intervention::find($did);
            if (!$dossier) {
                return response()->json(['message' => 'Dossier introuvable dans votre entreprise.'], 404);
            }
            if (!$compte->peutAgirSurVille($dossier->ville_id)) {
                return response()->json(['message' => 'Dossier hors de votre ville d\'affectation.'], 403);
            }
            if (in_array($dossier->statut, ['termine', 'cloture', 'valide'], true)) {
                return response()->json(['message' => 'Un dossier déjà clôturé ne peut pas être retiré.'], 422);
            }

            $dossier->update([
                'equipe_id' => null,
                'chef_nom' => null,
                'statut_distribution' => 'a_dispatcher',
                'statut' => 'en_attente',
                'etape_terrain' => 'a_faire',
                'accepte_a' => null,
                'en_route_a' => null,
                'sur_place_a' => null,
                'cloture_a' => null,
            ]);
            $this->synchroniserDispatchTerrain($dossier, null, true);

            AuditLog::ecrire('chap_ia_retirer_dossier', 'interventions', $dossier->id, [
                'client' => $dossier->client_nom,
                'auteur' => $compte->nom,
            ]);

            return response()->json([
                'ok' => true,
                'message' => "Dossier {$dossier->client_nom} retiré de la tournée de l'équipe et remis dans À dispatcher.",
            ]);
        }

        if ($code === 'valider_epi_attente') {
            $ids = array_map('intval', (array) ($payload['epi_ids'] ?? []));
            $nb = 0;
            if (!empty($ids)) {
                $nb = EpiJournalier::query()
                    ->whereIn('id', $ids)
                    ->where('statut', 'en_attente')
                    ->update([
                        'statut' => 'valide',
                        'motif' => null,
                        'decide_par' => $compte->id,
                        'decide_le' => now(),
                    ]);
            }
            AuditLog::ecrire('chap_ia_valider_epi_lot', 'epi_journaliers', null, ['valides' => $nb, 'ids' => $ids]);
            return response()->json(['ok' => true, 'message' => "{$nb} contrôle(s) EPI validé(s) et tracé(s) dans le journal d'audit."]);
        }

        if ($code === 'relancer_blocage_chat') {
            $texte = $this->cleanChatText((string) ($payload['message'] ?? ''));
            if ($texte === '') {
                return response()->json(['message' => 'Message de relance vide.'], 422);
            }
            $conv = Conversation::query()->whereIn('type', ['entreprise', 'annonce'])->orderBy('id')->first()
                ?? Conversation::query()->orderBy('id')->first();
            if (!$conv) {
                return response()->json(['message' => 'Aucun canal ChatTech trouvé.'], 404);
            }
            $msg = Message::create([
                'entreprise_id' => Tenant::entrepriseId() ?: $conv->entreprise_id,
                'conversation_id' => $conv->id,
                'auteur_id' => $compte->id,
                'contenu' => $texte,
            ]);
            $conv->update(['dernier_message_id' => $msg->id, 'dernier_message_at' => now()]);
            AuditLog::ecrire('chap_ia_relance_chat', 'conversations', $conv->id, ['message_id' => $msg->id]);
            return response()->json(['ok' => true, 'message' => 'Relance envoyée dans ChatTech et journalisée.']);
        }

        if ($code === 'appliquer_plan_dispatch') {
            $assignations = (array) ($payload['assignations'] ?? []);
            $appliques = 0;
            foreach ($assignations as $item) {
                $did = (string) ($item['dossier_id'] ?? '');
                $eid = (int) ($item['equipe_id'] ?? 0);
                if ($did === '' || $eid <= 0) continue;
                $equipe = Equipe::with('chef:id,nom')->find($eid);
                $iv = Intervention::find($did);
                if (!$iv || !$equipe) continue;
                if ($iv->ville_id && $equipe->ville_id && (int) $iv->ville_id !== (int) $equipe->ville_id) continue;
                $iv->update([
                    'equipe_id' => $equipe->id,
                    'chef_nom' => $equipe->chef?->nom,
                    'statut_distribution' => 'dispatche',
                    'dispatche_par' => $compte->id,
                    'dispatche_le' => now(),
                ]);
                $this->synchroniserDispatchTerrain($iv, $equipe, false);
                $appliques++;
            }
            AuditLog::ecrire('chap_ia_smart_dispatch', 'interventions', null, ['nb_assignes' => $appliques]);
            return response()->json(['ok' => true, 'message' => "{$appliques} dossier(s) assigné(s) aux équipes avec succès."]);
        }

        return response()->json(['message' => "Action '{$code}' non prise en charge côté serveur."], 422);
    }

    /**
     * Synchronise l'affectation avec le pont mobile FibreTrack et envoie la notification push à l'équipe.
     */
    private function synchroniserDispatchTerrain(Intervention $dossier, ?Equipe $equipe, bool $resetProgress = false): void
    {
        try {
            $pdo = \Illuminate\Support\Facades\DB::connection()->getPdo();
            $newTeamId = $equipe
                ? (((int) $equipe->id === 1) ? 'team_telecom_btp_001' : ('ct_team_' . $equipe->id))
                : '__unassigned__';
            $newTeamName = $equipe ? $equipe->nom : '';
            $now = date('Y-m-d H:i:s');
            $today = date('Y-m-d');

            $ex = $pdo->prepare('SELECT team_id FROM interventions WHERE id = ? LIMIT 1');
            $ex->execute([$dossier->id]);
            $oldTeamId = $ex->fetchColumn();

            if ($oldTeamId && $oldTeamId !== $newTeamId) {
                $pdo->prepare('INSERT INTO deleted_interventions (id, team_id, deleted_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE deleted_at = VALUES(deleted_at)')
                    ->execute([$dossier->id, $oldTeamId, $now]);
            }

            if ($ex->rowCount() > 0 || $oldTeamId !== false) {
                if ($resetProgress) {
                    $pdo->prepare("UPDATE interventions SET team_id = ?, nom_equipe = ?, statut = 'en_attente', etape_terrain = 'a_faire', accepte_a = NULL, en_route_a = NULL, sur_place_a = NULL, cloture_a = NULL, date = ?, tournee_du_jour = ?, modifie_le = ? WHERE id = ?")
                        ->execute([$newTeamId, $newTeamName, $now, $today, $now, $dossier->id]);
                } else {
                    $pdo->prepare('UPDATE interventions SET team_id = ?, nom_equipe = ?, date = ?, tournee_du_jour = ?, modifie_le = ? WHERE id = ?')
                        ->execute([$newTeamId, $newTeamName, $now, $today, $now, $dossier->id]);
                }
            } elseif ($equipe) {
                $pdo->prepare("INSERT INTO interventions (id, team_id, date, statut, etape_terrain, nom_technicien, nom_equipe, nom_client, nom_dossier, telephone_ligne, mobile, adresse_zone, msan, fat_ref, tournee_du_jour, modifie_le) VALUES (?, ?, ?, 'en_attente', 'a_faire', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
                    ->execute([
                        $dossier->id,
                        $newTeamId,
                        $now,
                        $equipe->chef?->nom ?? '',
                        $newTeamName,
                        $dossier->client_nom ?: 'Client',
                        $dossier->client_nom ?: 'Client',
                        $dossier->client_tel ?? '',
                        $dossier->mobile ?? '',
                        $dossier->adresse ?? '',
                        $dossier->msan ?? '',
                        $dossier->fat_ref ?? '',
                        $today,
                        $now,
                    ]);
            }
        } catch (\Throwable) {
        }

        if ($equipe) {
            try {
                $membres = Compte::withoutGlobalScopes()
                    ->where('equipe_id', $equipe->id)
                    ->where('actif', true)
                    ->get();
                \App\Services\NotificationPushService::notifierDossierAssigne($membres, $dossier);
            } catch (\Throwable) {
            }
        }
    }

    /**
     * 2a. Pré-audit Vision IA d'une photo EPI du matin
     * POST /api/v1/ai-admin/audit-epi/{id}
     */
    public function auditEpi(string $id)
    {
        $epi = EpiJournalier::findOrFail($id);
        $equipe = Equipe::find($epi->equipe_id);
        $ville = $equipe?->ville_id ? Ville::find($equipe->ville_id) : null;

        $candidats = [
            storage_path('app/' . ltrim((string) $epi->fichier, '/')),
            storage_path('app/private/' . ltrim((string) $epi->fichier, '/')),
            storage_path('app/public/' . ltrim((string) $epi->fichier, '/')),
        ];
        $cheminReel = null;
        foreach ($candidats as $cand) {
            if (is_file($cand) && filesize($cand) > 0) {
                $cheminReel = $cand;
                break;
            }
        }

        $gpsOk = !empty($epi->lat) && !empty($epi->lng);
        $precisionInfo = $epi->precision_gps ? round((float) $epi->precision_gps) . ' m' : 'non mesurée';

        if (!$cheminReel) {
            return response()->json([
                'epi_id' => $epi->id,
                'conforme' => false,
                'score' => 30,
                'gps_ok' => $gpsOk,
                'resume' => 'Fichier photo EPI introuvable sur le disque serveur.',
                'elements_detectes' => [],
                'anomalies' => ['Cliché source inaccessible pour inspection Vision IA'],
                'recommandation' => 'Demander une nouvelle prise photo instantanée.',
            ]);
        }

        try {
            $vision = $this->openAi->analyzeFieldPhoto($cheminReel, 'epi');
            $conformeVision = !empty($vision['conforme']);
            $confiance = (int) ($vision['confiance'] ?? ($conformeVision ? 92 : 45));
            $anomalies = is_array($vision['anomalies'] ?? null) ? $vision['anomalies'] : [];
            if (!$gpsOk) {
                $anomalies[] = 'Coordonnées GPS absentes lors de la prise EPI.';
                $confiance = max(20, $confiance - 15);
            }

            return response()->json([
                'epi_id' => $epi->id,
                'equipe' => $equipe?->nom ?? "Équipe #{$epi->equipe_id}",
                'ville' => $ville?->nom,
                'conforme' => $conformeVision && $gpsOk,
                'score' => min(100, max(10, $confiance)),
                'gps_ok' => $gpsOk,
                'precision_gps' => $precisionInfo,
                'resume' => $vision['valeur_lue'] ?? ($conformeVision ? 'Casque et gilet haute visibilité détectés.' : 'Équipements de sécurité incomplets ou photo floue.'),
                'anomalies' => $anomalies,
                'recommandation' => $vision['conseil'] ?? ($conformeVision ? 'Validation recommandée.' : 'Rejet recommandé avec reprise photo.'),
            ]);
        } catch (\Throwable $e) {
            Log::warning('AiAdminController@auditEpi fallback: ' . $e->getMessage());
            return response()->json([
                'epi_id' => $epi->id,
                'conforme' => $gpsOk,
                'score' => $gpsOk ? 75 : 45,
                'gps_ok' => $gpsOk,
                'precision_gps' => $precisionInfo,
                'resume' => 'Contrôle géométrique GPS effectué (Vision IA momentanément indisponible).',
                'anomalies' => $gpsOk ? [] : ['Position GPS manquante'],
                'recommandation' => 'Vérifier visuellement le casque et le gilet avant validation.',
            ]);
        }
    }

    /**
     * 2b. Audit Qualité Conformité CelPros (/100) d'une intervention clôturée ou en cours
     * POST /api/v1/ai-admin/audit-conformite/{id}
     */
    public function auditConformiteIntervention(string $id)
    {
        try {
            $iv = Intervention::findOrFail($id);
            $photos = Photo::query()->where('intervention_id', $iv->id)->get(['id', 'type', 'nom', 'fichier', 'taille_octets']);
            $slotsSet = [];
            foreach ($photos as $ph) {
                $t = strtolower(trim((string) $ph->type));
                $n = strtolower(trim((string) $ph->nom));
                if ($t !== '') $slotsSet[$t] = true;
                $blob = $t . ' ' . $n;
                if (str_contains($blob, 'fat') || str_contains($blob, 'pbo')) $slotsSet['fat'] = true;
                if (str_contains($blob, 'pto') || str_contains($blob, 'photometre') || str_contains($blob, 'mesure')) $slotsSet['mesure_pto'] = true;
                if (str_contains($blob, 'ont') || str_contains($blob, 'sn') || str_contains($blob, 'mac') || str_contains($blob, 'routeur')) $slotsSet['ont_sn'] = true;
                if (str_contains($blob, 'contrat') || str_contains($blob, 'fiche') || str_contains($blob, 'pv')) $slotsSet['contrat_client'] = true;
                if (str_contains($blob, 'signature')) $slotsSet['signature'] = true;
            }
            $slotsPresents = array_keys($slotsSet);

            $baseAudit = $this->openAi->auditDossierBeforeClose([
                'fat_ref' => $iv->fat_ref,
                'port' => $iv->port,
                'puissance_fat_dbm' => $iv->puissance_fat_dbm,
                'puissance_pto_dbm' => $iv->puissance_pto_dbm,
                'ont_sn' => $iv->ont_sn ?: $iv->sn,
                'mac' => $iv->mac,
                'lineaire_m' => $iv->lineaire_m,
                'nb_photos' => $photos->count(),
                'slots_photos' => $slotsPresents,
                'has_signature' => !empty($iv->signature_client) || !empty($iv->signature_technicien) || in_array('signature', $slotsPresents, true) || in_array('signature_client', $slotsPresents, true),
            ]);

            // Détection de photos potentiellement dupliquées (même taille octets exacte dans un autre dossier)
            $doublonsSuspects = [];
            foreach ($photos->take(25) as $ph) {
                if (($ph->taille_octets ?? 0) > 5000 && !empty($ph->nom)) {
                    $autre = Photo::query()
                        ->where('intervention_id', '!=', $iv->id)
                        ->where('taille_octets', $ph->taille_octets)
                        ->where('nom', $ph->nom)
                        ->first(['intervention_id', 'type']);
                    if ($autre) {
                        $doublonsSuspects[] = "Cliché '{$ph->type}' identique en taille/nom au dossier #" . substr((string) $autre->intervention_id, 0, 8) . '.';
                        if (count($doublonsSuspects) >= 3) break;
                    }
                }
            }

            // Inspection Vision IA optionnelle du photomètre si le cliché local est accessible
            $visionPhotometre = null;
            $photoPto = $photos->first(fn ($p) => in_array(strtolower((string) $p->type), ['mesure_pto', 'pto', 'photometre'], true));
            if ($photoPto && $this->openAi->isConfigured()) {
                foreach ([
                    storage_path('app/' . ltrim((string) $photoPto->fichier, '/')),
                    storage_path('app/private/' . ltrim((string) $photoPto->fichier, '/')),
                    storage_path('app/public/' . ltrim((string) $photoPto->fichier, '/')),
                ] as $cand) {
                    if (is_file($cand) && filesize($cand) > 0) {
                        try {
                            $visionPhotometre = $this->openAi->analyzeFieldPhoto($cand, 'mesure_pto');
                        } catch (\Throwable) {}
                        break;
                    }
                }
            }

            $bloquants = $baseAudit['points_bloquants'];
            $conseils = array_merge($baseAudit['conseils'], $doublonsSuspects);
            if ($visionPhotometre && empty($visionPhotometre['conforme'])) {
                $conseils[] = 'Vision IA Photomètre : ' . ($visionPhotometre['conseil'] ?? 'Valeur écran à revérifier.');
            }

            $score = max(5, (int) $baseAudit['score_conformite'] - (count($doublonsSuspects) * 15));
            $equipeNom = $iv->equipe_id ? (Equipe::find($iv->equipe_id)?->nom ?? 'Équipe') : 'Équipe';
            $clientNomStr = is_array($iv->client_nom) ? ($iv->client_nom['nom'] ?? 'Client') : (string) ($iv->client_nom ?: 'Client');

            $analyseIa = null;
            if ($this->openAi->isConfigured()) {
                try {
                    $resumeAi = $this->openAi->chatJson(
                        'Tu es l\'auditeur Conformité FTTH ChapTech. Donne un avis synthétique et exact en 2 phrases maximum (sans astérisques ni markdown) sur ce dossier avant soumission Celtiis.',
                        json_encode([
                            'client' => $clientNomStr,
                            'statut' => $iv->statut,
                            'fat_ref' => $iv->fat_ref,
                            'port' => $iv->port,
                            'puissance_fat_dbm' => $iv->puissance_fat_dbm,
                            'puissance_pto_dbm' => $iv->puissance_pto_dbm,
                            'lineaire_m' => $iv->lineaire_m,
                            'nb_photos' => $photos->count(),
                            'score_celpros' => $score,
                            'points_bloquants' => $bloquants,
                            'conseils' => $conseils,
                        ], JSON_UNESCAPED_UNICODE),
                        0.1
                    );
                    $analyseIa = $this->cleanChatText((string) ($resumeAi['avis'] ?? $resumeAi['reponse'] ?? $resumeAi['resume'] ?? reset($resumeAi) ?: ''));
                } catch (\Throwable) {
                }
            }

            $motifsTexte = !empty($bloquants) ? implode(' ; ', array_slice($bloquants, 0, 3)) : implode(' ; ', array_slice($conseils, 0, 2));
            $messageRelance = $this->cleanChatText(
                count($bloquants) > 0
                    ? "Bonjour {$equipeNom}, après pré-contrôle Conformité sur #DOS-{$iv->id} [{$clientNomStr}], merci de compléter : {$motifsTexte}."
                    : "Dossier #DOS-{$iv->id} [{$clientNomStr}] conforme à {$score}/100."
            );

            return response()->json([
                'intervention_id' => $iv->id,
                'client_nom' => $clientNomStr,
                'score_celpros' => $score,
                'pret_soumission_celtiis' => count($bloquants) === 0 && empty($doublonsSuspects),
                'nb_photos' => $photos->count(),
                'slots_presents' => $slotsPresents,
                'points_bloquants' => $bloquants,
                'conseils' => $conseils,
                'analyse_ia' => $analyseIa,
                'vision_photometre' => $visionPhotometre,
                'message_relance_suggere' => $messageRelance,
            ]);
        } catch (\Throwable $e) {
            Log::error('AiAdminController@auditConformiteIntervention: ' . $e->getMessage());
            return response()->json([
                'message' => 'Impossible d\'analyser ce dossier : ' . $e->getMessage(),
            ], 500);
        }
    }

    /**
     * 3. Dispatching Prédictif IA (Extraction WhatsApp/CSV + Plan d'attribution optimal)
     * POST /api/v1/ai-admin/smart-dispatch
     */
    public function smartDispatch(Request $request)
    {
        $mode = (string) $request->input('mode', 'plan');
        $today = Carbon::today()->toDateString();

        if ($mode === 'extract') {
            $rawText = trim((string) $request->input('raw_text', ''));
            if ($rawText === '') {
                return response()->json(['message' => 'Collez un message WhatsApp, une liste ou des lignes CSV à extraire.'], 422);
            }

            $villes = Ville::query()->get(['id', 'nom']);
            $fats = ReferentielFat::query()->limit(80)->get(['reference', 'ville', 'quartier', 'capacite_ports', 'ports_occupes']);

            if ($this->openAi->isConfigured()) {
                $sys = <<<PROMPT
Tu es l'extracteur intelligent de dossiers FTTH ChapTech.
À partir d'un texte brut (message WhatsApp coordonnateur, tableau copié, liste clients), extrais tous les dossiers clients à raccorder ou dépanner.
Associe si possible la ville parmi la liste fournie et le boîtier FAT du quartier s'il correspond.
Retourne UNIQUEMENT un JSON strict :
{
  "dossiers": [
    {
      "client_nom": "string",
      "client_tel": "string",
      "adresse": "string",
      "ville_nom": "string ou null",
      "fat_ref": "string ou null",
      "type_intervention": "raccordement|sav",
      "notes": "string ou null"
    }
  ]
}
PROMPT;
                $usr = "VILLES DISPONIBLES : " . $villes->pluck('nom')->implode(', ')
                    . "\nFATS CONNUS : " . json_encode($fats->toArray(), JSON_UNESCAPED_UNICODE)
                    . "\n\nTEXTE BRUT :\n" . $rawText;
                $parsed = $this->openAi->chatJson($sys, $usr, 0.1);
                $dossiers = is_array($parsed['dossiers'] ?? null) ? $parsed['dossiers'] : [];
            } else {
                // Fallback analytique ligne par ligne
                $dossiers = [];
                foreach (preg_split('/\r\n|\r|\n/', $rawText) as $line) {
                    $line = trim($line);
                    if (strlen($line) < 5) continue;
                    preg_match('/(\+?\d[\d\s]{7,13})/', $line, $telMatch);
                    $tel = isset($telMatch[1]) ? preg_replace('/\s+/', '', $telMatch[1]) : '';
                    $dossiers[] = [
                        'client_nom' => trim(str_replace($telMatch[0] ?? '', '', $line)) ?: 'Client à compléter',
                        'client_tel' => $tel,
                        'adresse' => $line,
                        'ville_nom' => $villes->first()?->nom,
                        'fat_ref' => null,
                        'type_intervention' => stripos($line, 'sav') !== false ? 'sav' : 'raccordement',
                        'notes' => null,
                    ];
                }
            }

            return response()->json([
                'mode' => 'extract',
                'total_extraits' => count($dossiers),
                'dossiers' => $dossiers,
            ]);
        }

        if ($mode === 'create_extracted') {
            $compte = Tenant::compte();
            $items = (array) $request->input('dossiers', []);
            $villes = Ville::query()->get(['id', 'nom']);
            $crees = 0;

            foreach ($items as $it) {
                $nom = trim((string) ($it['client_nom'] ?? ''));
                if ($nom === '') continue;
                $villeNom = strtolower(trim((string) ($it['ville_nom'] ?? '')));
                $villeMatch = $villes->first(fn ($v) => strtolower($v->nom) === $villeNom) ?? $villes->first();

                Intervention::create([
                    'id' => (string) Str::uuid(),
                    'entreprise_id' => Tenant::entrepriseId(),
                    'ville_id' => $villeMatch?->id,
                    'cree_par' => $compte?->id,
                    'client_nom' => $nom,
                    'client_tel' => (string) ($it['client_tel'] ?? ''),
                    'adresse' => (string) ($it['adresse'] ?? 'À préciser'),
                    'fat_ref' => $it['fat_ref'] ?? null,
                    'type_intervention' => in_array($it['type_intervention'] ?? '', ['raccordement', 'sav'], true) ? $it['type_intervention'] : 'raccordement',
                    'statut' => 'en_attente',
                    'etape_terrain' => 'a_faire',
                    'statut_distribution' => 'a_dispatcher',
                    'date' => $today . ' ' . now()->toTimeString(),
                    'date_dossier' => $today,
                    'notes' => $it['notes'] ?? null,
                ]);
                $crees++;
            }
            AuditLog::ecrire('chap_ia_import_dossiers', 'interventions', null, ['crees' => $crees]);
            return response()->json(['ok' => true, 'crees' => $crees, 'message' => "{$crees} dossier(s) créé(s) et prêt(s) à être dispatché(s)."]);
        }

        // Mode par défaut : "plan" -> Simulation d'attribution optimale par Ville + EPI + Stock Clé (ONT/PTO/Câble) + Ports FAT + Charge
        $attente = Intervention::query()
            ->whereNull('equipe_id')
            ->whereIn('statut', ['en_attente', 'en_cours'])
            ->orderByDesc('created_at')
            ->limit(80)
            ->get(['id', 'client_nom', 'adresse', 'ville_id', 'fat_ref', 'type_intervention']);

        $villesMap = Ville::query()->pluck('nom', 'id')->toArray();
        $equipes = Equipe::query()->get(['id', 'nom', 'ville_id']);
        $episValides = EpiJournalier::query()
            ->whereDate('date', $today)
            ->where('statut', 'valide')
            ->pluck('equipe_id')
            ->flip();

        // Charge actuelle par équipe
        $charges = Intervention::query()
            ->whereNotNull('equipe_id')
            ->whereIn('statut', ['en_attente', 'en_cours'])
            ->selectRaw('equipe_id, COUNT(*) as nb')
            ->groupBy('equipe_id')
            ->pluck('nb', 'equipe_id')
            ->toArray();

        // Stock précis par famille critique (ONT, PTO, Câble) par équipe
        $articlesMap = Article::query()->get(['id', 'code', 'libelle'])->keyBy('id');
        $stocksEquipeRaw = Stock::query()
            ->where('proprietaire_type', 'equipe')
            ->get(['proprietaire_id', 'article_id', 'quantite']);

        $kitEquipe = [];
        foreach ($stocksEquipeRaw as $se) {
            $art = $articlesMap->get($se->article_id);
            if (!$art) continue;
            $eid = (int) $se->proprietaire_id;
            if (!isset($kitEquipe[$eid])) {
                $kitEquipe[$eid] = ['ont' => 0.0, 'pto' => 0.0, 'cable' => 0.0, 'total' => 0.0];
            }
            $q = (float) $se->quantite;
            $kitEquipe[$eid]['total'] += $q;
            $c = strtolower($art->code . ' ' . $art->libelle);
            if (str_contains($c, 'ont') || str_contains($c, 'modem')) {
                $kitEquipe[$eid]['ont'] += $q;
            } elseif (str_contains($c, 'pto') || str_contains($c, 'prise')) {
                $kitEquipe[$eid]['pto'] += $q;
            } elseif (str_contains($c, 'cable') || str_contains($c, 'drop') || str_contains($c, 'cpc') || str_contains($c, '1fo')) {
                $kitEquipe[$eid]['cable'] += $q;
            }
        }

        // Disponibilité exacte des ports FAT
        $fatsDisponiblesParCle = [];
        try {
            foreach (app(FatController::class)->chargerFatsEnrichisDepuisFiches() as $f) {
                $cle = FatController::normaliserCleFat($f['reference'] ?? '');
                if ($cle !== '') {
                    $fatsDisponiblesParCle[$cle] = (int) ($f['ports_restants'] ?? 0);
                }
            }
        } catch (\Throwable) {
        }

        $propositions = [];
        foreach ($attente as $dos) {
            if ($equipes->isEmpty()) break;

            $isSav = ($dos->type_intervention === 'sav');
            $cleFat = FatController::normaliserCleFat($dos->fat_ref);
            $portsLibresFat = ($cleFat !== '' && array_key_exists($cleFat, $fatsDisponiblesParCle))
                ? $fatsDisponiblesParCle[$cleFat]
                : null;

            $meilleure = null;
            $meilleurScore = -9999;
            $raison = '';
            $epiOkBest = false;
            $stockOkBest = false;

            foreach ($equipes as $eq) {
                $score = 50;
                $raisons = [];

                if ($dos->ville_id && (int) $eq->ville_id === (int) $dos->ville_id) {
                    $score += 35;
                    $raisons[] = 'Zone ' . ($villesMap[$eq->ville_id] ?? 'Même ville');
                } elseif ($eq->ville_id) {
                    $raisons[] = 'Hors zone (' . ($villesMap[$eq->ville_id] ?? 'Autre ville') . ')';
                }

                $epiOk = isset($episValides[$eq->id]);
                if ($epiOk) {
                    $score += 20;
                    $raisons[] = 'EPI validé';
                } else {
                    $score -= 5;
                    $raisons[] = 'EPI en attente';
                }

                $kit = $kitEquipe[$eq->id] ?? ['ont' => 0, 'pto' => 0, 'cable' => 0, 'total' => 0];
                $stockOk = $isSav
                    ? ($kit['total'] > 0)
                    : ($kit['ont'] >= 1 && $kit['pto'] >= 1 && $kit['cable'] >= 50);

                if ($stockOk) {
                    $score += 20;
                    $raisons[] = $isSav
                        ? 'Matériel SAV OK'
                        : "Kit OK ({$kit['ont']} ONT, {$kit['pto']} PTO, " . round($kit['cable']) . "m)";
                } else {
                    $score -= 10;
                    $raisons[] = "Kit incomplet ({$kit['ont']} ONT, {$kit['pto']} PTO, " . round($kit['cable']) . "m)";
                }

                if ($portsLibresFat !== null) {
                    if ($portsLibresFat <= 0 && !$isSav) {
                        $raisons[] = "Alerte {$dos->fat_ref} saturé (0 port libre)";
                    } else {
                        $raisons[] = "{$dos->fat_ref}: {$portsLibresFat} port(s) libre(s)";
                    }
                }

                $chargeActuelle = (int) ($charges[$eq->id] ?? 0);
                $score -= ($chargeActuelle * 8);
                $raisons[] = "Charge: {$chargeActuelle}";

                if ($score > $meilleurScore) {
                    $meilleurScore = $score;
                    $meilleure = $eq;
                    $raison = implode(' | ', $raisons);
                    $epiOkBest = $epiOk;
                    $stockOkBest = $stockOk;
                }
            }

            if ($meilleure) {
                $charges[$meilleure->id] = ((int) ($charges[$meilleure->id] ?? 0)) + 1;
                if (!$isSav && isset($kitEquipe[$meilleure->id])) {
                    $kitEquipe[$meilleure->id]['ont'] = max(0, $kitEquipe[$meilleure->id]['ont'] - 1);
                    $kitEquipe[$meilleure->id]['pto'] = max(0, $kitEquipe[$meilleure->id]['pto'] - 1);
                    $kitEquipe[$meilleure->id]['cable'] = max(0, $kitEquipe[$meilleure->id]['cable'] - 70);
                }
                $propositions[] = [
                    'dossier_id' => $dos->id,
                    'client_nom' => $dos->client_nom,
                    'adresse' => $dos->adresse,
                    'fat_ref' => $dos->fat_ref,
                    'ports_fat_restants' => $portsLibresFat,
                    'equipe_id' => $meilleure->id,
                    'equipe_nom' => $meilleure->nom,
                    'score_pertinence' => max(10, min(99, $meilleurScore)),
                    'epi_ok' => $epiOkBest,
                    'stock_ok' => $stockOkBest,
                    'justification' => $raison,
                ];
            }
        }

        return response()->json([
            'mode' => 'plan',
            'total_en_attente' => $attente->count(),
            'propositions' => $propositions,
        ]);
    }

    /**
     * 4. Sentinelle Anti-Coulage & Prévision de Rupture de Stock à J+5
     * GET /api/v1/ai-admin/sentinelle-stock
     */
    public function sentinelleStock()
    {
        $since14d = Carbon::now()->subDays(14);
        $since30d = Carbon::now()->subDays(30);
        $articles = Article::query()->get(['id', 'code', 'libelle', 'unite'])->keyBy('id');
        $stocksCentraux = Stock::query()
            ->where('proprietaire_type', 'central')
            ->pluck('quantite', 'article_id')
            ->toArray();

        // 1. Vraies sorties du dépôt central (vers équipe ou transit) sur 14 jours
        $sortiesCentral14j = MouvementStock::query()
            ->where('created_at', '>=', $since14d)
            ->where('de_type', 'central')
            ->whereIn('vers_type', ['equipe', 'transit', 'transit_dotation'])
            ->selectRaw('article_id, SUM(quantite) as total_sorti')
            ->groupBy('article_id')
            ->pluck('total_sorti', 'article_id')
            ->toArray();

        // 2. Vraies consommations terrain (abonne, intervention, rebut, client, consommation) sur 14 jours
        $consoTerrain14j = MouvementStock::query()
            ->where('created_at', '>=', $since14d)
            ->whereIn('vers_type', ['abonne', 'intervention', 'rebut', 'client', 'consommation'])
            ->selectRaw('article_id, SUM(quantite) as total_conso')
            ->groupBy('article_id')
            ->pluck('total_conso', 'article_id')
            ->toArray();

        $previsions = [];
        foreach ($articles as $aid => $art) {
            $soldeCentral = (float) ($stocksCentraux[$aid] ?? 0);
            // Rythme réel = max entre la sortie dépôt central et la consommation terrain abonnés
            $flux14 = max((float) ($sortiesCentral14j[$aid] ?? 0), (float) ($consoTerrain14j[$aid] ?? 0));
            $vitesseJour = round($flux14 / 14, 2);
            $joursAutonomie = $vitesseJour > 0 ? round($soldeCentral / $vitesseJour, 1) : 999;

            $isCable = str_contains(strtolower($art->code . ' ' . $art->libelle), 'cable')
                || str_contains(strtolower($art->code . ' ' . $art->libelle), 'cpc')
                || strtolower((string) $art->unite) === 'm';
            $seuilBas = $isCable ? 250 : 5;

            if ($joursAutonomie <= 7 || $soldeCentral <= $seuilBas) {
                $previsions[] = [
                    'article_id' => $aid,
                    'code' => $art->code,
                    'libelle' => $art->libelle,
                    'unite' => $art->unite,
                    'stock_central' => $soldeCentral,
                    'consommation_14j' => round($flux14, 1),
                    'vitesse_jour' => $vitesseJour,
                    'jours_autonomie' => $joursAutonomie >= 900 ? null : $joursAutonomie,
                    'urgence' => ($joursAutonomie <= 3 || $soldeCentral <= 0) ? 'critique' : 'attention',
                    'commande_suggeree' => max($isCable ? 500 : 10, (int) ceil($vitesseJour * 14)),
                ];
            }
        }
        usort($previsions, fn ($a, $b) => ($a['jours_autonomie'] ?? 999) <=> ($b['jours_autonomie'] ?? 999));

        // 3. Équipes en rupture de kit critique (ONT, PTO ou Câble < 100m)
        $equipes = Equipe::query()->pluck('nom', 'id')->toArray();
        $stocksEquipeRaw = Stock::query()
            ->where('proprietaire_type', 'equipe')
            ->get(['proprietaire_id', 'article_id', 'quantite']);

        $kitParEquipe = [];
        foreach (array_keys($equipes) as $eid) {
            $kitParEquipe[$eid] = ['ont' => 0.0, 'pto' => 0.0, 'cable_m' => 0.0];
        }
        foreach ($stocksEquipeRaw as $se) {
            $art = $articles->get($se->article_id);
            if (!$art || !isset($kitParEquipe[$se->proprietaire_id])) continue;
            $c = strtolower($art->code . ' ' . $art->libelle);
            $q = (float) $se->quantite;
            if (str_contains($c, 'ont') || str_contains($c, 'modem')) $kitParEquipe[$se->proprietaire_id]['ont'] += $q;
            elseif (str_contains($c, 'pto') || str_contains($c, 'prise')) $kitParEquipe[$se->proprietaire_id]['pto'] += $q;
            elseif (str_contains($c, 'cable') || str_contains($c, 'drop') || str_contains($c, 'cpc') || str_contains($c, '1fo')) $kitParEquipe[$se->proprietaire_id]['cable_m'] += $q;
        }

        $equipesAReappro = [];
        foreach ($kitParEquipe as $eid => $kit) {
            $manques = [];
            if ($kit['ont'] <= 1) $manques[] = "{$kit['ont']} ONT";
            if ($kit['pto'] <= 1) $manques[] = "{$kit['pto']} PTO";
            if ($kit['cable_m'] < 100) $manques[] = round($kit['cable_m']) . ' m câble';
            if (!empty($manques)) {
                $equipesAReappro[] = [
                    'equipe_id' => $eid,
                    'equipe' => $equipes[$eid] ?? "Équipe #{$eid}",
                    'ont' => $kit['ont'],
                    'pto' => $kit['pto'],
                    'cable_m' => round($kit['cable_m'], 1),
                    'detail' => implode(', ', $manques),
                ];
            }
        }

        // 4. Détection d'anomalies de ratio câble / dossier clôturé + rebuts déclarés par équipe
        $closParEquipe = Intervention::query()
            ->whereNotNull('equipe_id')
            ->whereIn('statut', ['termine', 'cloture', 'valide'])
            ->where('lineaire_m', '>', 0)
            ->selectRaw('equipe_id, COUNT(*) as nb_dossiers, AVG(lineaire_m) as moy_cable, SUM(lineaire_m) as total_cable, SUM(COALESCE(nb_poteaux_implantes, 0)) as tot_implantes')
            ->groupBy('equipe_id')
            ->get();

        $rebutsParEquipe = MouvementStock::query()
            ->where('created_at', '>=', $since30d)
            ->where('de_type', 'equipe')
            ->where('vers_type', 'rebut')
            ->selectRaw('de_id, COUNT(*) as nb_actes_rebut, SUM(quantite) as qte_rebut')
            ->groupBy('de_id')
            ->get()
            ->keyBy('de_id');

        $totalCableClos = (float) $closParEquipe->sum('total_cable');
        $totalDossiersAvecCable = (int) $closParEquipe->sum('nb_dossiers');
        $moyenneGlobaleCable = $totalDossiersAvecCable > 0
            ? ($totalCableClos / $totalDossiersAvecCable)
            : (float) ($closParEquipe->avg('moy_cable') ?: 0);

        $anomalies = [];
        foreach ($closParEquipe as $row) {
            $moyEq = round((float) $row->moy_cable, 1);
            if ($moyenneGlobaleCable > 15 && $row->nb_dossiers >= 2 && $moyEq > ($moyenneGlobaleCable * 1.25)) {
                $ecartPct = round((($moyEq - $moyenneGlobaleCable) / $moyenneGlobaleCable) * 100);
                $anomalies[] = [
                    'equipe_id' => $row->equipe_id,
                    'equipe' => $equipes[$row->equipe_id] ?? "Équipe #{$row->equipe_id}",
                    'nb_dossiers' => (int) $row->nb_dossiers,
                    'moyenne_cable_m' => $moyEq,
                    'moyenne_entreprise_m' => round($moyenneGlobaleCable, 1),
                    'ecart_pourcent' => $ecartPct,
                    'alerte' => "Moyenne câble de {$moyEq} m/dossier sur {$row->nb_dossiers} raccordements (+{$ecartPct}% au-dessus de la moyenne entreprise de " . round($moyenneGlobaleCable, 1) . " m).",
                ];
            }
        }

        foreach ($rebutsParEquipe as $eid => $reb) {
            if ((int) $reb->nb_actes_rebut >= 2) {
                $anomalies[] = [
                    'equipe_id' => (int) $eid,
                    'equipe' => $equipes[$eid] ?? "Équipe #{$eid}",
                    'nb_dossiers' => (int) $reb->nb_actes_rebut,
                    'moyenne_cable_m' => (float) $reb->qte_rebut,
                    'moyenne_entreprise_m' => round($moyenneGlobaleCable, 1),
                    'ecart_pourcent' => 0,
                    'alerte' => "{$reb->nb_actes_rebut} mises au rebut / régularisations enregistrées sur 30j (volume cumulé : " . round((float) $reb->qte_rebut, 1) . " unités).",
                ];
            }
        }

        $syntheseIa = null;
        if ($this->openAi->isConfigured()) {
            try {
                $sys = "Tu es l'Auditeur Logistique FTTH Chap IA. Rédige en 2 phrases précises (sans émoji ni tiret long) le diagnostic des stocks à partir des données exactes fournies. Retourne JSON: {\"synthese_ia\": \"string\"}";
                $usr = json_encode([
                    'moyenne_cable_m' => round($moyenneGlobaleCable, 1),
                    'articles_critiques' => array_slice($previsions, 0, 5),
                    'equipes_a_doter' => array_slice($equipesAReappro, 0, 5),
                    'anomalies' => array_slice($anomalies, 0, 4),
                ], JSON_UNESCAPED_UNICODE);
                $resAi = $this->openAi->chatJson($sys, $usr, 0.15);
                $syntheseIa = $this->cleanChatText($resAi['synthese_ia'] ?? '');
            } catch (\Throwable) {
            }
        }

        return response()->json([
            'moyenne_entreprise_cable_m' => round($moyenneGlobaleCable, 1),
            'total_dossiers_analyses' => $totalDossiersAvecCable,
            'synthese_ia' => $syntheseIa ?: ("Analyse sur {$totalDossiersAvecCable} dossiers clôturés : moyenne de " . round($moyenneGlobaleCable, 1) . " m de câble par abonné et " . count($equipesAReappro) . " équipe(s) nécessitant une dotation kit."),
            'ruptures_prevues_j5' => array_slice($previsions, 0, 12),
            'equipes_a_reapprovisionner' => $equipesAReappro,
            'anomalies_consommation' => $anomalies,
        ]);
    }

    /**
     * 5a. Transcription Whisper d'une note vocale dans ChatTech Console
     * POST /api/v1/ai-admin/messagerie-transcrire/{messageId}
     */
    public function transcrireVocal(string $messageId)
    {
        $msg = Message::findOrFail($messageId);
        $conv = Conversation::findOrFail($msg->conversation_id);

        if (empty($msg->audio_url)) {
            return response()->json(['message' => 'Ce message ne contient aucune note vocale.'], 422);
        }

        $tempFile = null;
        try {
            $cheminLocal = null;
            if (str_starts_with($msg->audio_url, '/storage/')) {
                $rel = substr($msg->audio_url, 9);
                $cand = storage_path('app/public/' . $rel);
                if (is_file($cand)) {
                    $cheminLocal = $cand;
                }
            }

            if (!$cheminLocal) {
                $urlFull = str_starts_with($msg->audio_url, 'http')
                    ? $msg->audio_url
                    : 'https://chaptech.fibretrack.mantota.com' . $msg->audio_url;
                $ext = pathinfo(parse_url($urlFull, PHP_URL_PATH) ?: 'vocal.m4a', PATHINFO_EXTENSION) ?: 'm4a';
                $tempFile = sys_get_temp_dir() . '/chapia_vocal_' . $msg->id . '_' . uniqid() . '.' . $ext;
                $ch = curl_init($urlFull);
                curl_setopt_array($ch, [
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_FOLLOWLOCATION => true,
                    CURLOPT_TIMEOUT => 20,
                ]);
                $bytes = curl_exec($ch);
                $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
                curl_close($ch);
                if ($code >= 200 && $code < 300 && $bytes && strlen($bytes) > 100) {
                    file_put_contents($tempFile, $bytes);
                    $cheminLocal = $tempFile;
                }
            }

            if (!$cheminLocal || !is_file($cheminLocal)) {
                return response()->json(['message' => 'Fichier audio inaccessible pour la transcription.'], 404);
            }

            $texte = $this->cleanChatText($this->openAi->transcribeAudio($cheminLocal, basename($cheminLocal)));
            return response()->json([
                'message_id' => $msg->id,
                'conversation_id' => $conv->id,
                'transcription' => $texte ?: 'Aucun mot intelligible détecté dans cette note vocale.',
            ]);
        } catch (\Throwable $e) {
            return response()->json(['message' => 'Transcription indisponible : ' . $e->getMessage()], 500);
        } finally {
            if ($tempFile && is_file($tempFile)) {
                @unlink($tempFile);
            }
        }
    }

    /**
     * 5b. Résumé Intelligent des Urgences ChatTech (tous les canaux ou canal actif)
     * POST /api/v1/ai-admin/messagerie-resumer
     */
    public function resumerUrgencesMessagerie(Request $request)
    {
        $convId = (int) $request->input('conversation_id', 0);
        $query = Message::with(['auteur:id,nom,role', 'conversation:id,titre'])
            ->whereNotNull('contenu')
            ->where('contenu', '!=', '')
            ->where('created_at', '>=', Carbon::now()->subHours(48))
            ->orderByDesc('id')
            ->limit(80);

        if ($convId > 0) {
            $query->where('conversation_id', $convId);
        }

        $messages = $query->get();
        if ($messages->isEmpty()) {
            return response()->json([
                'resume' => 'Aucun message texte récent sur les dernières 48 heures.',
                'urgences' => [],
            ]);
        }

        $lignes = $messages->reverse()->map(function ($m) {
            $canal = $this->cleanChatText($m->conversation?->titre ?? 'Canal');
            $auteur = $this->cleanChatText($m->auteur?->nom ?? 'Membre');
            $heure = $m->created_at?->format('d/m H:i') ?? '';
            return "[{$heure} | {$canal} | {$auteur}] " . $this->cleanChatText($m->contenu);
        })->implode("\n");

        if (!$this->openAi->isConfigured()) {
            return response()->json([
                'resume' => "{$messages->count()} messages analysés sur les dernières 48h.",
                'urgences' => [],
            ]);
        }

        $sys = <<<PROMPT
Tu es Chap IA, analyste des communications terrain FTTH ChapTech.
Analyse l'historique récent des messages ChatTech et extrais UNIQUEMENT les urgences opérationnelles (FAT saturé, client absent/injoignable, rupture matériel, blocage poteau/SBEE, dossier #DOS bloqué).
N'utilise AUCUN émoji et AUCUN tiret long.
Retourne UNIQUEMENT ce JSON :
{
  "resume": "string (synthèse courte en 2 phrases)",
  "urgences": [
    {"categorie": "FAT|Stock|Client|Terrain", "canal": "string", "detail": "string", "priorite": "haute|moyenne"}
  ]
}
PROMPT;

        try {
            $res = $this->openAi->chatJson($sys, $lignes, 0.15);
            return response()->json([
                'nb_messages_analyses' => $messages->count(),
                'resume' => $this->cleanChatText($res['resume'] ?? 'Synthèse effectuée.'),
                'urgences' => is_array($res['urgences'] ?? null) ? $res['urgences'] : [],
            ]);
        } catch (\Throwable $e) {
            return response()->json(['message' => 'Erreur résumé ChatTech : ' . $e->getMessage()], 500);
        }
    }

    /**
     * 6. Détecteur Proactif de Blocages Terrain & Briefing Exécutif 18h30 Direction
     * GET /api/v1/ai-admin/supervision-briefing
     */
    public function supervisionBriefing()
    {
        $snapshot = $this->buildOperationalSnapshot();
        $entrepriseNom = Tenant::compte()?->entreprise?->nom ?? 'ChapTech Opérations';

        // Motifs d'échec consolidés du jour / semaine
        $motifsEchec = Intervention::query()
            ->whereIn('statut', ['non_traite', 'echec'])
            ->where('created_at', '>=', Carbon::now()->subDays(7))
            ->whereNotNull('motif_non_traite')
            ->where('motif_non_traite', '!=', '')
            ->selectRaw('motif_non_traite, COUNT(*) as nb')
            ->groupBy('motif_non_traite')
            ->orderByDesc('nb')
            ->limit(5)
            ->get()
            ->toArray();

        $cumul = $snapshot['bilan_global_cumule'];
        $tauxReussiteGlobal = $cumul['taux_reussite_global_pct'];

        $recommandations = [
            $snapshot['interventions']['non_assignes'] > 0
                ? "Attribuer en priorité les {$snapshot['interventions']['non_assignes']} dossier(s) non assignés via le Dispatching Prédictif."
                : "Traiter en priorité les {$snapshot['interventions']['en_cours']} dossier(s) actuellement en cours et {$snapshot['interventions']['en_attente']} en file d'attente.",
            $snapshot['epi_jour']['equipes_sans_epi'] > 0
                ? "Relancer les {$snapshot['epi_jour']['equipes_sans_epi']} équipe(s) n'ayant pas encore soumis leur photo EPI matinale ({$snapshot['epi_jour']['valides']} validés)."
                : "Conformité EPI matinale complète sur l'ensemble des équipes terrain.",
            !empty($snapshot['referentiel_fats']['satures'])
                ? "Boîtiers FAT saturés à auditer avant prochains raccordements : " . implode(', ', array_slice($snapshot['referentiel_fats']['satures'], 0, 3)) . "."
                : (!empty($snapshot['top_fats_incidents_30j'])
                    ? "Contrôler le boîtier " . $snapshot['top_fats_incidents_30j'][0]['fat_ref'] . " (" . $snapshot['top_fats_incidents_30j'][0]['incidents'] . " incidents récents)."
                    : "Vérifier les dotations ONT, PTO et câble CPC des équipes avant les tournées de demain."),
        ];

        $texteWhatsapp = "BRIEFING DIRECTION CHAPTECH ({$snapshot['date']} {$snapshot['heure_serveur']})\n"
            . "Bilan cumulé : {$cumul['clotures_total']} clôturés / {$cumul['total_dossiers']} dossiers ({$tauxReussiteGlobal}%) | Câble posé : {$cumul['lineaire_cable_total_m']} m\n"
            . "File terrain active : {$snapshot['interventions']['en_cours']} en cours | {$snapshot['interventions']['en_attente']} en attente | {$snapshot['interventions']['non_assignes']} à dispatcher\n"
            . "Réseau FAT : {$snapshot['referentiel_fats']['ports_utilises']} ports utilisés | {$snapshot['referentiel_fats']['ports_restants']} ports libres\n"
            . "Conformité EPI du jour : {$snapshot['epi_jour']['valides']} validé(s), {$snapshot['epi_jour']['en_attente']} en attente\n"
            . "Priorités opérationnelles :\n"
            . "1. {$recommandations[0]}\n2. {$recommandations[1]}\n3. {$recommandations[2]}";

        if ($this->openAi->isConfigured()) {
            try {
                $sys = <<<PROMPT
Tu rédiges le Briefing Exécutif Quotidien pour la Direction Générale FTTH ({$entrepriseNom}).
RÈGLES STRICTES :
1. N'invente AUCUN chiffre : utilise uniquement les données fournies.
2. Ne mentionne jamais SQL, MySQL ou base de données. Pas d'émojis, pas de tirets cadratins.
3. Indique toujours à la fois le bilan cumulé exact ({$cumul['clotures_total']} clôturés sur {$cumul['total_dossiers']}, métrage câble {$cumul['lineaire_cable_total_m']} m) et la file active en temps réel (en cours, en attente, ports FAT disponibles, EPI) afin que le rapport corresponde exactement au tableau de bord Supervision.
Retourne UNIQUEMENT un JSON :
{
  "synthese_direction": "string (3 à 4 phrases exécutives précises et chiffrées)",
  "recommandations": ["string", "string", "string"],
  "message_whatsapp_pret": "string (texte structuré prêt à copier sur WhatsApp Direction)"
}
PROMPT;
                $ai = $this->openAi->chatJson($sys, json_encode([
                    'snapshot' => $snapshot,
                    'taux_reussite_global_pct' => $tauxReussiteGlobal,
                    'top_motifs_echec_7j' => $motifsEchec,
                ], JSON_UNESCAPED_UNICODE), 0.15);

                if (!empty($ai['recommandations']) && is_array($ai['recommandations'])) {
                    $recommandations = array_slice($ai['recommandations'], 0, 3);
                }
                if (!empty($ai['message_whatsapp_pret'])) {
                    $texteWhatsapp = $this->cleanChatText($ai['message_whatsapp_pret']);
                }
                $synthese = $ai['synthese_direction'] ?? null;
            } catch (\Throwable) {
                $synthese = null;
            }
        } else {
            $synthese = null;
        }

        return response()->json([
            'date' => $snapshot['date'],
            'heure' => $snapshot['heure_serveur'],
            'taux_reussite_pct' => $tauxReussiteGlobal,
            'bilan_global_cumule' => $cumul,
            'referentiel_fats' => $snapshot['referentiel_fats'],
            'interventions' => $snapshot['interventions'],
            'par_ville' => $snapshot['par_ville'],
            'par_equipe' => $snapshot['par_equipe'],
            'epi_jour' => $snapshot['epi_jour'],
            'blocages_terrain' => $snapshot['blocages_terrain'],
            'motifs_echec_7j' => $motifsEchec,
            'synthese_direction' => $synthese ?: "Bilan consolidé : {$cumul['clotures_total']} dossiers clôturés sur {$cumul['total_dossiers']} ({$tauxReussiteGlobal}%), {$cumul['lineaire_cable_total_m']} m de câble posé, {$snapshot['interventions']['en_cours']} dossier(s) en cours et {$snapshot['referentiel_fats']['ports_restants']} ports FAT libres.",
            'recommandations' => $recommandations,
            'message_whatsapp_pret' => $texteWhatsapp,
        ]);
    }
}
