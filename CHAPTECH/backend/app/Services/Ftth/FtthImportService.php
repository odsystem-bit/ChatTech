<?php

namespace App\Services\Ftth;

use App\Models\FtthCable;
use App\Models\FtthEquipement;
use App\Models\FtthRoutingFibre;
use App\Models\FtthZone;
use Illuminate\Support\Facades\DB;
use PDO;
use ZipArchive;

/**
 * Importateur universel réseau FTTH (GFO / QGIS / Excel).
 * 100% PHP natif (PDO SQLite + ZipArchive + SimpleXML), zéro dépendance externe.
 */
class FtthImportService
{
    /**
     * Importe un fichier GeoPackage (.gpkg) QGIS : Câbles, SPC, PBO, Poteaux, ZI, SRO, Points de difficulté.
     */
    public function importGpkg(string $filePath, int $entrepriseId, ?int $compteId = null, bool $inclurePoteaux = false): array
    {
        $pdo = new PDO('sqlite:' . $filePath);
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

        $tables = $pdo->query("SELECT name FROM sqlite_master WHERE type='table'")->fetchAll(PDO::FETCH_COLUMN);
        $stats = [
            'sro' => 0,
            'zi' => 0,
            'cables' => 0,
            'spc' => 0,
            'pbo' => 0,
            'poteaux' => 0,
            'points_difficulte' => 0,
            'tables_traitees' => [],
        ];

        $now = now()->toDateTimeString();

        foreach ($tables as $table) {
            if (str_starts_with($table, 'gpkg_') || str_starts_with($table, 'rtree_') || str_starts_with($table, 'sqlite_')) {
                continue;
            }
            $lower = strtolower($table);
            if ($lower === 'buildings' || $lower === 'tracking') {
                continue;
            }

            if (str_starts_with($lower, 'cable')) {
                $stats['cables'] += $this->importCablesTable($pdo, $table, $entrepriseId, $compteId, $now);
                $stats['tables_traitees'][] = $table;
            } elseif (str_starts_with($lower, 'spc')) {
                $stats['spc'] += $this->importSpcTable($pdo, $table, $entrepriseId, $compteId, $now);
                $stats['tables_traitees'][] = $table;
            } elseif (str_starts_with($lower, 'pbo')) {
                $stats['pbo'] += $this->importPboTable($pdo, $table, $entrepriseId, $compteId, $now);
                $stats['tables_traitees'][] = $table;
            } elseif (str_starts_with($lower, 'point_de_difficult') || str_starts_with($lower, 'croix')) {
                $type = str_starts_with($lower, 'croix') ? 'croix' : 'point_difficulte';
                $stats['points_difficulte'] += $this->importPointsDiversTable($pdo, $table, $type, $entrepriseId, $compteId, $now);
                $stats['tables_traitees'][] = $table;
            } elseif ($lower === 'zi' || str_starts_with($lower, 'zi_')) {
                $stats['zi'] += $this->importZiTable($pdo, $table, $entrepriseId, $now);
                $stats['tables_traitees'][] = $table;
            } elseif (str_starts_with($lower, 'sro')) {
                $stats['sro'] += $this->importSroTable($pdo, $table, $entrepriseId, $now);
                $stats['tables_traitees'][] = $table;
            } elseif ($inclurePoteaux && ($lower === 'pole' || str_starts_with($lower, 'pole_') || str_starts_with($lower, 'poteau'))) {
                $stats['poteaux'] += $this->importPolesTable($pdo, $table, $entrepriseId, $compteId, $now);
                $stats['tables_traitees'][] = $table;
            }
        }

        return $stats;
    }

    private function importCablesTable(PDO $pdo, string $table, int $entrepriseId, ?int $compteId, string $now): int
    {
        $rows = $pdo->query("SELECT * FROM \"{$table}\"")->fetchAll(PDO::FETCH_ASSOC);
        $batch = [];
        $count = 0;

        foreach ($rows as $r) {
            $code = trim((string) $this->pick($r, ['ID CABLE', 'ID_CABLE', 'Name', 'name', 'code', 'id_cable']));
            if ($code === '') {
                continue;
            }
            $geomRaw = $r['geom'] ?? $r['geometry'] ?? $r['GEOMETRY'] ?? null;
            $coords = $geomRaw ? $this->decodeGpkgGeometry($geomRaw) : null;

            $batch[] = [
                'entreprise_id' => $entrepriseId,
                'code_cable' => mb_substr($code, 0, 140),
                'sro_code' => $this->strOrNull($this->pick($r, ['SRO', 'SR0', 'sro']), 80),
                'trunk' => $this->strOrNull($this->pick($r, ['TRUNK', 'trunk']), 60),
                'fonction' => strtoupper(trim((string) ($this->pick($r, ['Fonction', 'fonction', 'TYPE']) ?: 'DISTRIBUTION'))),
                'capacite' => max(1, (int) $this->pick($r, ['Capacité', 'Capacite', 'capacite', 'capa'])),
                'longueur_m' => round((float) $this->pick($r, ['Longueur', 'longueur', 'length']), 2),
                'marqueur_debut' => $this->strOrNull($this->pick($r, ['Marqueur Debut', 'Marqueur_Debut', 'marqueur_debut']), 60),
                'marqueur_fin' => $this->strOrNull($this->pick($r, ['Marqueur Fin', 'Marqueur_Fin', 'marqueur_fin']), 60),
                'statut' => trim((string) ($this->pick($r, ['Status', 'Statut', 'status']) ?: 'Installé')),
                'commentaires' => $this->strOrNull($this->pick($r, ['Commentaires', 'commentaires', 'Comment']), 1000),
                'geometrie_json' => $coords ? json_encode($coords) : null,
                'source' => 'import_gpkg',
                'created_by_compte_id' => $compteId,
                'created_at' => $now,
                'updated_at' => $now,
            ];
            $count++;
            if (count($batch) >= 200) {
                $this->upsertCables($batch);
                $batch = [];
            }
        }
        if ($batch) {
            $this->upsertCables($batch);
        }
        return $count;
    }

