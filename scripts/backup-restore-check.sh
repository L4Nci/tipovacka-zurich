#!/usr/bin/env bash
# Test obnovy zálohy: dešifruje dump a nahraje ho do PRÁZDNÉ lokální databáze.
# Použití: scripts/backup-restore-check.sh <soubor.dump.age> <soukromý-klíč-age.txt>
# Nikdy nespouštět proti živé databázi. Cílem je jen ověřit, že záloha jde obnovit.
set -euo pipefail
file="${1:?soubor .dump.age}"
key="${2:?soukromý klíč age}"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
age -d -i "$key" -o "$tmp/backup.dump" "$file"
pg_restore --list "$tmp/backup.dump" > "$tmp/list.txt"
echo "Obsah archivu: $(grep -c 'TABLE DATA' "$tmp/list.txt") tabulek s daty"
if [ -n "${RESTORE_TEST_DATABASE_URL:-}" ]; then
  case "$RESTORE_TEST_DATABASE_URL" in
    *supabase.co*|*pooler.supabase.com*) echo "Odmítám obnovu do Supabase."; exit 1;;
  esac
  pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --dbname "$RESTORE_TEST_DATABASE_URL" "$tmp/backup.dump"
  echo "Obnova do testovací databáze OK."
else
  echo "RESTORE_TEST_DATABASE_URL není nastaveno: ověřeno jen čtení archivu."
fi
