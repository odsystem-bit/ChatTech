<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;
use Illuminate\Database\Eloquent\SoftDeletes;

class Equipe extends TenantModel
{
    use SoftDeletes;

    protected $fillable = [
        'entreprise_id', 'ville_id', 'nom', 'chef_compte_id', 'actif',
        'en_repos', 'repos_motif', 'repos_debut', 'repos_fin',
    ];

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

    public function chef()
    {
        return $this->belongsTo(Compte::class, 'chef_compte_id');
    }

    public function comptes()
    {
        return $this->hasMany(Compte::class);
    }
}
