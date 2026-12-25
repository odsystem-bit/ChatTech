<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('comptes', 'prestataire_compte_id')) {
            Schema::table('comptes', function (Blueprint $table) {
                $table->unsignedBigInteger('prestataire_compte_id')->nullable()->after('equipe_id');
                $table->index(['entreprise_id', 'prestataire_compte_id'], 'idx_comptes_prestataire');
            });
        }

        if (!Schema::hasTable('ftth_parametres')) {
            Schema::create('ftth_parametres', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->unique();
                $table->unsignedSmallInteger('seuil_alerte_joints')->default(3);
                $table->unsignedSmallInteger('seuil_alerte_pannes')->default(5);
                $table->unsignedSmallInteger('garantie_jours_defaut')->default(60);
                $table->string('mode_materiel_defaut', 30)->default('stock_tampon');
                $table->timestamps();
            });
        }

        if (!Schema::hasTable('ftth_zones')) {
            Schema::create('ftth_zones', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id');
                $table->string('type', 20)->default('sro'); // nro, sro, zi
                $table->string('code', 120);
                $table->string('nom', 180)->nullable();
                $table->string('parent_code', 120)->nullable();
                $table->unsignedInteger('nb_el_zone')->default(0);
                $table->boolean('valide')->default(true);
                $table->decimal('latitude', 11, 7)->nullable();
                $table->decimal('longitude', 11, 7)->nullable();
                $table->longText('geometrie_json')->nullable();
                $table->string('source', 30)->default('console');
                $table->json('meta_json')->nullable();
                $table->timestamps();

                $table->unique(['entreprise_id', 'type', 'code'], 'uq_ftth_zones_code');
                $table->index(['entreprise_id', 'type', 'parent_code'], 'idx_ftth_zones_parent');
            });
        }

        if (!Schema::hasTable('ftth_cables')) {
            Schema::create('ftth_cables', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id');
                $table->string('code_cable', 140);
                $table->string('sro_code', 80)->nullable();
                $table->string('trunk', 60)->nullable();
                $table->string('fonction', 40)->default('DISTRIBUTION'); // TRANSPORT, TRUNK, DISTRIBUTION
                $table->unsignedSmallInteger('capacite')->default(12);
                $table->decimal('longueur_m', 10, 2)->default(0);
                $table->string('marqueur_debut', 60)->nullable();
                $table->string('marqueur_fin', 60)->nullable();
                $table->string('statut', 40)->default('Installé');
                $table->text('commentaires')->nullable();
                $table->longText('geometrie_json')->nullable();
                $table->unsignedSmallInteger('nb_joints')->default(0);
                $table->unsignedSmallInteger('nb_pannes')->default(0);
                $table->string('source', 30)->default('console');
                $table->unsignedBigInteger('created_by_compte_id')->nullable();
                $table->timestamps();

                $table->unique(['entreprise_id', 'code_cable'], 'uq_ftth_cables_code');
                $table->index(['entreprise_id', 'sro_code', 'fonction'], 'idx_ftth_cables_sro');
            });
        }

        if (!Schema::hasTable('ftth_equipements')) {
            Schema::create('ftth_equipements', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id');
                $table->string('type', 30); // spc, pbo, pbi, poteau, point_difficulte, croix
                $table->string('code', 140);
                $table->string('sro_code', 80)->nullable();
                $table->string('trunk', 60)->nullable();
                $table->unsignedSmallInteger('capacite')->default(0);
                $table->unsignedSmallInteger('ports_total')->default(8);
                $table->unsignedSmallInteger('ports_utilises')->default(0);
                $table->string('cable_code', 140)->nullable();
                $table->string('fibre_range', 60)->nullable();
                $table->string('pole_id', 100)->nullable();
                $table->string('zi_code', 100)->nullable();
                $table->decimal('latitude', 11, 7)->nullable();
                $table->decimal('longitude', 11, 7)->nullable();
                $table->string('statut', 40)->default('Installé');
                $table->string('rot_image_path', 255)->nullable();
                $table->json('photos_json')->nullable();
                $table->json('attributes_json')->nullable();
                $table->unsignedSmallInteger('nb_pannes')->default(0);
                $table->string('source', 30)->default('console');
                $table->unsignedBigInteger('created_by_compte_id')->nullable();
                $table->timestamps();

                $table->unique(['entreprise_id', 'type', 'code'], 'uq_ftth_equipements_code');
                $table->index(['entreprise_id', 'type', 'sro_code'], 'idx_ftth_eq_type_sro');
                $table->index(['entreprise_id', 'pole_id'], 'idx_ftth_eq_pole');
            });
        }

        if (!Schema::hasTable('ftth_routing_fibres')) {
            Schema::create('ftth_routing_fibres', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id');
                $table->string('sro_code', 80)->nullable();
                $table->string('odb', 100)->nullable();
                $table->string('olt_name', 100)->nullable();
                $table->string('olt_carte', 40)->nullable();
                $table->string('olt_port', 40)->nullable();
                $table->string('transport_cable', 140)->nullable();
                $table->unsignedTinyInteger('transport_tube')->nullable();
                $table->unsignedSmallInteger('transport_fibre')->nullable();
                $table->string('splitter_name', 120)->nullable();
                $table->string('splitter_output', 30)->nullable();
                $table->string('odf_name', 120)->nullable();
                $table->string('odf_port', 40)->nullable();
                $table->string('projet', 40)->default('FTTH');
                $table->string('cable_entrant', 140)->nullable();
                $table->unsignedTinyInteger('tube_entrant')->nullable();
                $table->unsignedSmallInteger('fibre_entrant')->nullable();
                $table->string('action', 40)->default('Splice'); // Splice, No Cut, En attente, Joint
                $table->string('objet_nom', 140)->nullable(); // SPC ou PBO
                $table->string('cable_sortant', 140)->nullable();
                $table->unsignedTinyInteger('tube_sortant')->nullable();
                $table->unsignedSmallInteger('fibre_sortant')->nullable();
                $table->string('pbo_destination', 140)->nullable();
                $table->unsignedTinyInteger('ordre_saut')->default(1);
                $table->string('source', 30)->default('import_xlsx');
                $table->timestamps();

                $table->index(['entreprise_id', 'objet_nom'], 'idx_ftth_rt_objet');
                $table->index(['entreprise_id', 'pbo_destination'], 'idx_ftth_rt_pbo');
                $table->index(['entreprise_id', 'sro_code', 'cable_entrant'], 'idx_ftth_rt_sro_cable');
            });
        }

        if (!Schema::hasTable('ftth_tickets_maintenance')) {
            Schema::create('ftth_tickets_maintenance', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id');
                $table->string('reference', 60);
                $table->string('sro_code', 80)->nullable();
                $table->string('element_type', 30)->default('cable'); // cable, spc, pbo, poteau, autre
                $table->unsignedBigInteger('element_id')->nullable();
                $table->string('element_code', 140)->nullable();
                $table->string('priorite', 20)->default('haute'); // critique, haute, normale
                $table->string('statut', 30)->default('ouvert'); // ouvert, assigne, en_route, sur_place, diagnostique, repare, cloture, rejete
                $table->string('cause', 40)->default('cable_coupe');
                $table->string('titre', 200);
                $table->text('description')->nullable();
                $table->text('diagnostic')->nullable();
                $table->text('travaux_effectues')->nullable();
                $table->decimal('latitude', 11, 7)->nullable();
                $table->decimal('longitude', 11, 7)->nullable();
                $table->unsignedBigInteger('cree_par_compte_id')->nullable();
                $table->unsignedBigInteger('prestataire_compte_id')->nullable();
                $table->unsignedBigInteger('technicien_compte_id')->nullable();
                $table->unsignedBigInteger('equipe_id')->nullable();
                $table->json('photos_avant_json')->nullable();
                $table->json('photos_apres_json')->nullable();
                $table->string('photo_plan_soudure', 255)->nullable();
                $table->string('photo_jarretierage_sro', 255)->nullable();
                $table->json('materiel_consomme_json')->nullable();
                $table->string('mode_materiel', 30)->default('stock_tampon');
                $table->string('requisition_statut', 30)->default('aucune');
                $table->boolean('est_sous_garantie')->default(false);
                $table->unsignedBigInteger('ticket_garantie_parent_id')->nullable();
                $table->unsignedSmallInteger('garantie_jours')->default(60);
                $table->date('garantie_jusqu_au')->nullable();
                $table->timestamp('debut_route_at')->nullable();
                $table->timestamp('arrivee_site_at')->nullable();
                $table->timestamp('repare_at')->nullable();
                $table->timestamp('cloture_at')->nullable();
                $table->unsignedBigInteger('valide_par_compte_id')->nullable();
                $table->timestamps();

                $table->unique(['entreprise_id', 'reference'], 'uq_ftth_tickets_ref');
                $table->index(['entreprise_id', 'statut', 'prestataire_compte_id'], 'idx_ftth_tickets_statut');
                $table->index(['entreprise_id', 'element_type', 'element_code'], 'idx_ftth_tickets_element');
            });
        }

        if (!Schema::hasTable('ftth_joints')) {
            Schema::create('ftth_joints', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id');
                $table->unsignedBigInteger('cable_id')->nullable();
                $table->string('code_cable', 140);
                $table->unsignedBigInteger('ticket_id')->nullable();
                $table->string('code_joint', 140);
                $table->decimal('latitude', 11, 7)->nullable();
                $table->decimal('longitude', 11, 7)->nullable();
                $table->string('marqueur_cable', 60)->nullable();
                $table->decimal('longueur_remplacee_m', 10, 2)->default(0);
                $table->string('cause', 60)->nullable();
                $table->string('photo_plan_soudure', 255)->nullable();
                $table->unsignedBigInteger('pose_par_compte_id')->nullable();
                $table->unsignedBigInteger('prestataire_compte_id')->nullable();
                $table->timestamp('pose_le')->nullable();
                $table->date('garantie_jusqu_au')->nullable();
                $table->text('notes')->nullable();
                $table->timestamps();

                $table->index(['entreprise_id', 'code_cable'], 'idx_ftth_joints_cable');
                $table->index(['entreprise_id', 'ticket_id'], 'idx_ftth_joints_ticket');
            });
        }

        if (!Schema::hasTable('ftth_stock_tampon')) {
            Schema::create('ftth_stock_tampon', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id');
                $table->unsignedBigInteger('prestataire_compte_id');
                $table->string('article_code', 80);
                $table->string('article_nom', 180);
                $table->string('unite', 30)->default('u');
                $table->decimal('quantite_dotee', 12, 2)->default(0);
                $table->decimal('quantite_consommee', 12, 2)->default(0);
                $table->decimal('quantite_restante', 12, 2)->default(0);
                $table->decimal('seuil_alerte', 12, 2)->default(2);
                $table->string('periode_mois', 7); // YYYY-MM
                $table->unsignedBigInteger('updated_by_compte_id')->nullable();
                $table->timestamps();

                $table->unique(['entreprise_id', 'prestataire_compte_id', 'article_code', 'periode_mois'], 'uq_ftth_stock_tampon');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('ftth_stock_tampon');
        Schema::dropIfExists('ftth_joints');
        Schema::dropIfExists('ftth_tickets_maintenance');
        Schema::dropIfExists('ftth_routing_fibres');
        Schema::dropIfExists('ftth_equipements');
        Schema::dropIfExists('ftth_cables');
        Schema::dropIfExists('ftth_zones');
        Schema::dropIfExists('ftth_parametres');

        if (Schema::hasColumn('comptes', 'prestataire_compte_id')) {
            Schema::table('comptes', function (Blueprint $table) {
                $table->dropIndex('idx_comptes_prestataire');
                $table->dropColumn('prestataire_compte_id');
            });
        }
    }
};
