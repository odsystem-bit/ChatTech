<?php

namespace App\Models;

use App\Support\Tenant\TenantModel;
use Illuminate\Database\Eloquent\SoftDeletes;

class Intervention extends TenantModel
{
    use SoftDeletes;

    public $incrementing = false;
    protected $keyType = 'string'; // UUID généré par l'app (§7)

    // Whitelist des champs modifiables via une opération set_champ (§16.2).
    // Tout champ hors liste est refusé — aucune écriture arbitraire.
    // NB : `statut` est volontairement ABSENT — il passe par l'op
    // `change_statut` qui déclenche la déduction de stock (§5).
    public const CHAMPS_EDITABLES = [
        // Client / rendez-vous
        'client_nom', 'client_tel', 'mobile', 'adresse', 'date', 'notes',
        'type_intervention', 'motif_sav', 'statut_sav', 'dossier_origine_id',
        // Technique ligne
        'etat', 'msan', 'fat_ref', 'latitude_fat', 'longitude_fat', 'fat_photo_url', 'port', 'ports_disponibles',
        'port_disponible', 'type_cable', 'depart_m', 'arrivee_m',
        'lineaire_m', 'puissance_fat_dbm', 'puissance_pto_dbm',
        'mac', 'sn', 'nb_poteaux_traverses', 'nb_poteaux_implantes',
        'nb_poteaux_armes',
        // Équipement posé
        'ont_sn', 'pto_qte', 'repeteur_wifi_qte', 'emplacement_ont',
        'client_confirme_emplacement', 'offre_souscrite',
        'remise_equipement_ok', 'materiel_pose',
        // Satisfaction
        'appreciation_satisfaction_libre', 'travaux_conformes',
        'emplacement_valide', 'travail_propre', 'service_teste',
        'service_fonctionne', 'explications_donnees', 'recommanderait',
        'accepte_recontact', 'qualite', 'delais', 'professionnalisme',
        'nom_client_declaration',
        // Signatures (uuid de la photo type 'signature')
        'signature_client', 'signature_technicien',
        // Progression terrain, GPS & métadonnées JSON
        'etape_terrain', 'motif_non_traite',
        'accepte_a', 'en_route_a', 'sur_place_a', 'cloture_a',
        'start_lat', 'start_lng', 'end_lat', 'end_lng',
        'fiches_custom_json',
    ];

    protected $fillable = [
        'id', 'entreprise_id', 'ville_id', 'equipe_id', 'cree_par', 'chef_nom',
        'type_intervention', 'motif_sav', 'statut_sav', 'dossier_origine_id',
        'client_nom', 'client_tel', 'mobile', 'adresse', 'statut', 'statut_distribution',
        'date', 'date_dossier', 'notes', 'motif_non_traite', 'dispatche_par', 'dispatche_le',
        'etat', 'msan', 'fat_ref', 'latitude_fat', 'longitude_fat', 'fat_photo_url', 'port',
        'ports_disponibles', 'port_disponible', 'type_cable',
        'depart_m', 'arrivee_m', 'lineaire_m', 'puissance_fat_dbm',
        'puissance_pto_dbm', 'mac', 'sn', 'nb_poteaux_traverses',
        'nb_poteaux_implantes', 'nb_poteaux_armes', 'ont_sn', 'pto_qte',
        'repeteur_wifi_qte', 'emplacement_ont', 'client_confirme_emplacement',
        'offre_souscrite', 'remise_equipement_ok', 'materiel_pose',
        'appreciation_satisfaction_libre', 'travaux_conformes',
        'emplacement_valide', 'travail_propre', 'service_teste',
        'service_fonctionne', 'explications_donnees', 'recommanderait',
        'accepte_recontact', 'qualite', 'delais', 'professionnalisme',
        'nom_client_declaration', 'signature_client', 'signature_technicien',
        'revision', 'materiel_deduit', 'modifie_par',
        'etape_terrain', 'accepte_a', 'en_route_a', 'sur_place_a', 'cloture_a',
        'gps_client_token', 'client_lat', 'client_lng', 'gps_client_precision_m', 'gps_client_recu_le',
        'start_lat', 'start_lng', 'end_lat', 'end_lng',
        'geofence_derogation', 'geofence_derogation_par', 'geofence_derogation_le', 'geofence_derogation_motif',
        'fiches_custom_json',
    ];

