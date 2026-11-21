<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Entreprise;
use App\Models\Paiement;
use App\Support\Tenant\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Abonnements & Paiements Moneroo (§6 / §8 / §17.3 PLAN.md).
 * Tarification : 10 000 FCFA / mois par palier de 5 équipes.
 */
class AbonnementsController extends Controller
{
    public const PRIX_PALIER_5_EQUIPES = 10000; // en FCFA par mois

    /**
     * GET /api/v1/abonnements — vue super-admin de toutes les entreprises.
     */
    public function index()
    {
        return Entreprise::withCount('equipes')
            ->select(['id', 'nom', 'etat_abonnement', 'fin_abonnement', 'limite_equipes'])
            ->orderBy('fin_abonnement')
            ->get();
    }

    /**
     * GET /api/v1/abonnements/mon-abonnement — vue du tenant connecté.
     */
    public function monAbonnement()
    {
        $compte = Tenant::compte();
        $ent = Entreprise::withCount('equipes')->findOrFail($compte->entreprise_id);

        $joursRestants = null;
        $estExpire = false;
        $periodeGrace = false;

        if ($ent->fin_abonnement) {
            $fin = Carbon::parse($ent->fin_abonnement);
            $joursRestants = (int) now()->diffInDays($fin, false);
            if ($joursRestants < 0) {
                $estExpire = true;
                // Période de grâce de 5 jours (§6 PLAN.md)
                $periodeGrace = abs($joursRestants) <= 5;
            }
        }

        $historiquePaiements = Paiement::where('entreprise_id', $ent->id)
            ->latest('id')
            ->limit(10)
            ->get();

        return response()->json([
            'entreprise' => $ent,
            'jours_restants' => $joursRestants,
            'est_expire' => $estExpire,
            'periode_grace' => $periodeGrace,
            'prix_mensuel' => $this->calculerTarifMensuel($ent->limite_equipes),
            'historique_paiements' => $historiquePaiements,
        ]);
    }

    /**
     * POST /api/v1/abonnements/paiement — initier un renouvellement / paiement Moneroo.
     */
    public function initierPaiement(Request $request)
    {
        $data = $request->validate([
            'mois' => 'required|integer|min:1|max:12',
            'nb_equipes' => 'nullable|integer|min:1',
        ]);

        $compte = Tenant::compte();
        $ent = Entreprise::findOrFail($compte->entreprise_id);

        $nbEquipes = $data['nb_equipes'] ?? $ent->limite_equipes;
        $mois = (int) $data['mois'];
        $montant = $this->calculerMontant($nbEquipes, $mois);
        $reference = 'MON_' . strtoupper(Str::random(12));

        // Simulation URL checkout Moneroo ou lien direct
        $checkoutUrl = "https://checkout.moneroo.io/pay/{$reference}";

        $paiement = Paiement::create([
            'entreprise_id' => $ent->id,
            'montant' => $montant,
            'devise' => 'XOF',
            'reference_moneroo' => $reference,
            'checkout_url' => $checkoutUrl,
            'statut' => 'en_attente',
            'periode_mois' => $mois,
            'nb_equipes' => $nbEquipes,
        ]);

        return response()->json([
            'paiement' => $paiement,
            'checkout_url' => $checkoutUrl,
            'montant' => $montant,
            'message' => "Paiement de {$montant} FCFA initié pour {$mois} mois ({$nbEquipes} équipes max).",
        ], 201);
    }

    /**
     * POST /api/v1/abonnements/confirmer-manuel — activation 1-clic super-admin (§6).
     */
    public function confirmerPaiementManuel(Request $request)
    {
        $data = $request->validate([
            'paiement_id' => 'required|integer',
        ]);

        $paiement = Paiement::withoutGlobalScopes()->findOrFail($data['paiement_id']);
        $entreprise = Entreprise::findOrFail($paiement->entreprise_id);

        $this->activerAbonnementApresPaiement($entreprise, $paiement);

        return response()->json([
            'success' => true,
            'message' => "Abonnement de l'entreprise {$entreprise->nom} activé jusqu'au {$entreprise->fin_abonnement}.",
            'entreprise' => $entreprise,
        ]);
    }

    /**
     * POST /api/v1/abonnements/webhook-moneroo — webhook officiel Moneroo.
     */
    public function webhookMoneroo(Request $request)
    {
        $data = $request->validate([
            'reference' => 'required|string',
            'status' => 'required|string', // 'successful', 'failed'
        ]);

        $paiement = Paiement::withoutGlobalScopes()
            ->where('reference_moneroo', $data['reference'])
            ->first();

        if (!$paiement) {
            return response()->json(['error' => 'Paiement introuvable'], 404);
        }

        if ($data['status'] === 'successful') {
            $entreprise = Entreprise::findOrFail($paiement->entreprise_id);
            $this->activerAbonnementApresPaiement($entreprise, $paiement);
            return response()->json(['message' => 'Paiement validé et abonnement prolongé']);
        }

        $paiement->update(['statut' => 'echoue']);
        return response()->json(['message' => 'Statut paiement mis à jour']);
    }

    /**
     * PUT /api/v1/abonnements/{entreprise_id} — bascule super-admin manuelle.
     */
    public function update(Request $request, string $id)
    {
        $entreprise = Entreprise::findOrFail($id);

        $data = $request->validate([
            'etat_abonnement' => ['sometimes', Rule::in(['essai', 'actif', 'lecture_seule', 'suspendu'])],
            'fin_abonnement' => 'nullable|date',
            'limite_equipes' => 'sometimes|integer|min:1',
        ]);

        $entreprise->update($data);

        AuditLog::ecrire('abonnement', 'entreprise', $entreprise->id, $data, $entreprise->id);

        return $entreprise->only(['id', 'nom', 'etat_abonnement', 'fin_abonnement', 'limite_equipes']);
    }

    /**
     * 10 000 FCFA/mois par tranche de 5 équipes (§6 PLAN.md)
     */
    private function calculerTarifMensuel(int $nbEquipes): int
    {
        $blocs = max(1, (int) ceil($nbEquipes / 5));
        return $blocs * self::PRIX_PALIER_5_EQUIPES;
    }

    private function calculerMontant(int $nbEquipes, int $mois): int
    {
        return $this->calculerTarifMensuel($nbEquipes) * max(1, $mois);
    }

    private function activerAbonnementApresPaiement(Entreprise $entreprise, Paiement $paiement): void
    {
        $baseDate = ($entreprise->fin_abonnement && Carbon::parse($entreprise->fin_abonnement)->isFuture())
            ? Carbon::parse($entreprise->fin_abonnement)
            : now();

        $nouvelleFin = $baseDate->copy()->addMonths($paiement->periode_mois);

        $entreprise->update([
            'etat_abonnement' => 'actif',
            'fin_abonnement' => $nouvelleFin,
            'limite_equipes' => max($entreprise->limite_equipes, $paiement->nb_equipes),
        ]);

        $paiement->update([
            'statut' => 'paye',
            'paye_le' => now(),
        ]);

        AuditLog::ecrire('paiement_valide', 'entreprise', $entreprise->id, [
            'paiement_id' => $paiement->id,
            'montant' => $paiement->montant,
            'nouvelle_fin' => $nouvelleFin->toDateString(),
        ], $entreprise->id);
    }
}
