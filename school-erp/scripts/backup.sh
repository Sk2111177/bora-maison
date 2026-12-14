#!/bin/sh
# Sauvegarde complète de la base (format custom pg_dump, compressé) + empreinte SHA-256.
#   DATABASE_OWNER_URL=postgres://erp_owner:...@host/school_erp BACKUP_DIR=./backups scripts/backup.sh
# Rotation : les sauvegardes plus anciennes que BACKUP_RETENTION_DAYS (30 par défaut) sont supprimées.
# Copie hors site : si BACKUP_UPLOAD_CMD est défini, il est exécuté avec le chemin du fichier
#   (ex. BACKUP_UPLOAD_CMD='aws s3 cp --sse AES256 {} s3://mon-bucket-prive/school-erp/').
set -eu
: "${DATABASE_OWNER_URL:?DATABASE_OWNER_URL is required}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION="${BACKUP_RETENTION_DAYS:-30}"
mkdir -p "$BACKUP_DIR"
umask 077
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
FILE="$BACKUP_DIR/school_erp-$STAMP.dump"

pg_dump --format=custom --compress=9 --no-password --file="$FILE.partial" "$DATABASE_OWNER_URL"
mv "$FILE.partial" "$FILE"
( cd "$BACKUP_DIR" && sha256sum "$(basename "$FILE")" > "$(basename "$FILE").sha256" )
# Vérification immédiate de lisibilité de l'archive.
pg_restore --list "$FILE" > /dev/null
echo "backup ok: $FILE ($(du -h "$FILE" | cut -f1))"

if [ -n "${BACKUP_UPLOAD_CMD:-}" ]; then
  sh -c "$(echo "$BACKUP_UPLOAD_CMD" | sed "s#{}#$FILE#g")"
  echo "uploaded: $FILE"
fi

find "$BACKUP_DIR" -name 'school_erp-*.dump*' -type f -mtime +"$RETENTION" -print -delete
