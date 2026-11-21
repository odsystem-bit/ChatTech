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
                $authToken->update(['expires_at' => now()->addDays(90)]);
            }
        }

        // Pont d'authentification transparent pour l'app mobile FibreTrack (en-têtes X-User-Code / X-Team-Id)
        if (!$compte) {
            $userCode = trim((string)($request->header('X-User-Code') ?? $request->query('user_code') ?? ''));
            if ($userCode !== '') {
                $codeMap = [
                    '9999' => 'admin',
                    '4040' => 'rodolfo',
                    '1010' => 'stanislas',
                    '6060' => 'steve',
                    '8080' => 'harold',
                    '5050' => 'roldy',
                ];
                $identifiant = $codeMap[$userCode] ?? $userCode;
                $compte = Compte::withoutGlobalScopes()
                    ->where(function ($q) use ($identifiant, $userCode) {
                        $q->whereRaw('LOWER(identifiant) = ?', [strtolower($identifiant)])
                          ->orWhereRaw('LOWER(nom) = ?', [strtolower($userCode)])
                          ->orWhere('id', $userCode);
                    })
                    ->where('actif', true)
                    ->first();
            }

            // Fallback si X-Team-Id est présent depuis FibreTrack
            if (!$compte && $request->header('X-Team-Id')) {
                $compte = Compte::withoutGlobalScopes()
                    ->where('entreprise_id', 1)
                    ->whereIn('identifiant', ['rodolfo', 'admin'])
                    ->where('actif', true)
                    ->first();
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

        return $next($request);
    }
}
