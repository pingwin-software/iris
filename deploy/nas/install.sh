#!/bin/sh
# Installs Iris, or brings the files of an existing install up to date.
#   sudo sh install.sh [version]
# The version (e.g. 2.34.0) is needed for a new install. An existing one keeps
# what it runs, or moves up to the version given (the database is copied first). Touches only $IRIS_DIR and its own containers, keeps the data.
set -eu
PATH="$PATH:/usr/local/bin:/usr/builtin/bin"
IRIS_DIR="${IRIS_DIR:-/volume1/iris}"
IRIS_PORT="${IRIS_PORT:-80}"
cd "$(dirname "$(readlink -f "$0")")"

[ -z "${1:-}" ] || echo "$1" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "Neispravna verzija: $1"; exit 1; }
[ "$(id -u)" = 0 ] || { echo "Pokreni sa sudo."; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker ne radi."; exit 1; }
ENV_FILE="$IRIS_DIR/.env"
if [ -f "$ENV_FILE" ]; then
  [ ! -e "$IRIS_DIR/update-journal.json" ] || { echo "Azuriranje je u toku. Probaj kasnije."; exit 1; }
  version=$(sed -n 's/^IRIS_VERSION=//p' "$ENV_FILE")
  # Installs from before versions were pinned: keep what is running.
  [ -n "$version" ] || version=$(curl -fs -m 5 "http://127.0.0.1:$IRIS_PORT/version.json" | sed 's/.*"version":"\([^"]*\)".*/\1/')
  if [ -n "${1:-}" ] && [ "$1" != "$version" ]; then
    newest=$(printf '%s\n%s\n' "$version" "$1" | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)
    [ "$newest" = "$1" ] || { echo "Radi $version, a $1 je starija. Prekidam."; exit 1; }
    # Named here too: an interrupted run may have left .env without them.
    (cd "$IRIS_DIR" && IRIS_VERSION=$version IRIS_HOME=$IRIS_DIR docker compose exec -T backup sh /backup.sh now pre-install)
    version=$1
  fi
else
  version="${1:-}"
  [ ! -e "$IRIS_DIR" ] || { echo "$IRIS_DIR vec postoji, a nije od Irisa. Prekidam."; exit 1; }
  if netstat -tln 2>/dev/null | grep -qE "[:.]$IRIS_PORT "; then echo "Port $IRIS_PORT je zauzet. Prekidam."; exit 1; fi
fi
echo "$version" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "Navedi verziju, npr: sudo sh install.sh 2.34.0"; exit 1; }

mkdir -p "$IRIS_DIR/backups" "$IRIS_DIR/updates/status" "$IRIS_DIR/updates/requests"
chown root "$IRIS_DIR"; chmod 700 "$IRIS_DIR" "$IRIS_DIR/backups"
# 65532 is the API's user inside its container.
chown 65532 "$IRIS_DIR/updates/requests"; chmod 755 "$IRIS_DIR/updates/requests" "$IRIS_DIR/updates/status"
for f in docker-compose.yml docker-compose.override.yml backup.sh; do cp "$f" "$IRIS_DIR/$f"; done

umask 077
if [ ! -f "$ENV_FILE" ]; then
  pw=$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')
  [ ${#pw} -eq 48 ] || { echo "Nema lozinke za bazu. Prekidam."; exit 1; }
  cat > "$ENV_FILE" <<ENV
IRIS_ENV=production
COMPOSE_PROFILES=postgres
POSTGRES_PASSWORD=$pw
DATABASE_URL=postgres://iris:$pw@db:5432/iris?sslmode=disable
IRIS_SECURE_COOKIES=false
ENV
fi
if grep -q '^IRIS_VERSION=' "$ENV_FILE"; then
  sed -i "s/^IRIS_VERSION=.*/IRIS_VERSION=$version/" "$ENV_FILE"
else
  echo "IRIS_VERSION=$version" >> "$ENV_FILE"
fi
grep -q '^IRIS_HOME=' "$ENV_FILE" || echo "IRIS_HOME=$IRIS_DIR" >> "$ENV_FILE"

cd "$IRIS_DIR"
docker compose pull
docker compose up -d
i=0
until curl -fs -m 3 -o /dev/null "http://127.0.0.1:$IRIS_PORT/api/healthz"; do
  i=$((i + 1))
  [ $i -lt 60 ] || { echo "Iris se nije podigao:"; docker compose ps; docker compose logs --tail 40 backend; exit 1; }
  sleep 3
done
docker compose exec -T backup sh /backup.sh now install
docker compose ps
echo "IRIS RADI ($version)"
