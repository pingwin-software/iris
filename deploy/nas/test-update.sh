#!/bin/sh
# Rehearses updates with real containers: installs with install.sh, updates to a
# good version, then to one that destroys data and does not start.
#   sh deploy/nas/test-update.sh
# Needs Docker and Go. Uses ports 18090 and 18091 and a temporary folder, and
# removes everything it made.
set -eu
cd "$(dirname "$0")/../.."
BASE="${BASE:-2.33.1}" # released images the test versions are derived from
export DOCKER_DEFAULT_PLATFORM=linux/amd64
REG=localhost:18091
T=$(mktemp -d "${TMPDIR:-/tmp}/iris-update.XXXXXX"); T=$(cd "$T" && pwd -P)
# Compose names the project after this folder. Not "iris": the clean-up below
# removes the project's volumes, and that could be somebody's local stack.
PROJECT=iris-update-rehearsal
HOME_DIR="$T/$PROJECT"
WEB=http://127.0.0.1:18090
dc() { docker compose --project-directory "$HOME_DIR" "$@"; }
sql() { dc exec -T db psql -U iris -d iris -Atc "$1"; }
fail() { echo "FAILED: $*"; dc logs --no-log-prefix --tail 30 updater 2>&1; dc logs --no-log-prefix backend 2>&1 | grep -v 'GET http' | tail -15 || true; exit 1; }
cleanup() {
  # By label, so that it works however far the rehearsal got.
  for kind in container volume network; do
    all=""; [ $kind != container ] || all=-a
    docker $kind ls $all -q --filter "label=com.docker.compose.project=$PROJECT" | while read -r id; do
      docker $kind rm $([ $kind = network ] || echo -f) "$id" >/dev/null 2>&1 || true
    done
  done
  docker rm -f iris-update-registry >/dev/null 2>&1 || true
  docker image ls --format '{{.Repository}}:{{.Tag}}' | grep "^$REG/" | xargs docker image rm >/dev/null 2>&1 || true
  # Files in here may belong to container users.
  docker run --rm -v "$T:/t" alpine:3.21 sh -c 'rm -rf /t/*' >/dev/null 2>&1 || true
  rm -rf "$T" iris-api/cmd/update-breaker
}
trap cleanup EXIT INT TERM

echo "== images"
mkdir -p "$T/build" "$T/files" iris-api/cmd/update-breaker
cat > iris-api/cmd/update-breaker/main.go <<'GO'
package main

import (
	"database/sql"
	"log"
	"os"

	_ "github.com/jackc/pgx/v5/stdlib"
)

// A release gone wrong: it damages the database, then does not start.
func main() {
	db, err := sql.Open("pgx", os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal(err)
	}
	_, err = db.Exec("drop table if exists work_orders cascade")
	log.Fatalf("broken release (drop: %v)", err)
}
GO
(cd iris-api
 export CGO_ENABLED=0 GOOS=linux GOARCH=amd64
 go build -o "$T/build/iris-api" ./cmd/server
 go build -o "$T/build/breaker" ./cmd/update-breaker
 go build -o "$T/build/iris-updater" ./cmd/updater)
docker run -d --name iris-update-registry -p 18091:5000 registry:2 >/dev/null
image() { # name version dockerfile-lines
  printf '%s\n' "$3" | docker build -q -t "$REG/$1:$2" -f - "$T/build" >/dev/null
  docker push -q "$REG/$1:$2" >/dev/null
}
for v in 8.9.0 9.0.0 9.1.0 9.2.0; do
  bin=iris-api; [ $v != 9.2.0 ] || bin=breaker
  image iris-backend $v "FROM ghcr.io/pingwin-software/iris-backend:$BASE
COPY $bin /usr/local/bin/iris-api"
  image iris-frontend $v "FROM ghcr.io/pingwin-software/iris-frontend:$BASE
