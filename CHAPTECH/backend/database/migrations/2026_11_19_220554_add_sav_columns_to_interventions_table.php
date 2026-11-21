<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('interventions', function (Blueprint $table) {
            if (!Schema::hasColumn('interventions', 'type_intervention')) {
                $table->string('type_intervention', 30)->default('raccordement')->after('statut');
            }
            if (!Schema::hasColumn('interventions', 'motif_sav')) {
                $table->text('motif_sav')->nullable()->after('type_intervention');
            }
            if (!Schema::hasColumn('interventions', 'statut_sav')) {
                $table->string('statut_sav', 30)->nullable()->after('motif_sav');
            }
            if (!Schema::hasColumn('interventions', 'dossier_origine_id')) {
                $table->string('dossier_origine_id', 64)->nullable()->after('statut_sav');
            }
        });
    }

    public function down(): void
    {
        Schema::table('interventions', function (Blueprint $table) {
            $table->dropColumn([
                'type_intervention',
                'motif_sav',
                'statut_sav',
                'dossier_origine_id',
            ]);
        });
    }
};
