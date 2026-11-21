<?php
require __DIR__ . '/vendor/autoload.php';
$app = require_once __DIR__ . '/bootstrap/app.php';
$app->make('Illuminate\Contracts\Console\Kernel')->bootstrap();
$photos = \App\Models\Photo::withoutGlobalScopes()->whereNotNull('fichier')->take(10)->get(['id', 'intervention_id', 'type', 'fichier', 'url']);
echo json_encode($photos->toArray(), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
