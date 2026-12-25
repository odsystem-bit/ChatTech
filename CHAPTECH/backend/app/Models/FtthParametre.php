<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class FtthParametre extends TenantModel
{
    protected $table = 'ftth_parametres';

    protected $fillable = [
        'entreprise_id', 'seuil_alerte_joints', 'seuil_alerte_pannes',
        'garantie_jours_defaut', 'mode_materiel_defaut',
    ];

    protected $casts = [
        'seuil_alerte_joints' => 'integer',
        'seuil_alerte_pannes' => 'integer',
        'garantie_jours_defaut' => 'integer',
    ];
}
