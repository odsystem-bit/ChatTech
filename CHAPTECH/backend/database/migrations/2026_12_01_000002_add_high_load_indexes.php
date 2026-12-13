<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('interventions') && !Schema::hasIndex('interventions', 'idx_interventions_equipe_updated')) {
            Schema::table('interventions', function (Blueprint $table) {
                $table->index(['entreprise_id', 'equipe_id', 'updated_at'], 'idx_interventions_equipe_updated');
            });
        }

        if (Schema::hasTable('messages') && !Schema::hasIndex('messages', 'idx_messages_conv_del_id')) {
            Schema::table('messages', function (Blueprint $table) {
                $table->index(['conversation_id', 'deleted_at', 'id'], 'idx_messages_conv_del_id');
            });
        }

        if (Schema::hasTable('conversation_membres') && !Schema::hasIndex('conversation_membres', 'idx_conv_membres_compte_conv')) {
            Schema::table('conversation_membres', function (Blueprint $table) {
                $table->index(['compte_id', 'conversation_id'], 'idx_conv_membres_compte_conv');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('interventions') && Schema::hasIndex('interventions', 'idx_interventions_equipe_updated')) {
            Schema::table('interventions', function (Blueprint $table) {
                $table->dropIndex('idx_interventions_equipe_updated');
            });
        }

        if (Schema::hasTable('messages') && Schema::hasIndex('messages', 'idx_messages_conv_del_id')) {
            Schema::table('messages', function (Blueprint $table) {
                $table->dropIndex('idx_messages_conv_del_id');
            });
        }

        if (Schema::hasTable('conversation_membres') && Schema::hasIndex('conversation_membres', 'idx_conv_membres_compte_conv')) {
            Schema::table('conversation_membres', function (Blueprint $table) {
                $table->dropIndex('idx_conv_membres_compte_conv');
            });
        }
    }
};
