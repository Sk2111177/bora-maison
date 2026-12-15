#!/bin/sh
# Exécuté automatiquement par l'image postgres au premier démarrage (volume vide).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_pw="$ERP_OWNER_PASSWORD" -v app_pw="$ERP_APP_PASSWORD" -v db="$ERP_DB" \
  -f /bootstrap/bootstrap.sql