    private function upsertCables(array $batch): void
    {
        DB::table('ftth_cables')->upsert(
            $batch,
            ['entreprise_id', 'code_cable'],
            ['sro_code', 'trunk', 'fonction', 'capacite', 'longueur_m', 'marqueur_debut', 'marqueur_fin', 'statut', 'commentaires', 'geometrie_json', 'updated_at']
        );
    }

    private function importSpcTable(PDO $pdo, string $table, int $entrepriseId, ?int $compteId, string $now): int
    {
        $rows = $pdo->query("SELECT * FROM \"{$table}\"")->fetchAll(PDO::FETCH_ASSOC);
        $batch = [];
        $count = 0;

        foreach ($rows as $r) {
            $code = trim((string) $this->pick($r, ['Name', 'name', 'ID', 'code']));
            if ($code === '') {
                continue;
            }
            [$lat, $lng] = $this->extractPoint($r);
            $photos = array_values(array_filter([
                $this->pick($r, ['Photo 1', 'Photo_1']),
                $this->pick($r, ['Photo 2', 'Photo_2']),
                $this->pick($r, ['Photo 3', 'Photo_3']),
            ]));

            $batch[] = [
                'entreprise_id' => $entrepriseId,
                'type' => 'spc',
                'code' => mb_substr($code, 0, 140),
                'sro_code' => $this->strOrNull($this->pick($r, ['SRO', 'SR0', 'sro']), 80),
                'trunk' => $this->strOrNull($this->pick($r, ['TRUNK', 'trunk']), 60),
                'capacite' => max(0, (int) $this->pick($r, ['Capacité', 'Capacite', 'capacite'])),
                'ports_total' => 0,
                'ports_utilises' => 0,
                'cable_code' => null,
                'fibre_range' => null,
                'pole_id' => $this->strOrNull($this->pick($r, ['Pole_id', 'pole_id', 'Support_ID']), 100),
                'zi_code' => null,
                'latitude' => $lat,
                'longitude' => $lng,
                'statut' => trim((string) ($this->pick($r, ['Status', 'Statut', 'status']) ?: 'Installé')),
                'rot_image_path' => $this->strOrNull($this->pick($r, ['RoT', 'Plan_boite', 'rot']), 255),
                'photos_json' => json_encode($photos),
                'attributes_json' => json_encode([
                    'equipe' => $this->pick($r, ['Equipe', 'equipe']),
                    'plan_boite' => $this->pick($r, ['Plan_boite']),
                ]),
                'source' => 'import_gpkg',
                'created_by_compte_id' => $compteId,
                'created_at' => $now,
                'updated_at' => $now,
            ];
            $count++;
            if (count($batch) >= 200) {
                $this->upsertEquipements($batch);
                $batch = [];
            }
        }
        if ($batch) {
            $this->upsertEquipements($batch);
        }
        return $count;
    }

    private function importPboTable(PDO $pdo, string $table, int $entrepriseId, ?int $compteId, string $now): int
    {
        $rows = $pdo->query("SELECT * FROM \"{$table}\"")->fetchAll(PDO::FETCH_ASSOC);
        $batch = [];
        $count = 0;

        foreach ($rows as $r) {
            $code = trim((string) $this->pick($r, ['Name', 'name', 'ID', 'code']));
            if ($code === '') {
                continue;
            }
            [$lat, $lng] = $this->extractPoint($r);
            $rawType = strtolower(trim((string) ($this->pick($r, ['TYPE', 'Type', 'type']) ?: 'pbo')));
            $type = $rawType === 'pbi' ? 'pbi' : 'pbo';
            $photos = array_values(array_filter([
                $this->pick($r, ['Photo 1', 'Photo_1']),
                $this->pick($r, ['Photo 2', 'Photo_2']),
                $this->pick($r, ['Photo 3', 'Photo_3']),
            ]));

            $batch[] = [
                'entreprise_id' => $entrepriseId,
                'type' => $type,
                'code' => mb_substr($code, 0, 140),
                'sro_code' => $this->strOrNull($this->pick($r, ['SR0', 'SRO', 'sro']), 80),
                'trunk' => $this->strOrNull($this->pick($r, ['TRUNK', 'trunk']), 60),
                'capacite' => 8,
                'ports_total' => 8,
                'ports_utilises' => 0,
                'cable_code' => $this->strOrNull($this->pick($r, ['Cable', 'cable', 'ID CABLE']), 140),
                'fibre_range' => $this->strOrNull($this->pick($r, ['Fibre', 'fibre']), 60),
                'pole_id' => $this->strOrNull($this->pick($r, ['Pole_id', 'pole_id', 'Support_ID']), 100),
                'zi_code' => $this->strOrNull($this->pick($r, ['ZI', 'zi', 'zi_code']), 100),
                'latitude' => $lat,
                'longitude' => $lng,
                'statut' => trim((string) ($this->pick($r, ['Status', 'Statut', 'status']) ?: 'Installé')),
                'rot_image_path' => null,
                'photos_json' => json_encode($photos),
                'attributes_json' => json_encode([
                    'support_id' => $this->pick($r, ['Support_ID']),
                    'equipe' => $this->pick($r, ['Equipe']),
                ]),
                'source' => 'import_gpkg',
                'created_by_compte_id' => $compteId,
                'created_at' => $now,
                'updated_at' => $now,
            ];
            $count++;
            if (count($batch) >= 200) {
                $this->upsertEquipements($batch);
                $batch = [];
            }
        }
        if ($batch) {
            $this->upsertEquipements($batch);
        }
        return $count;
    }

