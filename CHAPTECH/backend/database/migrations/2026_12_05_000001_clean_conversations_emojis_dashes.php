<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('conversations')) {
            $convs = DB::table('conversations')->get(['id', 'titre']);
            foreach ($convs as $c) {
                $titre = (string) ($c->titre ?? '');
                // Supprimer tous les emojis et les tirets longs / moyens
                $clean = preg_replace('/[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}\x{FE00}-\x{FE0F}\x{200D}]/u', '', $titre);
                $clean = str_replace(['—', '–'], ' ', (string) $clean);
                $clean = trim((string) preg_replace('/\s{2,}/', ' ', (string) $clean));
                if ($clean !== $titre && $clean !== '') {
                    DB::table('conversations')->where('id', $c->id)->update(['titre' => $clean]);
                }
            }
        }
    }

    public function down(): void
    {
        // Aucun retour nécessaire : nettoyage d'affichage uniquement
    }
};
