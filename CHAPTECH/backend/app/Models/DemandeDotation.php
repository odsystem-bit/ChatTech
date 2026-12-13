<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class DemandeDotation extends TenantModel
{
    protected $table = 'demandes_dotation';

    protected $fillable = [
        'entreprise_id',
        'equipe_id',
        'ville_id',
        'reference',
        'statut',
        'demandeur_id',
        'note_demande',
        'de_type',
        'de_id',
        'gestionnaire_id',
        'note_gestionnaire',
        'bordereau_emis_le',
        'signe_par_id',
        'signature_chef',
        'photo_lot_url',
        'lat_signature',
        'lng_signature',
        'signe_le',
        'conteste_le',
        'motif_contestation',
        'hash_integrite',
    ];

    protected $casts = [
        'bordereau_emis_le' => 'datetime',
        'signe_le' => 'datetime',
        'conteste_le' => 'datetime',
    ];

    public function equipe()
    {
        return $this->belongsTo(Equipe::class, 'equipe_id')->withoutGlobalScopes()->withTrashed();
    }

    public function ville()
    {
        return $this->belongsTo(Ville::class, 'ville_id')->withoutGlobalScopes();
    }

    public function demandeur()
    {
        return $this->belongsTo(Compte::class, 'demandeur_id')->withoutGlobalScopes()->withTrashed();
    }

    public function gestionnaire()
    {
        return $this->belongsTo(Compte::class, 'gestionnaire_id')->withoutGlobalScopes()->withTrashed();
    }

    public function signataire()
    {
        return $this->belongsTo(Compte::class, 'signe_par_id')->withoutGlobalScopes()->withTrashed();
    }

    public function lignes()
    {
        return $this->hasMany(DemandeDotationLigne::class, 'demande_dotation_id');
    }
}
