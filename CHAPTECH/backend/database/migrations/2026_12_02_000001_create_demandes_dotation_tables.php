<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('demandes_dotation')) {
            Schema::create('demandes_dotation', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->index();
                $table->unsignedBigInteger('equipe_id')->index();
                $table->unsignedBigInteger('ville_id')->nullable()->index();
                $table->string('reference', 40)->unique();
                $table->string('statut', 32)->default('soumise')->index(); // soumise, bordereau_emis, signee_validee, contestee, annulee
                $table->unsignedBigInteger('demandeur_id');
                $table->text('note_demande')->nullable();

                $table->string('de_type', 20)->nullable(); // central | ville
                $table->unsignedBigInteger('de_id')->default(0);
                $table->unsignedBigInteger('gestionnaire_id')->nullable();
                $table->text('note_gestionnaire')->nullable();
                $table->timestamp('bordereau_emis_le')->nullable();

                $table->unsignedBigInteger('signe_par_id')->nullable();
                $table->longText('signature_chef')->nullable();
                $table->string('photo_lot_url', 255)->nullable();
                $table->decimal('lat_signature', 10, 7)->nullable();
                $table->decimal('lng_signature', 10, 7)->nullable();
                $table->timestamp('signe_le')->nullable();

                $table->timestamp('conteste_le')->nullable();
                $table->text('motif_contestation')->nullable();
                $table->string('hash_integrite', 64)->nullable();
                $table->timestamps();
            });
        }

        if (!Schema::hasTable('demande_dotation_lignes')) {
            Schema::create('demande_dotation_lignes', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('demande_dotation_id')->index();
                $table->unsignedBigInteger('article_id')->index();
                $table->integer('quantite_demandee')->default(0);
                $table->integer('quantite_accordee')->nullable();
                $table->integer('quantite_recue_declaree')->nullable();
                $table->string('remarque', 255)->nullable();
                $table->timestamps();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('demande_dotation_lignes');
        Schema::dropIfExists('demandes_dotation');
    }
};
