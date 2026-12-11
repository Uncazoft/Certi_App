#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/var/www/certiapp"
ENV_FILE="$APP_DIR/conocer_serve/.env"

echo "=== 1/6 Instalando paquetes base (Node.js 22 LTS, Nginx, Certbot, UFW) ==="
apt-get update -y
apt-get upgrade -y
apt-get install -y curl git nginx certbot python3-certbot-nginx ufw openssl ca-certificates build-essential python3

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d 'v')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "Node instalado: $(node -v) | npm: $(npm -v)"

echo "=== 2/6 Configurando Firewall (UFW) ==="
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable

echo "=== 3/6 Preparando archivo .env ==="
if [ ! -f "$ENV_FILE" ]; then
  cp "$APP_DIR/deploy/env.production.example" "$ENV_FILE"
  SEC1=$(openssl rand -hex 32)
  SEC2=$(openssl rand -hex 32)
  sed -i "s|^JWT_SECRET=.*|JWT_SECRET=${SEC1}|" "$ENV_FILE"
  sed -i "s|^JWT_REFRESH_SECRET=.*|JWT_REFRESH_SECRET=${SEC2}|" "$ENV_FILE"
  echo "Se creó $ENV_FILE con secretos JWT nuevos."
fi

git config --global --add safe.directory "$APP_DIR" || true

echo "=== 4/6 Instalando dependencias y compilando Frontend + Backend ==="
cd "$APP_DIR"
npm ci
npm --prefix conocer_serve ci
npm run build:todo

echo "=== 5/6 Configurando servicio systemd (certiapp) ==="
cp "$APP_DIR/deploy/certiapp.service" /etc/systemd/system/certiapp.service
chown -R www-data:www-data "$APP_DIR"
chmod 600 "$ENV_FILE"
systemctl daemon-reload
systemctl enable certiapp

echo "=== 6/6 Configurando Nginx ==="
cp "$APP_DIR/deploy/nginx-baikalestrategia.conf" /etc/nginx/sites-available/baikalestrategia
ln -sf /etc/nginx/sites-available/baikalestrategia /etc/nginx/sites-enabled/baikalestrategia
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

if grep -q "REEMPLAZAR_CON_SUPABASE" "$ENV_FILE"; then
  echo ""
  echo "=================================================================="
  echo "FALTA UN SOLO PASO ANTES DE ARRANCAR:"
  echo "1) Edita tus claves de Supabase en: nano $ENV_FILE"
  echo "2) Arranca el sistema:              systemctl restart certiapp"
  echo "3) Activa HTTPS gratis:             certbot --nginx -d baikalestrategia.com -d www.baikalestrategia.com"
  echo "=================================================================="
else
  systemctl restart certiapp
  echo "¡Servicio certiapp iniciado! Ahora ejecuta:"
  echo "certbot --nginx -d baikalestrategia.com -d www.baikalestrategia.com"
fi
