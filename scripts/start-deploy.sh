#!/usr/bin/env bash
# IDIMEPS-Santé — démarrage conteneur (Node + PHP/MySQL + IA Python).
# Un seul port public : $PORT (défaut 4173). Le reste est interne au conteneur.
set -euo pipefail

APP_DIR="${APP_DIR:-/app}"
cd "$APP_DIR"

export PORT="${PORT:-4173}"
export HOST="0.0.0.0"
export IDM_AI_PORT="${IDM_AI_PORT:-4176}"
export IDM_AI_HOST="${IDM_AI_HOST:-127.0.0.1}"
if [ "${IDM_LITE:-0}" = "1" ]; then
  export IDM_NLI_DISABLED=1
  export IDM_LLM_PRELOAD=0
fi
export PYTHONUNBUFFERED=1
export HF_HUB_OFFLINE=1
export TRANSFORMERS_OFFLINE=1

# Secrets de démonstration : générés au démarrage si non fournis.
export IDM_DB_NAME="${IDM_DB_NAME:-idimeps_sante}"
export IDM_DB_USER="${IDM_DB_USER:-idimeps_user}"
export IDM_DB_PASS="${IDM_DB_PASS:-$(python3 -c 'import secrets;print(secrets.token_hex(16))')}"
export IDM_DB_KEY="${IDM_DB_KEY:-$(python3 -c 'import secrets;print(secrets.token_urlsafe(24))')}"
export IDM_DB_HOST="127.0.0.1"
export IDM_DB_URL="${IDM_DB_URL:-http://127.0.0.1/api/state.php}"
export IDM_DB_USE_MYSQL="${IDM_DB_USE_MYSQL:-1}"

echo "[IDM-DEPLOY] Initialisation MariaDB..."
mkdir -p /run/mysqld
chown -R mysql:mysql /run/mysqld /var/lib/mysql
if [ ! -d /var/lib/mysql/mysql ]; then
  mariadb-install-db --user=mysql --datadir=/var/lib/mysql >/dev/null
fi
mysqld_safe --user=mysql --datadir=/var/lib/mysql --bind-address=127.0.0.1 >/tmp/idm-mariadb.log 2>&1 &
for i in $(seq 1 60); do
  if mariadb-admin ping --silent >/dev/null 2>&1; then break; fi
  sleep 1
done
mariadb-admin ping --silent >/dev/null

# Import du schéma avec le mot de passe configuré (aucun mot de passe par défaut connu).
SCHEMA="$(mktemp /tmp/idm-schema-XXXXXX.sql)"
sed "s/'idimeps2026'/'${IDM_DB_PASS}'/g" api/schema.sql > "$SCHEMA"
mariadb < "$SCHEMA"
mariadb -e "ALTER USER '${IDM_DB_USER}'@'localhost' IDENTIFIED BY '${IDM_DB_PASS}'; FLUSH PRIVILEGES;"
rm -f "$SCHEMA"

echo "[IDM-DEPLOY] Démarrage de l'API PHP/MySQL locale (127.0.0.1:80)..."
php -S 127.0.0.1:80 -t "$APP_DIR" >/tmp/idm-php.log 2>&1 &

echo "[IDM-DEPLOY] Démarrage de l'assistant IA local (127.0.0.1:${IDM_AI_PORT})..."
python3 ai/serve.py >/tmp/idm-ai.log 2>&1 &
AI_WAIT=$([ "${IDM_LITE:-0}" = "1" ] && echo 30 || echo 180)
for i in $(seq 1 "$AI_WAIT"); do
  if curl -fsS "http://127.0.0.1:${IDM_AI_PORT}/health" >/dev/null 2>&1; then break; fi
  sleep 1
done

echo "[IDM-DEPLOY] Démarrage de l'application (0.0.0.0:${PORT})..."
exec node server/server.js
