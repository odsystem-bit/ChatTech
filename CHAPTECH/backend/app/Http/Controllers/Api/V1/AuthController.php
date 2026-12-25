<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\AuthToken;
use App\Models\Compte;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;

class AuthController extends Controller
{
    /**
     * POST /api/v1/auth/login — identifiant + mot de passe (§4).
     * Protection anti-brute-force par couple (identifiant + IP) compatible CGNAT mobile.
     */
    public function login(Request $request)
    {
        $request->validate([
            'identifiant' => 'required|string|max:120',
            'password' => 'required|string|max:200',
        ]);

        $idInput = trim($request->identifiant);
        $pwInput = trim($request->password);
        $throttleKey = 'ct_login:' . strtolower($idInput) . '|' . $request->ip();

        if (RateLimiter::tooManyAttempts($throttleKey, 8)) {
            $sec = RateLimiter::availableIn($throttleKey);
            AuditLog::ecrire('login_bloque_bruteforce', 'securite', null, [
                'identifiant' => $idInput,
                'ip' => $request->ip(),
                'retry_after_s' => $sec,
            ]);
            return response()->json([
                'error' => "Trop de tentatives échouées. Réessayez dans {$sec} secondes.",
            ], 429);
        }

        $compte = Compte::withoutGlobalScopes()
            ->whereNull('deleted_at')
            ->where('role', '!=', 'super_admin')
            ->where(function ($q) use ($idInput) {
                $q->whereRaw('LOWER(identifiant) = ?', [strtolower($idInput)])
                  ->orWhereRaw('LOWER(nom) = ?', [strtolower($idInput)]);
            })
            ->where('actif', true)
            ->orderByDesc('id')
            ->first();

        $valide = $compte
            && !empty($compte->password_hash)
            && password_verify($pwInput, (string) $compte->password_hash);

        // Compatibilité PIN personnel terrain (uniquement si le compte terrain ent=1 a encore son hash seed initial chef123/tech123)
        if (!$valide && $compte && (int) $compte->entreprise_id === 1 && !empty($compte->password_hash)) {
            $pinsTerrainInitiaux = [
                'rodolfo' => ['pin' => '4040', 'seed' => 'chef123'],
                'harold' => ['pin' => '8080', 'seed' => 'tech123'],
                'steve' => ['pin' => '6060', 'seed' => 'tech123'],
            ];
            $idfKey = strtolower((string) $compte->identifiant);
            if (isset($pinsTerrainInitiaux[$idfKey])) {
                $cfg = $pinsTerrainInitiaux[$idfKey];
                if ($pwInput === $cfg['pin'] && password_verify($cfg['seed'], (string) $compte->password_hash)) {
                    $valide = true;
                }
            }
        }

        if (!$compte || !$valide) {
            RateLimiter::hit($throttleKey, 300);
            AuditLog::ecrire('login_refuse', 'compte', $compte?->id, [
                'identifiant' => $idInput,
                'ip' => $request->ip(),
            ], $compte?->entreprise_id);
            return response()->json(['error' => 'Identifiants invalides'], 401);
        }

        RateLimiter::clear($throttleKey);
        return $this->emettreJeton($request, $compte);
    }

    /**
     * POST /api/v1/auth/plateforme/login — portail super-admin (§17.3).
     * Vérification cryptographique stricte par password_verify uniquement + verrouillage anti-brute-force.
     */
    public function loginPlateforme(Request $request)
    {
        $request->validate([
            'identifiant' => 'required|string|max:120',
            'password' => 'required|string|max:200',
        ]);

        $idInput = trim($request->identifiant);
        $pwInput = trim($request->password);
        $throttleKey = 'ct_superadmin_login:' . strtolower($idInput) . '|' . $request->ip();

        if (RateLimiter::tooManyAttempts($throttleKey, 5)) {
            $sec = RateLimiter::availableIn($throttleKey);
            AuditLog::ecrire('login_plateforme_bloque_bruteforce', 'securite', null, [
                'identifiant' => $idInput,
                'ip' => $request->ip(),
                'retry_after_s' => $sec,
            ]);
            return response()->json([
                'error' => "Protection sécurité Super Admin : réessayez dans {$sec} secondes.",
            ], 429);
        }

        $compte = Compte::withoutGlobalScopes()
            ->whereNull('deleted_at')
            ->where('role', 'super_admin')
            ->whereRaw('LOWER(identifiant) = ?', [strtolower($idInput)])
            ->where('actif', true)
            ->orderByDesc('id')
            ->first();

        $validePlateforme = $compte
            && !empty($compte->password_hash)
            && password_verify($pwInput, (string) $compte->password_hash);

        if (!$compte || !$validePlateforme) {
            RateLimiter::hit($throttleKey, 600);
            AuditLog::ecrire('login_plateforme_refuse', 'compte', $compte?->id, [
                'identifiant' => $idInput,
                'ip' => $request->ip(),
            ], $compte?->entreprise_id);
            return response()->json(['error' => 'Identifiants invalides'], 401);
        }

        RateLimiter::clear($throttleKey);
        return $this->emettreJeton($request, $compte);
    }

    /**
     * Jeton longue durée (90 j glissants, haché en base) + audit + réponse.
     */
    private function emettreJeton(Request $request, Compte $compte)
    {
        $plain = Str::random(64);
        AuthToken::create([
            'compte_id' => $compte->id,
            'token_hash' => hash('sha256', $plain),
            'appareil' => $request->header('User-Agent'),
            'expires_at' => now()->addDays(90),
        ]);

        AuditLog::ecrire('login', 'compte', $compte->id,
            ['appareil' => $request->header('User-Agent')], $compte->entreprise_id);

        $ent = $compte->entreprise_id ? \App\Models\Entreprise::find($compte->entreprise_id) : null;
        $modulesActifs = array_merge([
            'raccordement' => true,
            'rh' => false,
            'comptabilite' => false,
            'reseau_ftth' => false,
        ], is_array($ent?->modules_actifs) ? $ent->modules_actifs : []);

        return response()->json([
            'token' => $plain,
            'compte' => [
                'id' => $compte->id,
                'nom' => $compte->nom,
                'identifiant' => $compte->identifiant,
                'role' => $compte->role,
                'entreprise_id' => $compte->entreprise_id,
                'ville_id' => $compte->ville_id,
                'equipe_id' => $compte->equipe_id,
                'en_repos' => $compte->estEnReposAujourdHui(),
                'repos_motif' => $compte->repos_motif,
                'repos_fin' => $compte->repos_fin?->toDateString(),
                'modules_actifs' => $modulesActifs,
            ],
        ]);
    }

    /**
     * POST /api/v1/auth/logout — révocation immédiate du jeton courant.
     */
    public function logout(Request $request)
    {
        $token = $request->bearerToken();
        if ($token) {
            AuthToken::where('token_hash', hash('sha256', $token))
                ->update(['revoked_at' => now()]);
        }

        return response()->json(['ok' => true]);
    }
}
