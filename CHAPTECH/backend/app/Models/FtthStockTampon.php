<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class FtthStockTampon extends TenantModel
{
    protected $table = 'ftth_stock_tampon';

    protected $fillable = [
        'entreprise_id', 'prestataire_compte_id', 'article_code', 'article_nom',
        'unite', 'quantite_dotee', 'quantite_consommee', 'quantite_restante',
        'seuil_alerte', 'periode_mois', 'updated_by_compte_id',
    ];

    protected $casts = [
        'quantite_dotee' => 'float',
        'quantite_consommee' => 'float',
        'quantite_restante' => 'float',
        'seuil_alerte' => 'float',
    ];

    public function prestataire()
    {
        return $this->belongsTo(Compte::class, 'prestataire_compte_id');
    }
}
