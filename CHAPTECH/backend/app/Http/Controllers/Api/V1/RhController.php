<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Compte;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

class RhController extends Controller
{
    /**
     * GET /api/v1/rh/dashboard
     * Liste du personnel, dossiers RH, alertes fin de contrat (30j/7j/72h), paie et besoins recrutement.
     */
    public function dashboard(Request $request)
    {
        $entrepriseId = Tenant::entrepriseId();
        $mois = $request->query('mois', now()->format('Y-m'));

        $comptes = Compte::with(['equipe:id,nom', 'ville:id,nom'])
            ->where('role', '!=', 'super_admin')
            ->orderBy('nom')
            ->get();

        $dossiersByCompte = DB::table('rh_dossiers_employes')
            ->where('entreprise_id', $entrepriseId)
            ->get()
            ->keyBy('compte_id');

        $alertesContrats = [];
        $today = now()->startOfDay();

        $employes = $comptes->map(function ($c) use ($dossiersByCompte, $today, &$alertesContrats) {
            $d = $dossiersByCompte->get($c->id);
            $docs = $d && $d->documents_json ? json_decode($d->documents_json, true) : [];
            $joursRestantsContrat = null;
            $niveauAlerte = null;

            if ($d && !empty($d->date_fin_contrat)) {
                $fin = \Carbon\Carbon::parse($d->date_fin_contrat)->startOfDay();
                $joursRestantsContrat = (int) $today->diffInDays($fin, false);
                if ($joursRestantsContrat <= 3) {
                    $niveauAlerte = '72h';
                } elseif ($joursRestantsContrat <= 7) {
                    $niveauAlerte = '7j';
                } elseif ($joursRestantsContrat <= 30) {
                    $niveauAlerte = '30j';
                }
                if ($niveauAlerte !== null) {
                    $alertesContrats[] = [
                        'compte_id' => $c->id,
                        'nom' => $c->nom,
                        'poste' => $d->poste ?: $c->role,
                        'date_fin_contrat' => $d->date_fin_contrat,
                        'jours_restants' => $joursRestantsContrat,
                        'niveau' => $niveauAlerte,
                    ];
                }
            }

            return [
                'compte_id' => $c->id,
                'nom' => $c->nom,
                'identifiant' => $c->identifiant,
                'role' => $c->role,
                'actif' => (bool) $c->actif,
                'en_repos' => (bool) $c->estEnReposAujourdHui(),
                'repos_motif' => $c->repos_motif,
                'repos_debut' => $c->repos_debut?->toDateString(),
                'repos_fin' => $c->repos_fin?->toDateString(),
                'equipe' => $c->equipe?->nom,
                'ville' => $c->ville?->nom,
                'poste' => $d->poste ?? null,
                'type_contrat' => $d->type_contrat ?? 'CDD',
                'date_arrivee' => $d->date_arrivee ?? null,
                'date_debut_contrat' => $d->date_debut_contrat ?? null,
                'date_fin_contrat' => $d->date_fin_contrat ?? null,
                'jours_restants_contrat' => $joursRestantsContrat,
                'niveau_alerte_contrat' => $niveauAlerte,
                'salaire_base' => (float) ($d->salaire_base ?? 0),
                'cnss_inscrit' => (bool) ($d->cnss_inscrit ?? false),
                'numero_cnss' => $d->numero_cnss ?? null,
                'jours_conges_annuels' => (int) ($d->jours_conges_annuels ?? 24),
                'jours_conges_pris' => (int) ($d->jours_conges_pris ?? 0),
                'jours_conges_non_payes' => (int) ($d->jours_conges_non_payes ?? 0),
                'derniere_evaluation_note' => $d->derniere_evaluation_note ?? null,
                'derniere_evaluation_date' => $d->derniere_evaluation_date ?? null,
                'notes_rh' => $d->notes_rh ?? null,
                'documents' => is_array($docs) ? $docs : [],
            ];
        })->values();

        $fichesPaie = DB::table('rh_fiches_paie')
            ->where('entreprise_id', $entrepriseId)
            ->when($mois, fn ($q) => $q->where('mois', $mois))
            ->orderByDesc('id')
            ->get()
            ->map(function ($f) use ($comptes) {
                $c = $comptes->firstWhere('id', $f->compte_id);
                $f->employe_nom = $c?->nom ?? ('Compte #' . $f->compte_id);
                $f->employe_role = $c?->role ?? '';
                return $f;
            });

        $alertesEffectif = DB::table('rh_alertes_effectif')
            ->where('entreprise_id', $entrepriseId)
            ->orderByDesc('id')
            ->get();

        return response()->json([
            'mois' => $mois,
            'employes' => $employes,
            'alertes_contrats' => $alertesContrats,
            'fiches_paie' => $fichesPaie,
            'alertes_effectif' => $alertesEffectif,
            'stats' => [
                'total_employes' => $employes->count(),
                'en_repos_count' => $employes->where('en_repos', true)->count(),
                'cnss_inscrits' => $employes->where('cnss_inscrit', true)->count(),
                'contrats_alerte' => count($alertesContrats),
                'masse_salariale_mois' => (float) $fichesPaie->sum('net_a_payer'),
            ],
        ]);
    }

