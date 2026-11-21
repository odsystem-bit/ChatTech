<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class Paiement extends TenantModel
{
    protected $table = 'paiements';

    protected $fillable = [
        'entreprise_id',
        'montant',
        'devise',
        'reference_moneroo',
        'checkout_url',
        'statut',
        'periode_mois',
        'nb_equipes',
        'paye_le',
    ];

    protected $casts = [
        'montant' => 'integer',
        'periode_mois' => 'integer',
        'nb_equipes' => 'integer',
        'paye_le' => 'datetime',
    ];

    public function entreprise()
    {
        return $this->belongsTo(Entreprise::class);
    }
}
