<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;

class FtthTicketMaintenance extends TenantModel
{
    protected $table = 'ftth_tickets_maintenance';

    protected $fillable = [
        'entreprise_id', 'ville_zone', 'reference', 'sro_code', 'element_type', 'element_id',
        'element_code', 'tube_assigne', 'fibre_assignee', 'tube_reel', 'fibre_reelle', 'port_assigne',
        'motif_changement_brin', 'brin_change_par_compte_id', 'brin_valide_gfo',
        'priorite', 'statut', 'cause', 'titre', 'description',
        'diagnostic', 'travaux_effectues', 'latitude', 'longitude',
        'distance_otdr_m', 'poteau_proche_code',
        'cree_par_compte_id', 'prestataire_compte_id', 'technicien_compte_id',
        'equipe_id', 'photos_avant_json', 'photos_apres_json',
        'photo_plan_soudure', 'photo_jarretierage_sro', 'materiel_consomme_json',
        'mode_materiel', 'requisition_statut', 'est_sous_garantie',
        'ticket_garantie_parent_id', 'garantie_jours', 'garantie_jusqu_au',
        'debut_route_at', 'arrivee_site_at', 'repare_at', 'cloture_at',
        'valide_par_compte_id',
    ];

    protected $casts = [
        'latitude' => 'float',
        'longitude' => 'float',
        'tube_assigne' => 'integer',
        'fibre_assignee' => 'integer',
        'tube_reel' => 'integer',
        'fibre_reelle' => 'integer',
        'port_assigne' => 'integer',
        'distance_otdr_m' => 'float',
        'brin_valide_gfo' => 'boolean',
        'photos_avant_json' => 'array',
        'photos_apres_json' => 'array',
        'materiel_consomme_json' => 'array',
        'est_sous_garantie' => 'boolean',
        'garantie_jours' => 'integer',
        'garantie_jusqu_au' => 'date:Y-m-d',
        'debut_route_at' => 'datetime',
        'arrivee_site_at' => 'datetime',
        'repare_at' => 'datetime',
        'cloture_at' => 'datetime',
    ];

    public function prestataire()
    {
        return $this->belongsTo(Compte::class, 'prestataire_compte_id');
    }

    public function technicien()
    {
        return $this->belongsTo(Compte::class, 'technicien_compte_id');
    }

    public function createur()
    {
        return $this->belongsTo(Compte::class, 'cree_par_compte_id');
    }
}
