<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('epi_journaliers', function (Blueprint $table) {
            if (!Schema::hasColumn('epi_journaliers', 'lat')) {
                $table->decimal('lat', 10, 7)->nullable()->after('decide_le');
            }
            if (!Schema::hasColumn('epi_journaliers', 'lng')) {
                $table->decimal('lng', 10, 7)->nullable()->after('lat');
            }
            if (!Schema::hasColumn('epi_journaliers', 'precision_gps')) {
                $table->decimal('precision_gps', 8, 2)->nullable()->after('lng');
            }
        });
    }

    public function down(): void
    {
        Schema::table('epi_journaliers', function (Blueprint $table) {
            $cols = [];
            foreach (['lat', 'lng', 'precision_gps'] as $col) {
                if (Schema::hasColumn('epi_journaliers', $col)) {
                    $cols[] = $col;
                }
            }
            if (!empty($cols)) {
                $table->dropColumn($cols);
            }
        });
    }
};