    private function importPointsDiversTable(PDO $pdo, string $table, string $type, int $entrepriseId, ?int $compteId, string $now): int
    {
        $rows = $pdo->query("SELECT * FROM \"{$table}\"")->fetchAll(PDO::FETCH_ASSOC);
        $batch = [];
        $count = 0;

        foreach ($rows as $idx => $r) {
            $code = trim((string) ($this->pick($r, ['Name', 'name', 'ID', 'fid']) ?: ($type . '-' . ($idx + 1))));
            [$lat, $lng] = $this->extractPoint($r);
            $batch[] = [
                'entreprise_id' => $entrepriseId,
                'type' => $type,
                'code' => mb_substr($code, 0, 140),
                'sro_code' => $this->strOrNull($this->pick($r, ['SRO', 'SR0', 'sro']), 80),
                'trunk' => $this->strOrNull($this->pick($r, ['TRUNK', 'trunk']), 60),
                'capacite' => 0,
                'ports_total' => 0,
                'ports_utilises' => 0,
                'cable_code' => null,
                'fibre_range' => null,
                'pole_id' => null,
                'zi_code' => null,
                'latitude' => $lat,
                'longitude' => $lng,
                'statut' => 'Signalé',
                'rot_image_path' => null,
                'photos_json' => json_encode([]),
                'attributes_json' => json_encode(array_filter([
                    'description' => $this->pick($r, ['Description', 'Commentaires', 'Remarque', 'Type']),
                ])),
                'source' => 'import_gpkg',
                'created_by_compte_id' => $compteId,
                'created_at' => $now,
                'updated_at' => $now,
            ];
            $count++;
            if (count($batch) >= 200) {
                $this->upsertEquipements($batch);
                $batch = [];
            }
        }
        if ($batch) {
            $this->upsertEquipements($batch);
        }
        return $count;
    }

    private function importPolesTable(PDO $pdo, string $table, int $entrepriseId, ?int $compteId, string $now): int
    {
        $stmt = $pdo->query("SELECT * FROM \"{$table}\"");
        $batch = [];
        $count = 0;

        while ($r = $stmt->fetch(PDO::FETCH_ASSOC)) {
            $code = trim((string) $this->pick($r, ['Nom', 'Name', 'name', 'UUID', 'fid']));
            if ($code === '') {
                continue;
            }
            [$lat, $lng] = $this->extractPoint($r);
            $batch[] = [
                'entreprise_id' => $entrepriseId,
                'type' => 'poteau',
                'code' => mb_substr($code, 0, 140),
                'sro_code' => null,
                'trunk' => null,
                'capacite' => 0,
                'ports_total' => 0,
                'ports_utilises' => 0,
                'cable_code' => null,
                'fibre_range' => null,
                'pole_id' => mb_substr($code, 0, 100),
                'zi_code' => null,
                'latitude' => $lat,
                'longitude' => $lng,
                'statut' => trim((string) ($this->pick($r, ['Etat_Potea', 'Etat', 'Status']) ?: 'Bon')),
                'rot_image_path' => null,
                'photos_json' => json_encode(array_values(array_filter([
                    $this->pick($r, ['Photo_1']),
                    $this->pick($r, ['Photo_2']),
                ]))),
                'attributes_json' => json_encode([
                    'utilisation' => $this->pick($r, ['Utilisatio']),
                    'materiaux' => $this->pick($r, ['Materiaux']),
                    'hauteur_poteau' => $this->pick($r, ['Hauteur_Po']),
                    'hauteur_electrique' => $this->pick($r, ['Hauteur_El']),
                    'hauteur_telecom' => $this->pick($r, ['Hauteur_Te']),
                    'encombrement' => $this->pick($r, ['Encombreme']),
                    'eclairage' => $this->pick($r, ['Eclairage_']),
                    'hardware' => $this->pick($r, ['Hardware']),
                ]),
                'source' => 'import_gpkg',
                'created_by_compte_id' => $compteId,
                'created_at' => $now,
                'updated_at' => $now,
            ];
            $count++;
            if (count($batch) >= 400) {
                $this->upsertEquipements($batch);
                $batch = [];
            }
        }
        if ($batch) {
            $this->upsertEquipements($batch);
        }
        return $count;
    }

    private function importZiTable(PDO $pdo, string $table, int $entrepriseId, string $now): int
    {
        $rows = $pdo->query("SELECT * FROM \"{$table}\"")->fetchAll(PDO::FETCH_ASSOC);
        $batch = [];
        $count = 0;

        foreach ($rows as $idx => $r) {
            $code = trim((string) ($this->pick($r, ['Name', 'name', 'Code', 'ZI', 'fid']) ?: ('ZI-' . ($idx + 1))));
            $geomRaw = $r['geom'] ?? $r['geometry'] ?? null;
            $coords = $geomRaw ? $this->decodeGpkgGeometry($geomRaw) : null;
            [$lat, $lng] = $this->centroidFromCoords($coords);

            $batch[] = [
                'entreprise_id' => $entrepriseId,
                'type' => 'zi',
                'code' => mb_substr($code, 0, 120),
                'nom' => mb_substr($code, 0, 180),
                'parent_code' => $this->strOrNull($this->pick($r, ['SRO', 'SR0']), 120),
                'nb_el_zone' => (int) $this->pick($r, ['Nb-EL-zone', 'Nb_EL_zone', 'nb_el']),
                'valide' => (bool) ($this->pick($r, ['Validé', 'Valide', 'valide']) ?? true),
                'latitude' => $lat,
                'longitude' => $lng,
                'geometrie_json' => $coords ? json_encode($coords) : null,
                'source' => 'import_gpkg',
                'meta_json' => json_encode([]),
                'created_at' => $now,
                'updated_at' => $now,
            ];
            $count++;
            if (count($batch) >= 200) {
                $this->upsertZones($batch);
                $batch = [];
            }
        }
        if ($batch) {
            $this->upsertZones($batch);
        }
        return $count;
    }

