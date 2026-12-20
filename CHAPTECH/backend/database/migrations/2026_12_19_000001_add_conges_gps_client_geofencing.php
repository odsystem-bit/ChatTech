<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('comptes', function (Blueprint $table) {
            if (!Schema::hasColumn('comptes', 'en_repos')) {
                $table->boolean('en_repos')->default(false)->after('actif');
            }
            if (!Schema::hasColumn('comptes', 'repos_motif')) {
                $table->string('repos_motif', 80)->nullable()->after('en_repos');
            }
            if (!Schema::hasColumn('comptes', 'repos_debut')) {
                $table->date('repos_debut')->nullable()->after('repos_motif');
            }
            if (!Schema::hasColumn('comptes', 'repos_fin')) {
                $table->date('repos_fin')->nullable()->after('repos_debut');
            }
        });

        Schema::table('equipes', function (Blueprint $table) {
            if (!Schema::hasColumn('equipes', 'en_repos')) {
                $table->boolean('en_repos')->default(false)->after('actif');
            }
            if (!Schema::hasColumn('equipes', 'repos_motif')) {
                $table->string('repos_motif', 80)->nullable()->after('en_repos');
            }
            if (!Schema::hasColumn('equipes', 'repos_debut')) {
                $table->date('repos_debut')->nullable()->after('repos_motif');
            }
            if (!Schema::hasColumn('equipes', 'repos_fin')) {
                $table->date('repos_fin')->nullable()->after('repos_debut');
            }
        });

        Schema::table('interventions', function (Blueprint $table) {
            if (!Schema::hasColumn('interventions', 'gps_client_token')) {
                $table->string('gps_client_token', 64)->nullable()->unique()->after('adresse');
            }
            if (!Schema::hasColumn('interventions', 'client_lat')) {
                $table->double('client_lat')->nullable()->after('gps_client_token');
            }
            if (!Schema::hasColumn('interventions', 'client_lng')) {
                $table->double('client_lng')->nullable()->after('client_lat');
            }
            if (!Schema::hasColumn('interventions', 'gps_client_precision_m')) {
                $table->integer('gps_client_precision_m')->nullable()->after('client_lng');
            }
            if (!Schema::hasColumn('interventions', 'gps_client_recu_le')) {
                $table->dateTime('gps_client_recu_le')->nullable()->after('gps_client_precision_m');
            }
            if (!Schema::hasColumn('interventions', 'start_lat')) {
                $table->double('start_lat')->nullable()->after('en_route_a');
            }
            if (!Schema::hasColumn('interventions', 'start_lng')) {
                $table->double('start_lng')->nullable()->after('start_lat');
            }
            if (!Schema::hasColumn('interventions', 'end_lat')) {
                $table->double('end_lat')->nullable()->after('cloture_a');
            }
            if (!Schema::hasColumn('interventions', 'end_lng')) {
                $table->double('end_lng')->nullable()->after('end_lat');
            }
            if (!Schema::hasColumn('interventions', 'geofence_derogation')) {
                $table->boolean('geofence_derogation')->default(false)->after('end_lng');
            }
            if (!Schema::hasColumn('interventions', 'geofence_derogation_par')) {
                $table->unsignedBigInteger('geofence_derogation_par')->nullable()->after('geofence_derogation');
            }
            if (!Schema::hasColumn('interventions', 'geofence_derogation_le')) {
                $table->dateTime('geofence_derogation_le')->nullable()->after('geofence_derogation_par');
            }
            if (!Schema::hasColumn('interventions', 'geofence_derogation_motif')) {
                $table->string('geofence_derogation_motif', 255)->nullable()->after('geofence_derogation_le');
            }
        });
    }

    public function down(): void
    {
        Schema::table('comptes', function (Blueprint $table) {
            $table->dropColumn(['en_repos', 'repos_motif', 'repos_debut', 'repos_fin']);
        });
        Schema::table('equipes', function (Blueprint $table) {
            $table->dropColumn(['en_repos', 'repos_motif', 'repos_debut', 'repos_fin']);
        });
        Schema::table('interventions', function (Blueprint $table) {
            $table->dropColumn([
                'gps_client_token', 'client_lat', 'client_lng', 'gps_client_precision_m', 'gps_client_recu_le',
                'start_lat', 'start_lng', 'end_lat', 'end_lng',
                'geofence_derogation', 'geofence_derogation_par', 'geofence_derogation_le', 'geofence_derogation_motif',
            ]);
        });
    }
};
