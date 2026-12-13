<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('modeles_fiches')) {
            Schema::create('modeles_fiches', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('entreprise_id')->nullable()->index();
                $table->string('code', 64);
                $table->string('titre', 180);
                $table->string('description', 255)->nullable();
                $table->string('type', 30)->default('custom'); // builtin_sbin | builtin_satisfaction | custom
                $table->boolean('actif')->default(true);
                $table->integer('ordre')->default(10);
                $table->longText('schema_json')->nullable();
                $table->timestamps();

                $table->unique(['entreprise_id', 'code']);
            });
        }

        Schema::table('entreprises', function (Blueprint $table) {
            if (!Schema::hasColumn('entreprises', 'logo_url')) {
                $table->string('logo_url', 255)->nullable()->after('nom');
            }
        });

        Schema::table('interventions', function (Blueprint $table) {
            if (!Schema::hasColumn('interventions', 'fiches_custom_json')) {
                $table->longText('fiches_custom_json')->nullable();
            }
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('modeles_fiches');
    }
};
