<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class FtthRoutingFibre extends TenantModel
{
    protected $table = 'ftth_routing_fibres';

    protected $fillable = [
        'entreprise_id', 'sro_code', 'odb', 'olt_name', 'olt_carte', 'olt_port',
        'transport_cable', 'transport_tube', 'transport_fibre',
        'splitter_name', 'splitter_output', 'odf_name', 'odf_port', 'projet',
        'cable_entrant', 'tube_entrant', 'fibre_entrant', 'action', 'objet_nom',
        'cable_sortant', 'tube_sortant', 'fibre_sortant', 'pbo_destination',
        'ordre_saut', 'source',
    ];

    protected $casts = [
        'transport_tube' => 'integer',
        'transport_fibre' => 'integer',
        'tube_entrant' => 'integer',
        'fibre_entrant' => 'integer',
        'tube_sortant' => 'integer',
        'fibre_sortant' => 'integer',
        'ordre_saut' => 'integer',
    ];
}
