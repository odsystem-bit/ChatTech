FROM php:8.4-fpm-alpine

RUN apk add --no-cache \
    bash curl git unzip icu-dev libzip-dev libpng-dev libjpeg-turbo-dev freetype-dev \
    sqlite-dev oniguruma-dev mariadb-client \
    && docker-php-ext-configure gd --with-freetype --with-jpeg \
    && docker-php-ext-install -j$(nproc) pdo pdo_mysql pdo_sqlite mbstring zip gd bcmath intl opcache

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

RUN printf "upload_max_filesize=256M\npost_max_size=256M\nmemory_limit=512M\nmax_execution_time=300\n" \
    > /usr/local/etc/php/conf.d/chaptech.ini

WORKDIR /var/www/html
