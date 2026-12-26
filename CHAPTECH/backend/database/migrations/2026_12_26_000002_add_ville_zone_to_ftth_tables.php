<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        $tables = [
            'ftth_zones',
            'ftth_cables',
            'ftth_equipements',
            'ftth_routing_fibres',
            'ftth_tickets_maintenance',
        ];

        foreach ($tables as $t) {
            if (Schema::hasTable($t) && !Schema::hasColumn($t, 'ville_zone')) {
                Schema::table($t, function (Blueprint $table) use ($t) {
                    $table->string('ville_zone', 80)->nullable()->after('entreprise_id');
                    $table->index(['entreprise_id', 'ville_zone'], "idx_{$t}_ville_zone");
                });
            }
        }

        // Backfill propre des données Matoto déjà importées
        if (Schema::hasTable('ftth_cables')) {
            DB::table('ftth_cables')->whereNull('ville_zone')->where('code_cable', 'like', 'CKYMTT%')->update(['ville_zone' => 'Matoto']);
            DB::table('ftth_cables')->whereNull('ville_zone')->where('code_cable', 'like', 'CKYSON%')->update(['ville_zone' => 'Sonfonia']);
        }
        if (Schema::hasTable('ftth_equipements')) {
            DB::table('ftth_equipements')->whereNull('ville_zone')->where('code', 'like', 'CKYMTT%')->update(['ville_zone' => 'Matoto']);
            DB::table('ftth_equipements')->whereNull('ville_zone')->where('code', 'like', 'CKYSON%')->update(['ville_zone' => 'Sonfonia']);
        }
        if (Schema::hasTable('ftth_routing_fibres')) {
            DB::table('ftth_routing_fibres')->whereNull('ville_zone')->where('sro_code', 'like', 'CKYMTT%')->update(['ville_zone' => 'Matoto']);
            DB::table('ftth_routing_fibres')->whereNull('ville_zone')->where('sro_code', 'like', 'CKYSON%')->update(['ville_zone' => 'Sonfonia']);
        }
        if (Schema::hasTable('ftth_zones')) {
            DB::table('ftth_zones')->whereNull('ville_zone')->update(['ville_zone' => 'Matoto']);
        }
        if (Schema::hasTable('ftth_tickets_maintenance')) {
            DB::table('ftth_tickets_maintenance')->whereNull('ville_zone')->where('sro_code', 'like', 'CKYMTT%')->update(['ville_zone' => 'Matoto']);
        }
    }

    public function down(): void
    {
        $tables = [
            'ftth_zones',
            'ftth_cables',
            'ftth_equipements',
            'ftth_routing_fibres',
            'ftth_tickets_maintenance',
        ];
        foreach ($tables as $t) {
            if (Schema::hasTable($t) && Schema::hasColumn($t, 'ville_zone')) {
                Schema::table($t, function (Blueprint $table) use ($t) {
                    $table->dropIndex("idx_{$t}_ville_zone");
                    $table->dropColumn('ville_zone');
                });
            }
        }
    }
};
