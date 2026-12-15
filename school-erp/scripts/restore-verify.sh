#!/bin/sh
# TEST DE RESTAURATION : restaure une sauvegarde dans une base temporaire, compare
# le nombre de lignes de chaque table avec la base source, vérifie que la RLS est
# toujours active, puis supprime la base temporaire. Code retour ≠ 0 en cas d'écart.
#
#   ADMIN_URL=postgres://postgres:...@host/postgres \
#   SOURCE_URL=postgres://erp_owner:...@host/school_erp \
#   APP_URL_TEMPLATE='postgres://erp_app:...@host/%s' \
#   scripts/restore-verify.sh backups/school_erp-XXXX.dump
#
# SOURCE_URL est facultatif (sans lui, seuls l'intégrité et la RLS sont vérifiées).
# À planifier (ex. chaque semaine) et à exécuter après toute modification de la procédure.
set -eu
DUMP="${1:?usage: restore-verify.sh <file.dump>}"
: "${ADMIN_URL:?ADMIN_URL (superuser) is required}"
TMPDB="restore_check_$(date -u +%Y%m%d%H%M%S)"

if [ -f "$DUMP.sha256" ]; then
  ( cd "$(dirname "$DUMP")" && sha256sum -c "$(basename "$DUMP").sha256" )
fi

cleanup() { psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $TMPDB" >/dev/null 2>&1 || true; }
trap cleanup EXIT

psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -qc "CREATE DATABASE $TMPDB OWNER erp_owner"
TMP_URL=$(echo "$ADMIN_URL" | sed "s#/[^/?]*\(?.*\)\{0,1\}\$#/$TMPDB\1#")
pg_restore --exit-on-error --no-password --dbname="$TMP_URL" "$DUMP"
echo "restored into $TMPDB"

COUNT_SQL="SELECT string_agg(format('%s=%s', c.relname,
  (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', c.relname), false, true, '')))[1]::text), ' ' ORDER BY c.relname)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'"

RESTORED=$(psql "$TMP_URL" -tAc "$COUNT_SQL")
echo "restored counts: $RESTORED"

FAIL=0
if [ -n "${SOURCE_URL:-}" ]; then
  SOURCE=$(psql "$SOURCE_URL" -tAc "$COUNT_SQL")
  if [ "$SOURCE" != "$RESTORED" ]; then
    echo "MISMATCH with source (writes since the backup are expected on a live system):"
    echo "  source:   $SOURCE"
    FAIL=1
  else
    echo "row counts identical to source"
  fi
fi

RLS_OFF=$(psql "$TMP_URL" -tAc "SELECT string_agg(relname, ',') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND relkind='r' AND relname NOT IN ('schema_migrations','permissions','role_templates','role_template_permissions') AND NOT relrowsecurity")
if [ -n "$RLS_OFF" ]; then echo "RLS DISABLED on: $RLS_OFF"; FAIL=1; else echo "RLS enabled on all tenant tables"; fi

if [ -n "${APP_URL_TEMPLATE:-}" ]; then
  LEAK=$(psql "$(printf "$APP_URL_TEMPLATE" "$TMPDB")" -tAc "SELECT count(*) FROM tenants")
  if [ "$LEAK" != "0" ]; then echo "RLS check failed: erp_app sees $LEAK tenants without context"; FAIL=1; else echo "erp_app without context sees 0 tenants"; fi
fi

LAST=$(psql "$TMP_URL" -tAc "SELECT max(version) FROM schema_migrations")
echo "schema version: $LAST"
[ "$FAIL" = 0 ] && echo "RESTORE TEST PASSED" || { echo "RESTORE TEST FAILED"; exit 1; }