    private function importSroTable(PDO $pdo, string $table, int $entrepriseId, string $now): int
    {
        $rows = $pdo->query("SELECT * FROM \"{$table}\"")->fetchAll(PDO::FETCH_ASSOC);
        $batch = [];
        $count = 0;

        foreach ($rows as $idx => $r) {
            $code = trim((string) ($this->pick($r, ['Name', 'SRO', 'name', 'Code']) ?: ($table . '-' . ($idx + 1))));
            $geomRaw = $r['geom'] ?? $r['geometry'] ?? null;
            $coords = $geomRaw ? $this->decodeGpkgGeometry($geomRaw) : null;
            [$lat, $lng] = $this->centroidFromCoords($coords);

            $batch[] = [
                'entreprise_id' => $entrepriseId,
                'type' => 'sro',
                'code' => mb_substr($code, 0, 120),
                'nom' => mb_substr($code, 0, 180),
                'parent_code' => null,
                'nb_el_zone' => 0,
                'valide' => true,
                'latitude' => $lat,
                'longitude' => $lng,
                'geometrie_json' => $coords ? json_encode($coords) : null,
                'source' => 'import_gpkg',
                'meta_json' => json_encode([]),
                'created_at' => $now,
                'updated_at' => $now,
            ];
            $count++;
        }
        if ($batch) {
            $this->upsertZones($batch);
        }
        return $count;
    }

    private function upsertEquipements(array $batch): void
    {
        DB::table('ftth_equipements')->upsert(
            $batch,
            ['entreprise_id', 'type', 'code'],
            ['sro_code', 'trunk', 'capacite', 'cable_code', 'fibre_range', 'pole_id', 'zi_code', 'latitude', 'longitude', 'statut', 'rot_image_path', 'photos_json', 'attributes_json', 'updated_at']
        );
    }

    private function upsertZones(array $batch): void
    {
        DB::table('ftth_zones')->upsert(
            $batch,
            ['entreprise_id', 'type', 'code'],
            ['nom', 'parent_code', 'nb_el_zone', 'valide', 'latitude', 'longitude', 'geometrie_json', 'updated_at']
        );
    }

    /**
     * Lecteur ZIP 100% PHP natif (fallback quand ext-zip / ZipArchive n'est pas activé sur l'hébergeur).
     * Retourne ['entry/path.xml' => 'raw content', ...].
     */
    private function readZipEntries(string $filePath): array
    {
        if (class_exists(ZipArchive::class)) {
            $zip = new ZipArchive();
            if ($zip->open($filePath) !== true) {
                throw new \RuntimeException('Impossible d\'ouvrir le fichier Excel (.xlsx).');
            }
            $entries = [];
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $name = $zip->getNameIndex($i);
                if ($name !== false) {
                    $entries[$name] = $zip->getFromIndex($i);
                }
            }
            $zip->close();
            return $entries;
        }

        // Fallback pur PHP via Central Directory + gzinflate()
        $data = file_get_contents($filePath);
        if ($data === false || strlen($data) < 22) {
            throw new \RuntimeException('Fichier Excel illisible ou corrompu.');
        }

        $eocdPos = strrpos($data, "\x50\x4b\x05\x06");
        if ($eocdPos === false) {
            throw new \RuntimeException('Format ZIP/XLSX invalide (EOCD introuvable).');
        }

        $eocd = unpack('vnumDisk/vcdDisk/vnumEntriesDisk/vnumEntries/VcdSize/VcdOffset', substr($data, $eocdPos + 4, 16));
        $offset = $eocd['cdOffset'];
        $entries = [];

        for ($i = 0; $i < $eocd['numEntries']; $i++) {
            if (substr($data, $offset, 4) !== "\x50\x4b\x01\x02") {
                break;
            }
            $hdr = unpack('vverMade/vverNeed/vflags/vmethod/vmtime/vmdate/Vcrc/VcompSize/VuncompSize/vnameLen/vextraLen/vcommLen/vdiskStart/vintAttr/VextAttr/VlocalOffset', substr($data, $offset + 4, 42));
            $name = substr($data, $offset + 46, $hdr['nameLen']);
            $offset += 46 + $hdr['nameLen'] + $hdr['extraLen'] + $hdr['commLen'];

            if (str_ends_with($name, '/')) {
                continue;
            }

            $lOff = $hdr['localOffset'];
            if (substr($data, $lOff, 4) !== "\x50\x4b\x03\x04") {
                continue;
            }
            $lhdr = unpack('vver/vflags/vmethod/vmtime/vmdate/Vcrc/VcompSize/VuncompSize/vnameLen/vextraLen', substr($data, $lOff + 4, 26));
            $dataStart = $lOff + 30 + $lhdr['nameLen'] + $lhdr['extraLen'];
            $raw = substr($data, $dataStart, $hdr['compSize']);

            if ($hdr['method'] === 0) {
                $entries[$name] = $raw;
            } elseif ($hdr['method'] === 8 && function_exists('gzinflate')) {
                $inflated = @gzinflate($raw);
                if ($inflated !== false) {
                    $entries[$name] = $inflated;
                }
            }
        }

