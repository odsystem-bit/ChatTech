<?php

namespace App\Providers;

use Illuminate\Support\Facades\Schema;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        // Connecteur MySQL résilient haute charge : réessai exponentiel transparent (120ms..900ms)
        // en cas de pic simultané de connexions CloudLinux / MariaDB Governor (2002 / 1203 / 1040).
        $this->app->bind('db.connector.mysql', function () {
            return new class extends \Illuminate\Database\Connectors\MySqlConnector {
                public function connect(array $config)
                {
                    $delaysUs = [120000, 280000, 550000, 900000];
                    $lastErr = null;
                    for ($attempt = 0; $attempt <= count($delaysUs); $attempt++) {
                        try {
                            return parent::connect($config);
                        } catch (\Throwable $e) {
                            $lastErr = $e;
                            $msg = $e->getMessage();
                            $isTransient = str_contains($msg, '2002')
                                || str_contains($msg, '1203')
                                || str_contains($msg, '1040')
                                || str_contains($msg, 'Operation not permitted')
                                || str_contains($msg, 'max_user_connections');
                            if (!$isTransient || $attempt === count($delaysUs)) {
                                throw $e;
                            }
                            usleep($delaysUs[$attempt]);
                        }
                    }
                    throw $lastErr;
                }
            };
        });
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        Schema::defaultStringLength(191);
    }
}
