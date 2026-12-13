<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('referentiel_fats')) {
            Schema::create('referentiel_fats', function (Blueprint $table) {
                $table->id();
                $table->string('reference', 64)->unique();
                $table->string('ville', 100)->nullable();
                $table->string('quartier', 150)->nullable();
                $table->decimal('latitude', 11, 8)->nullable();
                $table->decimal('longitude', 11, 8)->nullable();
                $table->integer('capacite_ports')->default(8);
                $table->integer('ports_occupes')->default(0);
                $table->string('photo_url', 255)->nullable();
                $table->string('dernier_technicien', 100)->nullable();
                $table->string('derniere_equipe', 100)->nullable();
                $table->timestamp('derniere_maj_at')->nullable();
                $table->text('notes')->nullable();
                $table->timestamps();
            });
        }

        // Ajouter latitude_fat, longitude_fat, fat_photo_url sur interventions si absents
        Schema::table('interventions', function (Blueprint $table) {
            if (!Schema::hasColumn('interventions', 'latitude_fat')) {
                $table->decimal('latitude_fat', 11, 8)->nullable()->after('fat_ref');
            }
            if (!Schema::hasColumn('interventions', 'longitude_fat')) {
                $table->decimal('longitude_fat', 11, 8)->nullable()->after('latitude_fat');
            }
            if (!Schema::hasColumn('interventions', 'fat_photo_url')) {
                $table->string('fat_photo_url', 255)->nullable()->after('longitude_fat');
            }
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('referentiel_fats');
    }
};
