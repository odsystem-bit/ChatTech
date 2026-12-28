<?php

namespace App\Http\Middleware;

use App\Support\Tenant\Tenant;
use Closure;
use Illuminate\Http\Request;

/**
 * Verrouillage strict des modules SaaS côté serveur (Console + APK).
 * Si le Super Admin décoche un module pour une entreprise, l'API renvoie immédiatement HTTP 403.
 */
class RequireModule
{
    public function handle(Request $request, Closure $next, string ...$modules)
    {
        $compte = Tenant::compte();
        if (!$compte) {
            return response()->json(['error' => 'Authentification requise.'], 401);
        }
        if ($compte->role === 'super_admin') {
            return $next($request);
        }

        $ent = $compte->entreprise_id ? \App\Models\Entreprise::find($compte->entreprise_id) : null;
        $actifs = array_merge([
            'raccordement' => true,
            'rh' => false,
            'comptabilite' => false,
            'reseau_ftth' => false,
        ], is_array($ent?->modules_actifs) ? $ent->modules_actifs : []);

        foreach ($modules as $mod) {
            if (!empty($actifs[$mod])) {
                return $next($request);
            }
        }

        $label = implode(' ou ', $modules);
        return response()->json([
            'error' => "Le module « {$label} » n'est pas activé pour votre organisation.",
            'module_requis' => $modules,
        ], 403);
    }
}
