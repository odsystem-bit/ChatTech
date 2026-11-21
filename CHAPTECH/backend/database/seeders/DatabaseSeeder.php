<?php

namespace Database\Seeders;

use App\Models\Article;
use App\Models\Compte;
use App\Models\Entreprise;
use App\Models\Equipe;
use App\Models\Intervention;
use App\Models\Ville;
use Illuminate\Database\Seeder;
use Illuminate\Support\Str;

/**
 * Donnees de developpement : SaaS Multi-tenant
 * Entreprise 1: "FibreTech Operations"
 * Entreprise 2: "Autre SARL"
 * Comptes: super_admin, admin, coordonnateur, superviseur, gestionnaire, conformite, chefs et techniciens
 */
class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        // 1. Super Admin de la plateforme SaaS
        Compte::withoutGlobalScopes()->create([
            'entreprise_id' => null,
            'identifiant' => 'superadmin',
            'nom' => 'Super Administrateur SaaS',
            'password_hash' => password_hash('superadmin123', PASSWORD_BCRYPT),
            'role' => 'super_admin',
            'actif' => true,
        ]);

        // 2. Entreprise Principale
        $entreprise = Entreprise::create([
            'nom' => 'FibreTech Operations',
            'etat_abonnement' => 'actif',
            'fin_abonnement' => now()->addYear(),
            'limite_equipes' => 200,
        ]);

        // Ville pilote
        $ville = Ville::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'nom' => 'Cotonou',
            'code' => 'COT',
            'actif' => true,
        ]);

        $ville2 = Ville::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'nom' => 'Porto-Novo',
            'code' => 'PN',
            'actif' => true,
        ]);

        // Compte Admin Entreprise
        $admin = Compte::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'identifiant' => 'admin',
            'nom' => 'Directeur des Operations (Admin)',
            'password_hash' => password_hash('admin123', PASSWORD_BCRYPT),
            'role' => 'admin',
            'actif' => true,
        ]);

        // Compte Coordonnateur (Saisie / Injection dossiers)
        $coord = Compte::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'identifiant' => 'coord1',
            'nom' => 'Marc Alidou (Coordonnateur)',
            'password_hash' => password_hash('coord123', PASSWORD_BCRYPT),
            'role' => 'coordonnateur',
            'actif' => true,
        ]);

        // Compte Superviseur (Dispatching équipes)
        $superv = Compte::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'identifiant' => 'superv1',
            'nom' => 'Serge Dossou (Superviseur)',
            'password_hash' => password_hash('superv123', PASSWORD_BCRYPT),
            'role' => 'superviseur',
            'actif' => true,
        ]);

        // Compte Conformite (Audit poteaux & EPI)
        Compte::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'identifiant' => 'conf1',
            'nom' => 'Aline Agossa (Conformite & Securite)',
            'password_hash' => password_hash('conf123', PASSWORD_BCRYPT),
            'role' => 'conformite',
            'actif' => true,
        ]);

        // Compte Gestionnaire Stock
        Compte::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'identifiant' => 'stock1',
            'nom' => 'Rodrigue Mensah (Gestionnaire Stock)',
            'password_hash' => password_hash('stock123', PASSWORD_BCRYPT),
            'role' => 'gestionnaire',
            'actif' => true,
        ]);

        // Equipe 1 - Alpha
        $chef1 = Compte::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'identifiant' => 'chef1',
            'nom' => 'Eric Kpovi (Chef Alpha)',
            'password_hash' => password_hash('chef123', PASSWORD_BCRYPT),
            'role' => 'chef',
            'actif' => true,
        ]);

        $equipe1 = Equipe::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'nom' => 'Equipe 1 - Fibre Alpha',
            'ville_id' => $ville->id,
            'chef_compte_id' => $chef1->id,
            'actif' => true,
        ]);
        $chef1->equipe_id = $equipe1->id;
        $chef1->save();

        Compte::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'equipe_id' => $equipe1->id,
            'identifiant' => 'tech1',
            'nom' => 'Boris Hounnou (Technicien 1)',
            'password_hash' => password_hash('tech123', PASSWORD_BCRYPT),
            'role' => 'technicien',
            'actif' => true,
        ]);

        // Equipe 2 - Beta
        $chef2 = Compte::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'identifiant' => 'chef2',
            'nom' => 'David Lawson (Chef Beta)',
            'password_hash' => password_hash('chef123', PASSWORD_BCRYPT),
            'role' => 'chef',
            'actif' => true,
        ]);

        $equipe2 = Equipe::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'nom' => 'Equipe 2 - Fibre Beta',
            'ville_id' => $ville->id,
            'chef_compte_id' => $chef2->id,
            'actif' => true,
        ]);
        $chef2->equipe_id = $equipe2->id;
        $chef2->save();

        Compte::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'equipe_id' => $equipe2->id,
            'identifiant' => 'tech2',
            'nom' => 'Patrick Bio (Technicien 2)',
            'password_hash' => password_hash('tech123', PASSWORD_BCRYPT),
            'role' => 'technicien',
            'actif' => true,
        ]);

        // Articles de stock
        Article::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'code' => 'CAB-FO-DROP', 'libelle' => 'Cable drop fibre optique 2FO', 'unite' => 'm',
        ]);
        Article::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'code' => 'PTO-01', 'libelle' => 'Prise Terminale Optique (PTO)', 'unite' => 'piece',
        ]);
        Article::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'code' => 'ONT-GPON', 'libelle' => 'Modem ONT GPON WiFi 6', 'unite' => 'piece',
        ]);
        Article::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'code' => 'JAR-SC-APC', 'libelle' => 'Jarretiere SC/APC - SC/UPC 2m', 'unite' => 'piece',
        ]);
        Article::withoutGlobalScopes()->create([
            'entreprise_id' => $entreprise->id,
            'code' => 'PANC-SEC', 'libelle' => 'Pince d ancrage drop', 'unite' => 'piece',
        ]);

        // Injecter quelques dossiers réels pour tester le Dispatching
        $aujourdhui = now()->toDateString();

        Intervention::withoutGlobalScopes()->create([
            'id' => (string) Str::uuid(),
            'entreprise_id' => $entreprise->id,
            'ville_id' => $ville->id,
            'cree_par' => $coord->id,
            'client_nom' => 'Societe BENIN TELECOM CORP',
            'client_tel' => '+229 97 01 23 45',
            'mobile' => '+229 97 01 23 45',
            'adresse' => 'Cotonou, Haie Vive, rue 380, face pharmacie',
            'fat_ref' => 'FAT-COT-HV-04',
            'msan' => 'MSAN-COT-01',
            'offre_souscrite' => 'Fibre Pro 200M',
            'statut_distribution' => 'a_dispatcher',
            'date_dossier' => $aujourdhui,
            'statut' => 'en_cours',
        ]);

        Intervention::withoutGlobalScopes()->create([
            'id' => (string) Str::uuid(),
            'entreprise_id' => $entreprise->id,
            'ville_id' => $ville->id,
            'cree_par' => $coord->id,
            'client_nom' => 'Dr Mensah Christian',
            'client_tel' => '+229 95 11 22 33',
            'mobile' => '+229 95 11 22 33',
            'adresse' => 'Cotonou, Cadjehoun, derriere presidence',
            'fat_ref' => 'FAT-COT-CD-02',
            'msan' => 'MSAN-COT-01',
            'offre_souscrite' => 'Fibre Home 50M',
            'statut_distribution' => 'a_dispatcher',
            'date_dossier' => $aujourdhui,
            'statut' => 'en_cours',
        ]);

        Intervention::withoutGlobalScopes()->create([
            'id' => (string) Str::uuid(),
            'entreprise_id' => $entreprise->id,
            'ville_id' => $ville->id,
            'cree_par' => $coord->id,
            'equipe_id' => $equipe1->id,
            'dispatche_par' => $superv->id,
            'dispatche_le' => now(),
            'client_nom' => 'Cabinet d Avocats Houeto',
            'client_tel' => '+229 66 77 88 99',
            'mobile' => '+229 66 77 88 99',
            'adresse' => 'Cotonou, Ganhi, Avenue Clozel',
            'fat_ref' => 'FAT-COT-GH-01',
            'msan' => 'MSAN-COT-02',
            'offre_souscrite' => 'Fibre Pro 100M',
            'statut_distribution' => 'dispatche',
            'date_dossier' => $aujourdhui,
            'statut' => 'en_cours',
        ]);
    }
}
