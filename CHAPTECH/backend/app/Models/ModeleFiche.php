<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ModeleFiche extends Model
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
