<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 1. Ajouter stock_systeme_equipe + quantite_restante_equipe sur demande_dotation_lignes
        if (Schema::hasTable('demande_dotation_lignes')) {
            Schema::table('demande_dotation_lignes', function (Blueprint $table) {
                if (!Schema::hasColumn('demande_dotation_lignes', 'stock_systeme_equipe')) {
                    $table->integer('stock_systeme_equipe')->nullable()->after('article_id');
                }
                if (!Schema::hasColumn('demande_dotation_lignes', 'quantite_restante_equipe')) {
                    $table->integer('quantite_restante_equipe')->nullable()->after('stock_systeme_equipe');
                }
            });
        }

        // 2. Corriger l'unité des câbles préconnectorisés CPC (CPC_50..CPC_350) :
        //    CPC 100 = 1 câble préconnectorisé de 100 mètres => unité = 'pièce' (jamais 'm')
        if (Schema::hasTable('articles')) {
            DB::table('articles')
                ->where('code', 'like', 'CPC%')
                ->update(['unite' => 'pièce']);

            DB::table('articles')
                ->where('code', 'CPC_50')
                ->where('libelle', 'Câble CPC 50')
                ->update(['libelle' => 'Câble CPC 50m']);
        }

        // 3. Rétro-remplir les bordereaux déjà créés avec le solde équipe
        if (Schema::hasTable('demandes_dotation') && Schema::hasTable('demande_dotation_lignes') && Schema::hasTable('stocks')) {
            $demandes = DB::table('demandes_dotation')->get(['id', 'entreprise_id', 'equipe_id', 'statut']);
            foreach ($demandes as $d) {
                $lignes = DB::table('demande_dotation_lignes')
                    ->where('demande_dotation_id', $d->id)
                    ->whereNull('quantite_restante_equipe')
                    ->get(['id', 'article_id', 'quantite_accordee']);
                foreach ($lignes as $l) {
                    $qActuel = (int) (DB::table('stocks')
                        ->where('entreprise_id', $d->entreprise_id)
                        ->where('proprietaire_type', 'equipe')
                        ->where('proprietaire_id', $d->equipe_id)
                        ->where('article_id', $l->article_id)
                        ->value('quantite') ?? 0);
                    // Si déjà signé, le restant avant dotation était (actuel - accordé)
                    $qAvant = ($d->statut === 'signee_validee' && $l->quantite_accordee !== null)
                        ? max(0, $qActuel - (int) $l->quantite_accordee)
                        : $qActuel;
                    DB::table('demande_dotation_lignes')
                        ->where('id', $l->id)
                        ->update([
                            'stock_systeme_equipe' => $qAvant,
                            'quantite_restante_equipe' => $qAvant,
                        ]);
                }
            }
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('demande_dotation_lignes')) {
            Schema::table('demande_dotation_lignes', function (Blueprint $table) {
                if (Schema::hasColumn('demande_dotation_lignes', 'quantite_restante_equipe')) {
                    $table->dropColumn('quantite_restante_equipe');
                }
                if (Schema::hasColumn('demande_dotation_lignes', 'stock_systeme_equipe')) {
                    $table->dropColumn('stock_systeme_equipe');
                }
            });
        }
    }
};
