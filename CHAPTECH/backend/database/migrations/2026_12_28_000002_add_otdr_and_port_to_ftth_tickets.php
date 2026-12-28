<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('ftth_tickets_maintenance', function (Blueprint $table) {
            if (!Schema::hasColumn('ftth_tickets_maintenance', 'distance_otdr_m')) {
                $table->decimal('distance_otdr_m', 10, 1)->nullable()->after('longitude');
            }
            if (!Schema::hasColumn('ftth_tickets_maintenance', 'poteau_proche_code')) {
                $table->string('poteau_proche_code', 100)->nullable()->after('distance_otdr_m');
            }
            if (!Schema::hasColumn('ftth_tickets_maintenance', 'port_assigne')) {
                $table->unsignedSmallInteger('port_assigne')->nullable()->after('fibre_reelle');
            }
        });
    }

    public function down(): void
    {
        Schema::table('ftth_tickets_maintenance', function (Blueprint $table) {
            $cols = [];
            foreach (['distance_otdr_m', 'poteau_proche_code', 'port_assigne'] as $c) {
                if (Schema::hasColumn('ftth_tickets_maintenance', $c)) {
                    $cols[] = $c;
                }
            }
            if ($cols) {
                $table->dropColumn($cols);
            }
        });
    }
};
