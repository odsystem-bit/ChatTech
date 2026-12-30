<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class ModeleFiche extends TenantModel
{
    protected $table = 'modeles_fiches';

    protected $fillable = [
        'entreprise_id',
        'code',
        'titre',
        'description',
        'type',
        'actif',
        'ordre',
        'schema_json',
    ];

    protected $casts = [
        'actif' => 'boolean',
        'ordre' => 'integer',
        'schema_json' => 'array',
    ];
}
