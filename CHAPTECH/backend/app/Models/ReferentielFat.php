<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class ReferentielFat extends TenantModel
{
    protected $table = 'referentiel_fats';
    public $incrementing = true;
    public $timestamps = true;

    protected $fillable = [
        'entreprise_id',
        'reference',
        'ville',
        'quartier',
        'latitude',
        'longitude',
        'capacite_ports',
        'ports_occupes',
        'photo_url',
        'dernier_technicien',
        'derniere_equipe',
        'derniere_maj_at',
        'notes',
    ];

    protected $casts = [
        'latitude' => 'float',
        'longitude' => 'float',
        'capacite_ports' => 'integer',
        'ports_occupes' => 'integer',
        'ports_disponibles' => 'integer',
        'cree_le' => 'datetime',
        'mis_a_jour_le' => 'datetime',
    ];
}
