<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class FtthEquipement extends TenantModel
{
    protected $table = 'ftth_equipements';

    protected $fillable = [
        'entreprise_id', 'ville_zone', 'type', 'code', 'sro_code', 'trunk',
        'capacite', 'ports_total', 'ports_utilises', 'cable_code',
        'fibre_range', 'pole_id', 'zi_code', 'latitude', 'longitude',
        'statut', 'rot_image_path', 'photos_json', 'attributes_json',
        'nb_pannes', 'source', 'created_by_compte_id',
    ];

    protected $casts = [
        'capacite' => 'integer',
        'ports_total' => 'integer',
        'ports_utilises' => 'integer',
        'latitude' => 'float',
        'longitude' => 'float',
        'photos_json' => 'array',
        'attributes_json' => 'array',
        'nb_pannes' => 'integer',
    ];
}