RUN echo '{\"version\":\"$v\"}' > /usr/share/nginx/html/version.json"
done
image iris-updater latest "FROM docker:29-cli
COPY iris-updater /usr/local/bin/iris-updater
ENTRYPOINT [\"/usr/local/bin/iris-updater\"]"

echo "== install 8.9.0, then 9.0.0 over it"
sed 's/"80:80"/"18090:80"/' deploy/docker-compose.yml > "$T/files/docker-compose.yml"
sed "s#ghcr.io/pingwin-software#$REG#; s#^    image: .*IRIS_VERSION.*#&\n    platform: linux/amd64#; s#IRIS_HOME: .*#&\n      IRIS_UPDATER_TEST_OFFER: \"\${TEST_OFFER:-}\"#" \
  deploy/nas/docker-compose.override.yml > "$T/files/docker-compose.override.yml"
cp deploy/nas/backup.sh deploy/nas/install.sh "$T/files/"
install() {
  docker run --rm --network host -v /var/run/docker.sock:/var/run/docker.sock -v "$T:$T" \
    -e IRIS_DIR="$HOME_DIR" -e IRIS_PORT=18090 -e DOCKER_DEFAULT_PLATFORM docker:29-cli \
    sh -c "apk add -q curl && sh $T/files/install.sh $1" > "$T/install.log" 2>&1
}
install 8.9.0 || { tail -30 "$T/install.log"; fail "install 8.9.0"; }
# An install from before versions were pinned, moved up by hand.
sed -i.bak '/^IRIS_VERSION=/d; /^IRIS_HOME=/d' "$HOME_DIR/.env"; rm "$HOME_DIR/.env.bak"
if install 8.8.0; then fail "a downgrade was accepted"; fi
grep -q starija "$T/install.log" || { tail "$T/install.log"; fail "downgrade refused for another reason"; }
install 9.0.0 || { tail -30 "$T/install.log"; fail "install 9.0.0"; }
tail -1 "$T/install.log"
printf 'test-admin-password-1' | dc exec -T backend irisctl create-user -tenant grafika-cobanovic \
  -username proba -role admin -password test-admin-password-1 >/dev/null || fail "create user"
sql "create table marker as select 'before' as v" >/dev/null

login() {
  curl -fs -c "$T/cookies" -H 'Content-Type: application/json' -o /dev/null \
    -d '{"orgSlug":"grafika-cobanovic","username":"proba","password":"test-admin-password-1"}' "$WEB/api/auth/login" || fail login
}
status() { curl -fs -m 5 -b "$T/cookies" "$WEB/api/system/update" || true; }
offer() {
  grep -v '^TEST_OFFER=' "$HOME_DIR/.env" > "$T/env" || true
  { cat "$T/env"; echo "TEST_OFFER=$1"; } > "$HOME_DIR/.env"
  dc up -d --no-deps updater >/dev/null 2>&1
  i=0; until status | grep -q "\"availableVersion\":\"$1\""; do i=$((i+1)); [ $i -lt 30 ] || fail "$1 not offered: $(status)"; sleep 1; done
}
update() { # version expected-state expected-version
  offer "$1"
  curl -fs -b "$T/cookies" -H 'Content-Type: application/json' -d "{\"version\":\"$1\"}" "$WEB/api/system/update" >/dev/null || fail "request $1"
  start=$(date +%s); down=0; i=0
  until status | grep -q "\"state\":\"$2\""; do
    curl -fs -m 2 -o /dev/null "$WEB/api/healthz" || down=$((down+1))
    ! status | grep -qE '"state":"(succeeded|rolled-back|failed)"' || status | grep -q "\"state\":\"$2\"" || fail "$1: $(status)"
    i=$((i+1)); [ $i -lt 150 ] || fail "$1: $(status)"; sleep 1
  done
  curl -fs "$WEB/version.json" | grep -q "\"$3\"" || fail "$1 left $(curl -s $WEB/version.json)"
  grep -q "^IRIS_VERSION=$3\$" "$HOME_DIR/.env" || fail "pinned to $(grep IRIS_VERSION "$HOME_DIR/.env")"
  echo "$1 -> $2, running $3, $(( $(date +%s) - start )) s in all, not answering for about $down s"
}
login
echo "== good version"; update 9.1.0 succeeded 9.1.0
sql "update marker set v = 'after 9.1.0'" >/dev/null
orders=$(sql "select count(*) from work_orders")
echo "== broken version"; update 9.2.0 rolled-back 9.1.0
[ "$(sql 'select v from marker')" = "after 9.1.0" ] || fail "marker lost"
[ "$(sql 'select count(*) from work_orders')" = "$orders" ] || fail "work orders lost"
[ "$(sql "select count(*) from pg_database where datname like 'iris_%'")" = 0 ] || fail "left databases behind"
login
curl -s -b "$T/cookies" -H 'Content-Type: application/json' -d '{"version":"9.0.0"}' -o /dev/null -w '%{http_code}' "$WEB/api/system/update" | grep -q 409 || fail "an old version was accepted"
echo "ALL PASSED"
