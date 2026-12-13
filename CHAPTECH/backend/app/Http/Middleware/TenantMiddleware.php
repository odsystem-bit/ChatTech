<?php

namespace App\Http\Middleware;

use App\Models\AuthToken;
use App\Models\Compte;
use App\Support\Tenant\Tenant;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Résout le compte depuis le jeton Bearer (ou l'en-tête mobile X-User-Code de FibreTrack),
 * puis fixe le tenant (§2.1).
 */
class TenantMiddleware
{
    public function handle(Request $request, Closure $next): Response
    {
        Tenant::setCompte(null);

        $compte = null;
        $token = $request->bearerToken();

        if ($token) {
            $authToken = AuthToken::where('token_hash', hash('sha256', $token))
                ->whereNull('revoked_at')
                ->where('expires_at', '>', now())
                ->first();

            if ($authToken) {
                $compte = $authToken->compte;
                // Renouveler la fenêtre glissante de 90 jours au maximum 1 fois par semaine
                // (évite un verrou d'écriture SQL sur chaque requête GET à haute charge).
                if (!$authToken->expires_at || $authToken->expires_at->lt(now()->addDays(83))) {
                    $authToken->update(['expires_at' => now()->addDays(90)]);
                }
            }
        }

        // Pont legacy restreint UNIQUEMENT aux techniciens/chefs terrain FibreTrack (jamais super_admin/admin/console)
        $cheminSensibleConsole = $request->is(
            'api/v1/entreprises*',
            'api/v1/plateforme*',
            'api/v1/comptes*',
            'api/v1/abonnements*',
            'api/v1/audit*',
            'api/v1/ai-admin*'
        );

        if (!$compte && !$token && !$cheminSensibleConsole) {
            $userCode = trim((string) ($request->header('X-User-Code') ?? ''));
            if ($userCode !== '' && strtolower($userCode) !== '9999' && strtolower($userCode) !== 'admin' && strtolower($userCode) !== 'superadmin') {
                $codeMap = [
                    '4040' => 'rodolfo',
                    '1010' => 'stanislas',
                    '6060' => 'steve',
                    '8080' => 'harold',
                    '5050' => 'roldy',
                ];
                $identifiant = $codeMap[$userCode] ?? null;
                if ($identifiant !== null) {
                    $compte = Compte::withoutGlobalScopes()
                        ->where('entreprise_id', 1)
                        ->whereIn('role', ['technicien', 'chef', 'chef_equipe'])
                        ->whereRaw('LOWER(identifiant) = ?', [strtolower($identifiant)])
                        ->where('actif', true)
                        ->first();
                }
            }
        }

        if (!$compte) {
            return response()->json(['error' => 'Non authentifié'], 401);
        }

        if (!$compte->actif) {
            return response()->json(['error' => 'Compte désactivé'], 403);
        }

        Tenant::setCompte($compte);
        $request->attributes->set('compte', $compte);

        $response = $next($request);
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('X-Frame-Options', 'SAMEORIGIN');
        $response->headers->set('Referrer-Policy', 'strict-origin-when-cross-origin');

        return $response;
    }
}
