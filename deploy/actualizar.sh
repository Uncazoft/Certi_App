#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/var/www/certiapp"

echo "=== Actualizando código desde Git ==="
git config --global --add safe.directory "$APP_DIR" || true
cd "$APP_DIR"
git fetch origin main
git reset --hard origin/main

echo "=== Instalando dependencias y recompilando ==="
npm ci
npm --prefix conocer_serve ci
npm run build:todo

echo "=== Ajustando permisos y reiniciando servicio ==="
chown -R www-data:www-data "$APP_DIR"
chmod 600 "$APP_DIR/conocer_serve/.env"
systemctl restart certiapp
systemctl status certiapp --no-pager -l
