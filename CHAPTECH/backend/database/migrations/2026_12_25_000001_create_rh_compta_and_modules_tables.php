<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('entreprises', function (Blueprint $table) {
            if (!Schema::hasColumn('entreprises', 'modules_actifs')) {
                $table->json('modules_actifs')->nullable()->after('epi_obligatoire');
            }
        });

        if (!Schema::hasTable('rh_dossiers_employes')) {
            Schema::create('rh_dossiers_employes', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->index();
                $table->unsignedBigInteger('compte_id')->unique();
                $table->string('poste', 120)->nullable();
                $table->string('type_contrat', 40)->default('CDD'); // CDI, CDD, Stage, Prestation
                $table->date('date_arrivee')->nullable();
                $table->date('date_debut_contrat')->nullable();
                $table->date('date_fin_contrat')->nullable()->index();
                $table->decimal('salaire_base', 12, 2)->default(0);
                $table->boolean('cnss_inscrit')->default(false);
                $table->string('numero_cnss', 80)->nullable();
                $table->integer('jours_conges_annuels')->default(24);
                $table->integer('jours_conges_pris')->default(0);
                $table->integer('jours_conges_non_payes')->default(0);
                $table->string('derniere_evaluation_note', 40)->nullable();
                $table->date('derniere_evaluation_date')->nullable();
                $table->text('notes_rh')->nullable();
                $table->json('documents_json')->nullable(); // { photo_id, acte_naissance, cv, contrat }
                $table->timestamps();
            });
        }

        if (!Schema::hasTable('rh_fiches_paie')) {
            Schema::create('rh_fiches_paie', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->index();
                $table->unsignedBigInteger('compte_id')->index();
                $table->string('mois', 7)->index(); // YYYY-MM
                $table->decimal('salaire_base', 12, 2)->default(0);
                $table->decimal('primes', 12, 2)->default(0);
                $table->decimal('retenues', 12, 2)->default(0);
                $table->decimal('cnss_salarie', 12, 2)->default(0);
                $table->decimal('net_a_payer', 12, 2)->default(0);
                $table->string('statut', 30)->default('brouillon'); // brouillon, validee, payee
                $table->date('date_paiement')->nullable();
                $table->string('notes', 255)->nullable();
                $table->unsignedBigInteger('cree_par')->nullable();
                $table->timestamps();
            });
        }

        if (!Schema::hasTable('rh_alertes_effectif')) {
            Schema::create('rh_alertes_effectif', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->index();
                $table->unsignedBigInteger('cree_par')->nullable();
                $table->string('poste_recherche', 120);
                $table->integer('nombre_postes')->default(1);
                $table->string('urgence', 30)->default('normale'); // normale, urgente
                $table->string('motif', 255)->nullable();
                $table->string('statut', 30)->default('ouverte'); // ouverte, en_cours, cloturee
                $table->timestamps();
            });
        }

        if (!Schema::hasTable('compta_projets')) {
            Schema::create('compta_projets', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->index();
                $table->string('nom', 150);
                $table->string('activite', 60)->default('raccordement_client'); // raccordement_client, maintenance_reseau, deploiement, it, autre
                $table->string('client_nom', 150)->nullable();
                $table->decimal('montant_facture', 14, 2)->default(0);
                $table->string('statut', 30)->default('en_cours'); // en_cours, facture, solde
                $table->date('date_debut')->nullable();
                $table->date('date_fin')->nullable();
                $table->text('notes')->nullable();
                $table->timestamps();
            });
        }

        if (!Schema::hasTable('compta_pieces')) {
            Schema::create('compta_pieces', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->index();
                $table->unsignedBigInteger('projet_id')->nullable()->index();
                $table->string('activite', 60)->default('raccordement_client');
                $table->string('type', 20)->default('depense'); // depense, recette
                $table->string('categorie', 60)->default('materiel'); // materiel, carburant, salaire, loyer, facture_client, divers
                $table->string('libelle', 200);
                $table->decimal('montant', 14, 2);
                $table->date('date_piece')->index();
                $table->string('numero_facture_normalisee', 100)->nullable();
                $table->string('justificatif_url', 255)->nullable();
                $table->string('justificatif_nom', 150)->nullable();
                $table->unsignedBigInteger('saisi_par')->nullable();
                $table->timestamps();
            });
        }

        if (!Schema::hasTable('compta_obligations_fiscales')) {
            Schema::create('compta_obligations_fiscales', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->index();
                $table->string('type', 40); // impot, irf, patente, cnss, tva, autre
                $table->string('periode', 30); // ex: 2026-12 ou 2026
                $table->decimal('montant', 14, 2)->default(0);
                $table->date('date_echeance')->nullable();
                $table->string('statut', 30)->default('a_payer'); // a_payer, paye, en_retard
                $table->date('date_paiement')->nullable();
                $table->string('reference_paiement', 120)->nullable();
                $table->string('notes', 255)->nullable();
                $table->timestamps();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('compta_obligations_fiscales');
        Schema::dropIfExists('compta_pieces');
        Schema::dropIfExists('compta_projets');
        Schema::dropIfExists('rh_alertes_effectif');
        Schema::dropIfExists('rh_fiches_paie');
        Schema::dropIfExists('rh_dossiers_employes');
        Schema::table('entreprises', function (Blueprint $table) {
            if (Schema::hasColumn('entreprises', 'modules_actifs')) {
                $table->dropColumn('modules_actifs');
            }
        });
    }
};
