<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('paiements', function (Blueprint $table) {
            $table->id();
            $table->foreignId('entreprise_id')->constrained('entreprises')->cascadeOnDelete();
            $table->unsignedInteger('montant'); // en FCFA
            $table->string('devise', 10)->default('XOF');
            $table->string('reference_moneroo')->unique();
            $table->string('checkout_url')->nullable();
            $table->string('statut', 30)->default('en_attente'); // en_attente, paye, echoue
            $table->unsignedSmallInteger('periode_mois')->default(1);
            $table->unsignedSmallInteger('nb_equipes')->default(5);
            $table->timestamp('paye_le')->nullable();
            $table->timestamps();

            $table->index(['entreprise_id', 'statut']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('paiements');
    }
};
