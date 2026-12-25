<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;
use Illuminate\Database\Eloquent\SoftDeletes;

class Compte extends TenantModel
{
    use SoftDeletes;

    public const ROLES = [
        'super_admin', 'admin', 'coordonnateur', 'superviseur',
        'gestionnaire', 'conformite', 'rh', 'comptable',
        'gfo', 'prestataire', 'logistique', 'moona',
        'chef', 'technicien',
    ];

    protected $fillable = [
        'entreprise_id', 'ville_id', 'equipe_id', 'prestataire_compte_id', 'identifiant', 'nom',
        'password_hash', 'role', 'actif', 'en_repos', 'repos_motif',
        'repos_debut', 'repos_fin', 'fcm_token', 'fcm_platform',
    ];

    protected $hidden = ['password_hash'];

    protected $casts = [
        'actif' => 'boolean',
        'en_repos' => 'boolean',
        'repos_debut' => 'date:Y-m-d',
        'repos_fin' => 'date:Y-m-d',
    ];

    public function estEnReposAujourdHui(): bool
    {
        if (!$this->en_repos) {
            return false;
        }
        $today = now()->toDateString();
        if ($this->repos_debut && $today < $this->repos_debut->toDateString()) {
            return false;
        }
        if ($this->repos_fin && $today > $this->repos_fin->toDateString()) {
            return false;
        }
        return true;
    }

    public function ville()
    {
        return $this->belongsTo(Ville::class);
    }

    public function isDeBase(): bool
    {
        return empty($this->ville_id) || in_array($this->role, ['super_admin', 'admin', 'gestionnaire'], true);
    }

    public function isDeVille(): bool
    {
        return !empty($this->ville_id) && !in_array($this->role, ['super_admin', 'admin', 'gestionnaire'], true);
    }

    public function peutAgirSurVille(?int $villeId): bool
    {
        if ($this->isDeBase() || in_array($this->role, ['super_admin', 'admin', 'gestionnaire'], true)) {
            return true;
        }
        return (int) $this->ville_id === (int) $villeId;
    }

    public function equipe()
    {
        return $this->belongsTo(Equipe::class);
    }

    public function entreprise()
    {
        return $this->belongsTo(Entreprise::class);
    }

    public function tokens()
    {
        return $this->hasMany(AuthToken::class);
    }
}
