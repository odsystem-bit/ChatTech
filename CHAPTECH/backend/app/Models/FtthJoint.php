<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class FtthJoint extends TenantModel
{
    protected $table = 'ftth_joints';

    protected $fillable = [
        'entreprise_id', 'cable_id', 'code_cable', 'ticket_id', 'code_joint',
        'latitude', 'longitude', 'marqueur_cable', 'longueur_remplacee_m',
        'cause', 'photo_plan_soudure', 'pose_par_compte_id', 'prestataire_compte_id',
        'pose_le', 'garantie_jusqu_au', 'notes',
    ];

    protected $casts = [
        'latitude' => 'float',
        'longitude' => 'float',
        'longueur_remplacee_m' => 'float',
        'pose_le' => 'datetime',
        'garantie_jusqu_au' => 'date:Y-m-d',
    ];

    public function prestataire()
    {
        return $this->belongsTo(Compte::class, 'prestataire_compte_id');
    }
}
