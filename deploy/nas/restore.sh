#!/bin/sh
# Loads a pg_dump into Iris, replacing ALL its data.
#   sudo sh restore.sh <file.dump>
# The dump goes into a separate database and is swapped in only if it loads.
set -eu
PATH="$PATH:/usr/local/bin:/usr/builtin/bin"
IRIS_DIR="${IRIS_DIR:-/volume1/iris}"
DUMP=$(readlink -f "${1:?upotreba: restore.sh <fajl.dump>}")
[ -s "$DUMP" ] || { echo "Nema fajla: $DUMP"; exit 1; }
cd "$IRIS_DIR"
docker info >/dev/null 2>&1 || { echo "Pokreni sa sudo."; exit 1; }

sql() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -U iris -d "$1" -Atc "$2"; }
echo "SHA-256: $(sha256sum "$DUMP" | cut -d' ' -f1)"
printf 'Ovo menja SVE podatke u Irisu na ovom NAS-u. Upisi VRATI: '
read -r answer
[ "$answer" = VRATI ] || { echo "Prekinuto."; exit 1; }

docker compose exec -T backup sh /backup.sh now pre-restore
echo "Ucitavam kopiju..."
sql postgres 'drop database if exists iris_new'
sql postgres 'create database iris_new'
if ! docker compose exec -T db pg_restore -U iris -d iris_new --no-owner --exit-on-error < "$DUMP"; then
  sql postgres 'drop database if exists iris_new'
  echo "KOPIJA NIJE UCITANA. Iris je ostao kakav je bio."; exit 1
fi

docker compose stop frontend backend
sql postgres 'drop database if exists iris_old'
sql postgres "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('iris','iris_new') and pid <> pg_backend_pid()" >/dev/null
sql postgres 'begin; alter database iris rename to iris_old; alter database iris_new rename to iris; commit'
docker compose up -d
i=0
until curl -fs -m 3 -o /dev/null "http://127.0.0.1:${IRIS_PORT:-80}/api/healthz"; do
  i=$((i + 1))
  [ $i -lt 60 ] || { echo "Iris se nije podigao:"; docker compose logs --tail 40 backend; exit 1; }
  sleep 2
done
sql postgres 'drop database iris_old'
for t in tenants users customers work_orders catalog_items; do echo "$t: $(sql iris "select count(*) from $t")"; done
echo "PODACI UCITANI"