        return $entries;
    }

    /**
     * Importe une Table de Routage Excel (.xlsx) au format NRO BAMBETTO (51 colonnes, multi-onglets SRO).
     */
    public function importRoutingXlsx(string $filePath, int $entrepriseId): array
    {
        $entries = $this->readZipEntries($filePath);

        // 1. Lire sharedStrings.xml
        $sharedStrings = [];
        $ssXml = $entries['xl/sharedStrings.xml'] ?? false;
        if ($ssXml !== false) {
            $xml = @simplexml_load_string($ssXml);
            if ($xml) {
                foreach ($xml->si as $si) {
                    if (isset($si->t)) {
                        $sharedStrings[] = (string) $si->t;
                    } else {
                        $parts = [];
                        foreach ($si->r as $r) {
                            $parts[] = (string) $r->t;
                        }
                        $sharedStrings[] = implode('', $parts);
                    }
                }
            }
        }

        // 2. Lire workbook.xml + rels pour obtenir les noms d'onglets
        $sheets = [];
        $wbXml = $entries['xl/workbook.xml'] ?? false;
        $relsXml = $entries['xl/_rels/workbook.xml.rels'] ?? false;
        $relMap = [];
        if ($relsXml !== false) {
            $rels = @simplexml_load_string($relsXml);
            if ($rels) {
                foreach ($rels->Relationship as $rel) {
                    $relMap[(string) $rel['Id']] = (string) $rel['Target'];
                }
            }
        }
        if ($wbXml !== false) {
            $wb = @simplexml_load_string($wbXml);
            if ($wb && isset($wb->sheets->sheet)) {
                foreach ($wb->sheets->sheet as $sh) {
                    $name = (string) $sh['name'];
                    $attrs = $sh->attributes('http://schemas.openxmlformats.org/officeDocument/2006/relationships');
                    $rId = (string) ($attrs['id'] ?? '');
                    $target = $relMap[$rId] ?? null;
                    if ($target) {
                        $target = ltrim(str_replace('\\', '/', $target), '/');
                        if (!str_starts_with($target, 'xl/')) {
                            $target = 'xl/' . $target;
                        }
                        $sheets[] = ['name' => $name, 'path' => $target];
                    }
                }
            }
        }

        $stats = ['onglets_traites' => [], 'lignes_importees' => 0];
        $now = now()->toDateTimeString();

        foreach ($sheets as $sheet) {
            $sheetName = trim($sheet['name']);
            if (strtolower($sheetName) === 'variable' || strtolower($sheetName) === 'variables') {
                continue;
            }
            $sroCode = preg_replace('/\s*\(.*?\)\s*/', '', $sheetName);
            $xmlStr = $entries[$sheet['path']] ?? false;
            if ($xmlStr === false) {
                continue;
            }

            $rows = $this->parseWorksheetRows($xmlStr, $sharedStrings);
            if (count($rows) < 2) {
                continue;
            }

            // Détecter la ligne d'en-têtes (contenant OLT NAME ou FOC Name ou OBJECT NAME)
            $headerIdx = -1;
            foreach ($rows as $i => $row) {
                if ($i > 10) {
                    break;
                }
                $joined = strtolower(implode('|', $row));
                if (str_contains($joined, 'olt name') || str_contains($joined, 'foc name') || str_contains($joined, 'object name')) {
                    $headerIdx = $i;
                    break;
                }
            }
            if ($headerIdx < 0) {
                continue;
            }

            $headers = $rows[$headerIdx];
            // Repérer les groupes (FOC Name / Tube / Fibre / Action / OBJECT NAME)
            $colOdb = $this->findCol($headers, ['odb']);
            $colOlt = $this->findCol($headers, ['olt name']);
            $colCarte = $this->findCol($headers, ['carte']);
            $colPort = $this->findCol($headers, ['port'], $colCarte >= 0 ? $colCarte : 0);
            $colTransCable = $this->findCol($headers, ['ofc name']);
            $colTransTube = $this->findCol($headers, ['ofc tube'], max(0, $colTransCable));
            $colTransFibre = $this->findCol($headers, ['optic fiber', 'fiber number'], max(0, $colTransCable));
            $colSplitter = $this->findCol($headers, ['splitter name']);
            $colSplitOut = $this->findCol($headers, ['splitter output']);
            $colOdf = $this->findCol($headers, ['odf name', 'odf']);
            $colOdfPort = $this->findCol($headers, ['port'], max(0, $colOdf));
            $colProjet = $this->findCol($headers, ['projet', 'project']);

            // Trouver toutes les colonnes "Action" (chaque saut SPC a une colonne Action + OBJECT NAME)
            $actionCols = [];
            foreach ($headers as $ci => $h) {
                if (strtolower(trim($h)) === 'action') {
                    $actionCols[] = $ci;
                }
            }

            // Nettoyer l'ancien routage de ce SRO avant ré-import propre
            FtthRoutingFibre::where('sro_code', $sroCode)->delete();

            $batch = [];
            $carry = [
                'odb' => null, 'olt_name' => null, 'olt_carte' => null, 'olt_port' => null,
                'transport_cable' => null, 'transport_tube' => null, 'transport_fibre' => null,
                'splitter_name' => null, 'splitter_output' => null, 'odf_name' => null, 'odf_port' => null,
            ];

            for ($rIdx = $headerIdx + 1; $rIdx < count($rows); $rIdx++) {
                $r = $rows[$rIdx];
                if (empty(array_filter($r, fn ($v) => trim((string) $v) !== ''))) {
                    continue;
                }

                // Forward-fill des cellules fusionnées OLT/SRO
                $valOdb = $this->cell($r, $colOdb);
                if ($valOdb !== '') $carry['odb'] = $valOdb;
                $valOlt = $this->cell($r, $colOlt);
                if ($valOlt !== '') $carry['olt_name'] = $valOlt;
                $valCarte = $this->cell($r, $colCarte);
                if ($valCarte !== '') $carry['olt_carte'] = $valCarte;
                $valPort = $this->cell($r, $colPort);
                if ($valPort !== '') $carry['olt_port'] = $valPort;
                $valTrC = $this->cell($r, $colTransCable);
                if ($valTrC !== '') $carry['transport_cable'] = $valTrC;
                $valTrT = $this->cell($r, $colTransTube);
                if ($valTrT !== '') $carry['transport_tube'] = (int) $valTrT;
                $valTrF = $this->cell($r, $colTransFibre);
                if ($valTrF !== '') $carry['transport_fibre'] = (int) $valTrF;
                $valSpl = $this->cell($r, $colSplitter);
                if ($valSpl !== '') $carry['splitter_name'] = $valSpl;
                $valSplO = $this->cell($r, $colSplitOut);
                if ($valSplO !== '') $carry['splitter_output'] = $valSplO;
                $valOdf = $this->cell($r, $colOdf);
                if ($valOdf !== '') $carry['odf_name'] = $valOdf;
                $valOdfP = $this->cell($r, $colOdfPort);
                if ($valOdfP !== '') $carry['odf_port'] = $valOdfP;
                $projet = $this->cell($r, $colProjet) ?: 'FTTH';

                // Chercher le PBO final sur la ligne (dernière cellule OBJECT NAME non vide)
                $pboDest = null;
                foreach (array_reverse($headers, true) as $ci => $h) {
                    if (str_contains(strtolower($h), 'object name')) {
                        $val = $this->cell($r, $ci);
                        if ($val !== '') {
                            $pboDest = $val;
                            break;
                        }
                    }
                }

                // Créer une ligne par saut SPC (colonne Action)
                $sautNum = 1;
                foreach ($actionCols as $ac) {
                    $action = $this->cell($r, $ac);
                    $objNom = $this->cell($r, $ac + 1);
                    if ($objNom === '' && $action === '') {
                        continue;
                    }
                    $cableIn = $this->cell($r, $ac - 3);
                    $tubeIn = (int) $this->cell($r, $ac - 2);
                    $fibreIn = (int) $this->cell($r, $ac - 1);

                    // Câble sortant juste après OBJECT NAME (en miroir dans le format GFO : Fibre | Tube | FOC Name, ou FOC Name | Tube | Fibre)
                    $hNext1 = strtolower(trim((string) ($headers[$ac + 2] ?? '')));
                    $hNext3 = strtolower(trim((string) ($headers[$ac + 4] ?? '')));
                    if (str_contains($hNext3, 'foc') || str_contains($hNext3, 'cable') || str_contains($hNext1, 'fiber') || str_contains($hNext1, 'fibre')) {
                        $fibreOut = (int) $this->cell($r, $ac + 2);
                        $tubeOut = (int) $this->cell($r, $ac + 3);
                        $cableOut = $this->cell($r, $ac + 4);
                    } else {
                        $cableOut = $this->cell($r, $ac + 2);
                        $tubeOut = (int) $this->cell($r, $ac + 3);
                        $fibreOut = (int) $this->cell($r, $ac + 4);
                    }

                    $batch[] = [
                        'entreprise_id' => $entrepriseId,
                        'sro_code' => mb_substr($sroCode, 0, 80),
                        'odb' => $this->strOrNull($carry['odb'], 100),
                        'olt_name' => $this->strOrNull($carry['olt_name'], 100),
                        'olt_carte' => $this->strOrNull($carry['olt_carte'], 40),
                        'olt_port' => $this->strOrNull($carry['olt_port'], 40),
                        'transport_cable' => $this->strOrNull($carry['transport_cable'], 140),
                        'transport_tube' => $carry['transport_tube'] ?: null,
                        'transport_fibre' => $carry['transport_fibre'] ?: null,
                        'splitter_name' => $this->strOrNull($carry['splitter_name'], 120),
                        'splitter_output' => $this->strOrNull($carry['splitter_output'], 30),
                        'odf_name' => $this->strOrNull($carry['odf_name'], 120),
                        'odf_port' => $this->strOrNull($carry['odf_port'], 40),
                        'projet' => mb_substr($projet, 0, 40),
                        'cable_entrant' => $this->strOrNull($cableIn, 140),
                        'tube_entrant' => $tubeIn > 0 ? $tubeIn : null,
                        'fibre_entrant' => $fibreIn > 0 ? $fibreIn : null,
                        'action' => mb_substr($action ?: 'Splice', 0, 40),
                        'objet_nom' => $this->strOrNull($objNom, 140),
                        'cable_sortant' => $this->strOrNull($cableOut ?: $cableIn, 140),
                        'tube_sortant' => $tubeOut > 0 ? $tubeOut : ($tubeIn > 0 ? $tubeIn : null),
                        'fibre_sortant' => $fibreOut > 0 ? $fibreOut : ($fibreIn > 0 ? $fibreIn : null),
                        'pbo_destination' => $this->strOrNull($pboDest, 140),
                        'ordre_saut' => $sautNum++,
                        'source' => 'import_xlsx',
                        'created_at' => $now,
                        'updated_at' => $now,
                    ];

                    $stats['lignes_importees']++;
                    if (count($batch) >= 300) {
                        DB::table('ftth_routing_fibres')->insert($batch);
                        $batch = [];
                    }
                }
            }

            if ($batch) {
                DB::table('ftth_routing_fibres')->insert($batch);
            }
            $stats['onglets_traites'][] = $sroCode;
        }

        return $stats;
    }

    private function parseWorksheetRows(string $xmlStr, array $sharedStrings): array
    {
        $xml = @simplexml_load_string($xmlStr);
        if (!$xml || !isset($xml->sheetData->row)) {
            return [];
        }
        $rows = [];
        foreach ($xml->sheetData->row as $row) {
            $r = [];
            foreach ($row->c as $c) {
                $ref = (string) $c['r'];
                $colLetters = preg_replace('/[0-9]+/', '', $ref);
                $colIdx = $this->colLettersToIndex($colLetters);
                $type = (string) $c['t'];
                $val = '';
                if ($type === 's') {
                    $idx = (int) $c->v;
                    $val = $sharedStrings[$idx] ?? '';
                } elseif ($type === 'inlineStr') {
                    $val = (string) ($c->is->t ?? '');
                } else {
                    $val = (string) ($c->v ?? '');
                }
                $r[$colIdx] = trim($val);
            }
            if ($r) {
                $max = max(array_keys($r));
                $dense = [];
                for ($i = 0; $i <= $max; $i++) {
                    $dense[$i] = $r[$i] ?? '';
                }
                $rows[] = $dense;
            }
        }
        return $rows;
    }

    private function colLettersToIndex(string $letters): int
    {
        $letters = strtoupper($letters);
        $index = 0;
        for ($i = 0; $i < strlen($letters); $i++) {
            $index = $index * 26 + (ord($letters[$i]) - ord('A') + 1);
        }
        return max(0, $index - 1);
    }

    private function findCol(array $headers, array $needles, int $startFrom = 0): int
    {
        for ($i = $startFrom; $i < count($headers); $i++) {
            $h = strtolower(trim((string) $headers[$i]));
            foreach ($needles as $n) {
                if (str_contains($h, $n)) {
                    return $i;
                }
            }
        }
        return -1;
    }

    private function cell(array $row, int $idx): string
    {
        if ($idx < 0 || !isset($row[$idx])) {
            return '';
        }
        return trim((string) $row[$idx]);
    }

    private function pick(array $row, array $keys)
    {
        foreach ($keys as $k) {
            if (array_key_exists($k, $row) && $row[$k] !== null && $row[$k] !== '') {
                return $row[$k];
            }
        }
        return null;
    }

    private function strOrNull($val, int $max): ?string
    {
        if ($val === null) return null;
        $s = trim((string) $val);
        return $s === '' ? null : mb_substr($s, 0, $max);
    }

    private function extractPoint(array $row): array
    {
        $lat = $this->pick($row, ['Latitude', 'latitude', 'LAT', 'lat', 'Y', 'y']);
        $lng = $this->pick($row, ['Longitude', 'longitude', 'LNG', 'lng', 'LON', 'X', 'x']);

        if ($lat !== null && $lng !== null && is_numeric($lat) && is_numeric($lng)) {
            $latF = (float) $lat;
            $lngF = (float) $lng;
            if (abs($latF) <= 90 && abs($lngF) <= 180 && ($latF != 0 || $lngF != 0)) {
                return [round($latF, 7), round($lngF, 7)];
            }
            if (abs($lngF) > 180 || abs($latF) > 90) {
                return $this->utm28NToLatLng($lngF, $latF);
            }
        }

        $geomRaw = $row['geom'] ?? $row['geometry'] ?? null;
        if ($geomRaw) {
            $coords = $this->decodeGpkgGeometry($geomRaw);
            return $this->centroidFromCoords($coords);
        }

        return [null, null];
    }

    private function centroidFromCoords(?array $coords): array
    {
        if (!$coords) {
            return [null, null];
        }
        if (isset($coords[0]) && is_numeric($coords[0]) && isset($coords[1]) && is_numeric($coords[1])) {
            return [round((float) $coords[0], 7), round((float) $coords[1], 7)];
        }
        $sumLat = 0.0;
        $sumLng = 0.0;
        $n = 0;
        $stack = [$coords];
        while ($stack) {
            $cur = array_pop($stack);
            if (is_array($cur) && count($cur) === 2 && is_numeric($cur[0]) && is_numeric($cur[1])) {
                $sumLat += (float) $cur[0];
                $sumLng += (float) $cur[1];
                $n++;
            } elseif (is_array($cur)) {
                foreach ($cur as $item) {
                    $stack[] = $item;
                }
            }
        }
        return $n > 0 ? [round($sumLat / $n, 7), round($sumLng / $n, 7)] : [null, null];
    }

    /**
     * Décode une géométrie binaire GeoPackage (GP header + WKB Point / LineString / Polygon / Multi*).
     * Retourne [lat, lng] pour un Point ou [[lat, lng], ...] pour une ligne/polygone.
     */
    private function decodeGpkgGeometry(string $blob): ?array
    {
        $len = strlen($blob);
        if ($len < 13 || substr($blob, 0, 2) !== 'GP') {
            return null;
        }
        $flags = ord($blob[3]);
        $envIndicator = ($flags >> 1) & 0x07;
        $envBytes = match ($envIndicator) {
            1 => 32,
            2, 3 => 48,
            4 => 64,
            default => 0,
        };
        $offset = 8 + $envBytes;
        if ($offset + 5 > $len) {
            return null;
        }
        return $this->parseWkb($blob, $offset);
    }

    private function parseWkb(string $blob, int &$offset): ?array
    {
        $len = strlen($blob);
        if ($offset + 5 > $len) {
            return null;
        }
        $byteOrder = ord($blob[$offset]);
        $offset += 1;
        $le = ($byteOrder === 1);
        $rawType = unpack($le ? 'V' : 'N', substr($blob, $offset, 4))[1];
        $offset += 4;

        $hasZ = ($rawType >= 1000 && $rawType < 2000) || ($rawType >= 3000 && $rawType < 4000) || (($rawType & 0x80000000) !== 0);
        $hasM = ($rawType >= 2000 && $rawType < 4000) || (($rawType & 0x40000000) !== 0);
        $geomType = $rawType & 0xFF;
        if ($geomType > 7) {
            $geomType = $rawType % 1000;
        }
        $stride = 16 + ($hasZ ? 8 : 0) + ($hasM ? 8 : 0);

        $readPt = function () use ($blob, &$offset, $le, $stride, $len): ?array {
            if ($offset + $stride > $len) {
                return null;
            }
            $x = unpack($le ? 'e' : 'E', substr($blob, $offset, 8))[1];
            $y = unpack($le ? 'e' : 'E', substr($blob, $offset + 8, 8))[1];
            $offset += $stride;
            if (abs($x) > 180 || abs($y) > 90) {
                return $this->utm28NToLatLng($x, $y);
            }
            return [round($y, 7), round($x, 7)]; // [lat, lng] pour Leaflet
        };

        if ($geomType === 1) { // Point
            return $readPt();
        }
        if ($geomType === 2) { // LineString
            if ($offset + 4 > $len) return null;
            $numPts = unpack($le ? 'V' : 'N', substr($blob, $offset, 4))[1];
            $offset += 4;
            $pts = [];
            for ($i = 0; $i < $numPts && $i < 2000; $i++) {
                $p = $readPt();
                if ($p) $pts[] = $p;
            }
            return $pts;
        }
        if ($geomType === 3) { // Polygon (outer ring)
            if ($offset + 4 > $len) return null;
            $numRings = unpack($le ? 'V' : 'N', substr($blob, $offset, 4))[1];
            $offset += 4;
            $ring = [];
            for ($r = 0; $r < $numRings; $r++) {
                if ($offset + 4 > $len) break;
                $numPts = unpack($le ? 'V' : 'N', substr($blob, $offset, 4))[1];
                $offset += 4;
                $pts = [];
                for ($i = 0; $i < $numPts && $i < 2000; $i++) {
                    $p = $readPt();
                    if ($p) $pts[] = $p;
                }
                if ($r === 0) $ring = $pts;
            }
            return $ring;
        }
        if (in_array($geomType, [4, 5, 6], true)) { // MultiPoint, MultiLineString, MultiPolygon
            if ($offset + 4 > $len) return null;
            $numGeoms = unpack($le ? 'V' : 'N', substr($blob, $offset, 4))[1];
            $offset += 4;
            $first = null;
            for ($g = 0; $g < $numGeoms; $g++) {
                $sub = $this->parseWkb($blob, $offset);
                if ($first === null && $sub) {
                    $first = $sub;
                }
            }
            return $first;
        }

        return null;
    }

    /**
     * Conversion UTM Zone 28N (EPSG:32628 - Guinée / Conakry / Matoto) vers WGS84 [lat, lng].
     */
    private function utm28NToLatLng(float $easting, float $northing): array
    {
        $a = 6378137.0;
        $e = 0.081819191;
        $e1sq = 0.006739497;
        $k0 = 0.9996;
        $zone = 28;

        $x = $easting - 500000.0;
        $y = $northing;
        $m = $y / $k0;
        $mu = $m / ($a * (1 - ($e ** 2) / 4 - 3 * ($e ** 4) / 64 - 5 * ($e ** 6) / 256));
        $e1 = (1 - sqrt(1 - $e ** 2)) / (1 + sqrt(1 - $e ** 2));

        $phi1 = $mu
            + (3 * $e1 / 2 - 27 * ($e1 ** 3) / 32) * sin(2 * $mu)
            + (21 * ($e1 ** 2) / 16 - 55 * ($e1 ** 4) / 32) * sin(4 * $mu)
            + (151 * ($e1 ** 3) / 96) * sin(6 * $mu);

        $n1 = $a / sqrt(1 - ($e ** 2) * (sin($phi1) ** 2));
        $t1 = tan($phi1) ** 2;
        $c1 = $e1sq * (cos($phi1) ** 2);
        $r1 = $a * (1 - $e ** 2) / pow(1 - ($e ** 2) * (sin($phi1) ** 2), 1.5);
        $d = $x / ($n1 * $k0);

        $lat = $phi1 - ($n1 * tan($phi1) / $r1) * (
            ($d ** 2) / 2
            - (5 + 3 * $t1 + 10 * $c1 - 4 * ($c1 ** 2) - 9 * $e1sq) * ($d ** 4) / 24
            + (61 + 90 * $t1 + 298 * $c1 + 45 * ($t1 ** 2) - 252 * $e1sq - 3 * ($c1 ** 2)) * ($d ** 6) / 720
        );

        $lon0 = deg2rad(($zone - 1) * 6 - 180 + 3);
        $lon = $lon0 + (
            $d
            - (1 + 2 * $t1 + $c1) * ($d ** 3) / 6
            + (5 - 2 * $c1 + 28 * $t1 - 3 * ($c1 ** 2) + 8 * $e1sq + 24 * ($t1 ** 2)) * ($d ** 5) / 120
        ) / cos($phi1);

        return [round(rad2deg($lat), 7), round(rad2deg($lon), 7)];
    }
}