    /**
     * POST /api/v1/rh/dossiers
     * Crée ou met à jour le dossier RH d'un employé.
     */
    public function upsertDossier(Request $request)
    {
        $entrepriseId = Tenant::entrepriseId();
        $data = $request->validate([
            'compte_id' => 'required|integer',
            'poste' => 'nullable|string|max:120',
            'type_contrat' => 'nullable|in:CDI,CDD,Stage,Prestation',
            'date_arrivee' => 'nullable|date',
            'date_debut_contrat' => 'nullable|date',
            'date_fin_contrat' => 'nullable|date',
            'salaire_base' => 'nullable|numeric|min:0',
            'cnss_inscrit' => 'nullable|boolean',
            'numero_cnss' => 'nullable|string|max:80',
            'jours_conges_annuels' => 'nullable|integer|min:0|max:90',
            'jours_conges_pris' => 'nullable|integer|min:0|max:90',
            'jours_conges_non_payes' => 'nullable|integer|min:0|max:365',
            'derniere_evaluation_note' => 'nullable|string|max:40',
            'derniere_evaluation_date' => 'nullable|date',
            'notes_rh' => 'nullable|string|max:2000',
        ]);

        $compte = Compte::findOrFail($data['compte_id']);

        $existing = DB::table('rh_dossiers_employes')
            ->where('entreprise_id', $entrepriseId)
            ->where('compte_id', $compte->id)
            ->first();

        $payload = [
            'entreprise_id' => $entrepriseId,
            'compte_id' => $compte->id,
            'poste' => $data['poste'] ?? ($existing->poste ?? null),
            'type_contrat' => $data['type_contrat'] ?? ($existing->type_contrat ?? 'CDD'),
            'date_arrivee' => $data['date_arrivee'] ?? ($existing->date_arrivee ?? null),
            'date_debut_contrat' => $data['date_debut_contrat'] ?? ($existing->date_debut_contrat ?? null),
            'date_fin_contrat' => array_key_exists('date_fin_contrat', $data) ? $data['date_fin_contrat'] : ($existing->date_fin_contrat ?? null),
            'salaire_base' => $data['salaire_base'] ?? ($existing->salaire_base ?? 0),
            'cnss_inscrit' => array_key_exists('cnss_inscrit', $data) ? (bool) $data['cnss_inscrit'] : (bool) ($existing->cnss_inscrit ?? false),
            'numero_cnss' => $data['numero_cnss'] ?? ($existing->numero_cnss ?? null),
            'jours_conges_annuels' => $data['jours_conges_annuels'] ?? ($existing->jours_conges_annuels ?? 24),
            'jours_conges_pris' => $data['jours_conges_pris'] ?? ($existing->jours_conges_pris ?? 0),
            'jours_conges_non_payes' => $data['jours_conges_non_payes'] ?? ($existing->jours_conges_non_payes ?? 0),
            'derniere_evaluation_note' => $data['derniere_evaluation_note'] ?? ($existing->derniere_evaluation_note ?? null),
            'derniere_evaluation_date' => $data['derniere_evaluation_date'] ?? ($existing->derniere_evaluation_date ?? null),
            'notes_rh' => $data['notes_rh'] ?? ($existing->notes_rh ?? null),
            'updated_at' => now(),
        ];

        if ($existing) {
            DB::table('rh_dossiers_employes')->where('id', $existing->id)->update($payload);
        } else {
            $payload['created_at'] = now();
            DB::table('rh_dossiers_employes')->insert($payload);
        }

        AuditLog::ecrire('rh_dossier_maj', 'compte', $compte->id, ['nom' => $compte->nom]);

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/v1/rh/dossiers/{compteId}/document
     * Upload d'un document salarié (photo_id, acte_naissance, cv, contrat).
     */
    public function uploadDocument(Request $request, int $compteId)
    {
        $entrepriseId = Tenant::entrepriseId();
        $compte = Compte::findOrFail($compteId);

        $request->validate([
            'type_doc' => 'required|in:photo_id,acte_naissance,cv,contrat',
            'fichier' => 'required|file|max:8192|mimes:jpg,jpeg,png,webp,pdf',
        ]);

        $typeDoc = $request->input('type_doc');
        $file = $request->file('fichier');
        $path = $file->store("rh/ent_{$entrepriseId}/compte_{$compte->id}", 'public');
        $url = '/storage/' . ltrim($path, '/');

        $existing = DB::table('rh_dossiers_employes')
            ->where('entreprise_id', $entrepriseId)
            ->where('compte_id', $compte->id)
            ->first();

        $docs = $existing && $existing->documents_json ? json_decode($existing->documents_json, true) : [];
        if (!is_array($docs)) {
            $docs = [];
        }
        $docs[$typeDoc] = [
            'url' => $url,
            'nom' => $file->getClientOriginalName(),
            'ajoute_le' => now()->toDateString(),
        ];

        if ($existing) {
            DB::table('rh_dossiers_employes')->where('id', $existing->id)->update([
                'documents_json' => json_encode($docs),
                'updated_at' => now(),
            ]);
        } else {
            DB::table('rh_dossiers_employes')->insert([
                'entreprise_id' => $entrepriseId,
                'compte_id' => $compte->id,
                'documents_json' => json_encode($docs),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return response()->json(['ok' => true, 'documents' => $docs]);
    }

    /**
     * POST /api/v1/rh/paie
     * Crée une fiche de paie mensuelle.
     */
    public function storePaie(Request $request)
    {
        $entrepriseId = Tenant::entrepriseId();
        $data = $request->validate([
            'compte_id' => 'required|integer',
            'mois' => 'required|string|size:7',
            'salaire_base' => 'required|numeric|min:0',
            'primes' => 'nullable|numeric|min:0',
            'retenues' => 'nullable|numeric|min:0',
            'cnss_salarie' => 'nullable|numeric|min:0',
            'statut' => 'nullable|in:brouillon,validee,payee',
            'date_paiement' => 'nullable|date',
            'notes' => 'nullable|string|max:255',
        ]);

        $compte = Compte::findOrFail($data['compte_id']);
        $salaire = (float) $data['salaire_base'];
        $primes = (float) ($data['primes'] ?? 0);
        $retenues = (float) ($data['retenues'] ?? 0);
        $cnss = (float) ($data['cnss_salarie'] ?? 0);
        $net = max(0, $salaire + $primes - $retenues - $cnss);

        $id = DB::table('rh_fiches_paie')->insertGetId([
            'entreprise_id' => $entrepriseId,
            'compte_id' => $compte->id,
            'mois' => $data['mois'],
            'salaire_base' => $salaire,
            'primes' => $primes,
            'retenues' => $retenues,
            'cnss_salarie' => $cnss,
            'net_a_payer' => $net,
            'statut' => $data['statut'] ?? 'validee',
            'date_paiement' => $data['date_paiement'] ?? null,
            'notes' => $data['notes'] ?? null,
            'cree_par' => Tenant::compte()?->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json(['ok' => true, 'id' => $id], 201);
    }

    /**
     * PATCH /api/v1/rh/paie/{id}
     */
    public function updatePaieStatut(Request $request, int $id)
    {
        $entrepriseId = Tenant::entrepriseId();
        $data = $request->validate([
            'statut' => 'required|in:brouillon,validee,payee',
        ]);

        DB::table('rh_fiches_paie')
            ->where('id', $id)
            ->where('entreprise_id', $entrepriseId)
            ->update([
                'statut' => $data['statut'],
                'date_paiement' => $data['statut'] === 'payee' ? now()->toDateString() : null,
                'updated_at' => now(),
            ]);

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/v1/rh/alertes-effectif
     */
    public function storeAlerteEffectif(Request $request)
    {
        $entrepriseId = Tenant::entrepriseId();
        $data = $request->validate([
            'poste_recherche' => 'required|string|max:120',
            'nombre_postes' => 'nullable|integer|min:1|max:50',
            'urgence' => 'nullable|in:normale,urgente',
            'motif' => 'nullable|string|max:255',
        ]);

        $id = DB::table('rh_alertes_effectif')->insertGetId([
            'entreprise_id' => $entrepriseId,
            'cree_par' => Tenant::compte()?->id,
            'poste_recherche' => $data['poste_recherche'],
            'nombre_postes' => $data['nombre_postes'] ?? 1,
            'urgence' => $data['urgence'] ?? 'normale',
            'motif' => $data['motif'] ?? null,
            'statut' => 'ouverte',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return response()->json(['ok' => true, 'id' => $id], 201);
    }

    /**
     * PATCH /api/v1/rh/alertes-effectif/{id}
     */
    public function updateAlerteEffectif(Request $request, int $id)
    {
        $entrepriseId = Tenant::entrepriseId();
        $data = $request->validate([
            'statut' => 'required|in:ouverte,en_cours,cloturee',
        ]);

        DB::table('rh_alertes_effectif')
            ->where('id', $id)
            ->where('entreprise_id', $entrepriseId)
            ->update(['statut' => $data['statut'], 'updated_at' => now()]);

        return response()->json(['ok' => true]);
    }
}
