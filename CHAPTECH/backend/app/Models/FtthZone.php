<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class FtthZone extends TenantModel
{
    protected $table = 'ftth_zones';

    protected $fillable = [
        'entreprise_id', 'ville_zone', 'type', 'code', 'nom', 'parent_code',
        'nb_el_zone', 'valide', 'latitude', 'longitude',
        'geometrie_json', 'source', 'meta_json',
    ];

    protected $casts = [
        'valide' => 'boolean',
        'nb_el_zone' => 'integer',
        'latitude' => 'float',
        'longitude' => 'float',
        'meta_json' => 'array',
    ];
}
