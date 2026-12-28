<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        if (!Schema::hasTable('abonne_lignes')) {
            Schema::create('abonne_lignes', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->index();
                $table->string('numero_ligne', 50)->unique();
                $table->string('nom_abonne', 140);
                $table->string('telephone', 40)->nullable();
                $table->string('ville_zone', 80)->default('Matoto');
                $table->string('quartier', 140)->nullable();
                $table->string('pbo_code', 140)->nullable()->index();
                $table->unsignedTinyInteger('pbo_port')->nullable();
                $table->string('spc_code', 140)->nullable();
                $table->string('cable_code', 140)->nullable();
                $table->string('statut', 30)->default('actif');
                $table->timestamps();
            });
        }

        if (!Schema::hasTable('moona_tickets_sav')) {
            Schema::create('moona_tickets_sav', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->index();
                $table->string('reference', 40)->unique();
                $table->unsignedBigInteger('ligne_id')->nullable()->index();
                $table->string('numero_ligne', 50)->index();
                $table->string('nom_abonne', 140);
                $table->string('telephone', 40)->nullable();
                $table->string('ville_zone', 80)->default('Matoto');
                $table->string('quartier', 140)->nullable();
                $table->string('pbo_code', 140)->nullable();
                $table->string('cable_code', 140)->nullable();
                $table->string('symptome', 60)->default('voyant_los_rouge');
                $table->text('description')->nullable();
                $table->text('diagnostic_ia')->nullable();
                $table->string('statut', 30)->default('ouvert'); // ouvert, equipe_envoyee, escalade_gfo, resolu
                $table->unsignedBigInteger('equipe_moona_compte_id')->nullable();
                $table->unsignedBigInteger('ticket_gfo_id')->nullable()->index();
                $table->string('ticket_gfo_ref', 40)->nullable();
                $table->text('motif_escalade')->nullable();
                $table->decimal('latitude', 10, 7)->nullable();
                $table->decimal('longitude', 10, 7)->nullable();
                $table->timestamp('resolu_at')->nullable();
                $table->timestamps();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('moona_tickets_sav');
        Schema::dropIfExists('abonne_lignes');
    }
};