    protected $casts = [
        'date' => 'datetime',
        'date_dossier' => 'date',
        'dispatche_le' => 'datetime',
        'accepte_a' => 'datetime',
        'en_route_a' => 'datetime',
        'sur_place_a' => 'datetime',
        'cloture_a' => 'datetime',
        'materiel_deduit' => 'boolean',
        'materiel_pose' => 'array',
        'revision' => 'integer',
        'client_confirme_emplacement' => 'boolean',
        'remise_equipement_ok' => 'boolean',
        'travaux_conformes' => 'boolean',
        'emplacement_valide' => 'boolean',
        'travail_propre' => 'boolean',
        'service_teste' => 'boolean',
        'service_fonctionne' => 'boolean',
        'explications_donnees' => 'boolean',
        'recommanderait' => 'boolean',
        'accepte_recontact' => 'boolean',
        'latitude_fat' => 'float', 'longitude_fat' => 'float',
        'client_lat' => 'float', 'client_lng' => 'float',
        'start_lat' => 'float', 'start_lng' => 'float',
        'end_lat' => 'float', 'end_lng' => 'float',
        'gps_client_recu_le' => 'datetime',
        'geofence_derogation' => 'boolean',
        'geofence_derogation_le' => 'datetime',
        'depart_m' => 'float', 'arrivee_m' => 'float', 'lineaire_m' => 'float',
        'puissance_fat_dbm' => 'float', 'puissance_pto_dbm' => 'float',
        'ports_disponibles' => 'integer', 'port_disponible' => 'integer',
        'nb_poteaux_traverses' => 'integer', 'nb_poteaux_implantes' => 'integer',
        'nb_poteaux_armes' => 'integer', 'pto_qte' => 'integer',
        'repeteur_wifi_qte' => 'integer',
        'qualite' => 'integer', 'delais' => 'integer',
        'professionnalisme' => 'integer',
    ];

    protected $appends = ['nd'];

    public function getNdAttribute(): ?string
    {
        return $this->client_tel;
    }

    public function setNdAttribute(?string $value): void
    {
        $this->attributes['client_tel'] = $value;
    }

    public function ville()
    {
        return $this->belongsTo(Ville::class);
    }

    public function equipe()
    {
        return $this->belongsTo(Equipe::class);
    }

    public function dispatchePar()
    {
        return $this->belongsTo(Compte::class, 'dispatche_par');
    }

    public function pointsGps()
    {
        return $this->hasMany(PointGps::class);
    }

    public function photos()
    {
        return $this->hasMany(Photo::class);
    }

    public function scopeDuJour($query, ?string $date = null)
    {
        $d = $date ?: now()->toDateString();
        return $query->whereDate('date_dossier', $d);
    }

    public function scopeADispatcher($query)
    {
        return $query->where('statut_distribution', 'a_dispatcher');
    }

    public function scopePourVille($query, ?int $villeId)
    {
        if ($villeId) {
            return $query->where('ville_id', $villeId);
        }
        return $query;
    }

    public function scopeAnterieursNonClotures($query, ?string $date = null)
    {
        $d = $date ?: now()->toDateString();
        return $query->whereDate('date_dossier', '<', $d)
            ->whereNotIn('statut_distribution', ['termine']);
    }

    /**
     * Compare-and-swap §16.3 : incrémente la révision SEULEMENT si la
     * révision attendue correspond. Retourne false en cas de conflit —
     * le client devra refaire un pull de delta puis rejouer ses ops.
     */
    public function bumpRevision(int $expectedRevision, ?int $par = null): bool
    {
        $affected = static::where('id', $this->id)
            ->where('revision', $expectedRevision)
            ->update([
                'revision' => $expectedRevision + 1,
                'modifie_par' => $par,
            ]);
        if ($affected > 0) {
            $this->revision = $expectedRevision + 1;
            $this->modifie_par = $par;
            return true;
        }
        return false;
    }

    protected static function booted(): void
    {
        parent::booted();

        static::saved(function (Intervention $i) {
            $num = strtoupper(trim((string) ($i->client_tel ?: '')));
            if ($num === '' || strlen($num) < 4) {
                return;
            }
            // Synchroniser automatiquement la ligne abonné avec son FAT/PBO & Port dès que le raccordement est renseigné ou clôturé
            $estClos = in_array($i->statut, ['termine', 'cloture', 'valide'], true)
                || $i->statut_distribution === 'termine';
            if (!$estClos && empty($i->fat_ref)) {
                return;
            }
            try {
                $pboCode = $i->fat_ref ? trim((string) $i->fat_ref) : null;
                $cableCode = $pboCode
                    ? \Illuminate\Support\Facades\DB::table('ftth_equipements')->where('code', $pboCode)->value('cable_code')
                    : null;
                $villeNom = $i->ville_id
                    ? (\Illuminate\Support\Facades\DB::table('villes')->where('id', $i->ville_id)->value('nom') ?: 'Matoto')
                    : 'Matoto';

                \Illuminate\Support\Facades\DB::table('abonne_lignes')->updateOrInsert(
                    ['numero_ligne' => $num],
                    [
                        'entreprise_id' => $i->entreprise_id,
                        'nom_abonne' => $i->client_nom ?: 'Client Fibre',
                        'telephone' => $i->mobile ?: $i->client_tel,
                        'ville_zone' => $villeNom,
                        'quartier' => $i->adresse,
                        'pbo_code' => $pboCode,
                        'pbo_port' => is_numeric($i->port) ? (int) $i->port : null,
                        'cable_code' => $cableCode,
                        'statut' => 'actif',
                        'updated_at' => now(),
                        'created_at' => now(),
                    ]
                );
            } catch (\Throwable $e) {
                // Ne jamais bloquer une sauvegarde terrain
            }
        });
    }
}
