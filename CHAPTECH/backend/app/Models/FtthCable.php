<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class FtthCable extends TenantModel
{
    protected $table = 'ftth_cables';

    protected $fillable = [
        'entreprise_id', 'ville_zone', 'code_cable', 'sro_code', 'trunk', 'fonction',
        'capacite', 'longueur_m', 'marqueur_debut', 'marqueur_fin',
        'statut', 'commentaires', 'geometrie_json', 'nb_joints',
        'nb_pannes', 'source', 'created_by_compte_id',
    ];

    protected $casts = [
        'capacite' => 'integer',
        'longueur_m' => 'float',
        'nb_joints' => 'integer',
        'nb_pannes' => 'integer',
    ];

    public function joints()
    {
        return $this->hasMany(FtthJoint::class, 'cable_id');
    }
}
