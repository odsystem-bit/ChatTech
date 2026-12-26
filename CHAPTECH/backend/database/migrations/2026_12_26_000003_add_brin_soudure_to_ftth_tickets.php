<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        if (Schema::hasTable('ftth_tickets_maintenance')) {
            Schema::table('ftth_tickets_maintenance', function (Blueprint $table) {
                if (!Schema::hasColumn('ftth_tickets_maintenance', 'tube_assigne')) {
                    $table->unsignedTinyInteger('tube_assigne')->nullable()->after('element_code');
                }
                if (!Schema::hasColumn('ftth_tickets_maintenance', 'fibre_assignee')) {
                    $table->unsignedSmallInteger('fibre_assignee')->nullable()->after('tube_assigne');
                }
                if (!Schema::hasColumn('ftth_tickets_maintenance', 'tube_reel')) {
                    $table->unsignedTinyInteger('tube_reel')->nullable()->after('fibre_assignee');
                }
                if (!Schema::hasColumn('ftth_tickets_maintenance', 'fibre_reelle')) {
                    $table->unsignedSmallInteger('fibre_reelle')->nullable()->after('tube_reel');
                }
                if (!Schema::hasColumn('ftth_tickets_maintenance', 'motif_changement_brin')) {
                    $table->string('motif_changement_brin', 500)->nullable()->after('fibre_reelle');
                }
                if (!Schema::hasColumn('ftth_tickets_maintenance', 'brin_change_par_compte_id')) {
                    $table->unsignedBigInteger('brin_change_par_compte_id')->nullable()->after('motif_changement_brin');
                }
                if (!Schema::hasColumn('ftth_tickets_maintenance', 'brin_valide_gfo')) {
                    $table->boolean('brin_valide_gfo')->default(true)->after('brin_change_par_compte_id');
                }
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('ftth_tickets_maintenance')) {
            Schema::table('ftth_tickets_maintenance', function (Blueprint $table) {
                $cols = [
                    'tube_assigne', 'fibre_assignee', 'tube_reel', 'fibre_reelle',
                    'motif_changement_brin', 'brin_change_par_compte_id', 'brin_valide_gfo',
                ];
                foreach ($cols as $c) {
                    if (Schema::hasColumn('ftth_tickets_maintenance', $c)) {
                        $table->dropColumn($c);
                    }
                }
            });
        }
    }
};
