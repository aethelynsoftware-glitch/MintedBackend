#!/bin/sh
# Disposable local-only environment; never accepts a database URL from the caller.
set -eu
cd "$(dirname "$0")/.."
case "${1:-}" in ''|--smoke) ;; *) echo 'Usage: sh scripts/isolated-qr-local.sh [--smoke]' >&2; exit 1 ;; esac
if [ -n "${DOCKER_HOST:-}" ]; then echo 'Unset DOCKER_HOST for this local-only harness.' >&2; exit 1; fi
case "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" in
  unix://*) ;;
  *) echo 'A local Docker context is required.' >&2; exit 1 ;;
esac
task_tmp=$(mktemp -d)
db_id=''
app_id=''
network_id=''
relay_pid=''
cleanup() {
  [ -z "$relay_pid" ] || kill "$relay_pid" >/dev/null 2>&1 || true
  [ -z "$app_id" ] || docker stop "$app_id" >/dev/null 2>&1 || true
  [ -z "$db_id" ] || docker stop "$db_id" >/dev/null 2>&1 || true
  [ -z "$network_id" ] || docker network rm "$network_id" >/dev/null 2>&1 || true
  rm -rf "$task_tmp"
}
trap cleanup EXIT HUP INT TERM
token=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(8).toString("hex"))')
db_pass=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')
jwt=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')
db_name="minted_qr_$token"
image="minted-qr-local-$token"
umask 077
printf 'POSTGRES_USER=minted_test\nPOSTGRES_DB=%s\nPOSTGRES_PASSWORD=%s\n' "$db_name" "$db_pass" > "$task_tmp/db.env"
echo 'Building isolated test image; this may take several minutes.'
if ! docker build --target migration -t "$image" . >"$task_tmp/build.log" 2>&1; then
  echo 'Image build failed; no test environment was started.' >&2; exit 1
fi
network_id=$(docker network create --internal "minted-qr-$token")
if [ "$(docker network inspect -f '{{.Internal}} {{.Driver}}' "$network_id")" != 'true bridge' ]; then
  echo 'A dedicated internal bridge is required.' >&2; exit 1
fi
db_id=$(docker run -d --rm --network "$network_id" --env-file "$task_tmp/db.env" postgres@sha256:4e6e670bb069649261c9c18031f0aded7bb249a5b6664ddec29c013a89310d50)
if [ "$(docker inspect -f '{{len .NetworkSettings.Networks}}' "$db_id")" != 1 ] || [ "$(docker network inspect -f '{{len .Containers}}' "$network_id")" != 1 ]; then
  echo 'Unexpected test network membership.' >&2; exit 1
fi
ready=0
for unused in $(seq 1 60); do
  if docker exec "$db_id" pg_isready -U minted_test -d "$db_name" >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then echo 'Isolated database did not become ready.' >&2; exit 1; fi
if ! docker run --rm --network "container:$db_id" --entrypoint node "$image" -e 'const s=require("node:net").connect(443,"192.0.2.1"); s.setTimeout(2000); s.once("connect",()=>process.exit(1)); s.once("timeout",()=>process.exit(1)); s.once("error",e=>process.exit(["ENETUNREACH","EHOSTUNREACH"].includes(e.code)?0:1));'; then
  echo 'Test network egress probe failed or was inconclusive.' >&2; exit 1
fi
container_ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$db_id")
if ! node -e 'process.exit(require("node:net").isIP(process.argv[1]) === 4 ? 0 : 1)' "$container_ip"; then
  echo 'Invalid test container address.' >&2; exit 1
fi
node scripts/isolated-qr-relay.cjs "$container_ip" >"$task_tmp/relay-port" 2>"$task_tmp/relay.log" &
relay_pid=$!
for unused in $(seq 1 10); do
  [ ! -s "$task_tmp/relay-port" ] || break
  if ! kill -0 "$relay_pid" 2>/dev/null; then break; fi
  sleep 1
done
port=$(cat "$task_tmp/relay-port")
case "$port" in ''|*[!0-9]*) echo 'Local API relay did not start.' >&2; exit 1 ;; esac
printf 'NODE_ENV=test\nMINTED_ISOLATED_QR_HARNESS=true\nPORT=3000\nDATABASE_URL=postgresql://minted_test:%s@127.0.0.1:5432/%s?schema=public\nJWT_SECRET=%s\nCORS_ORIGIN=http://127.0.0.1:%s\nTRUST_PROXY_HOPS=0\nQR_MOCK_ENABLED=true\nDEMO_RESET_ENABLED=false\nSTRIPE_LEGACY_ENABLED=false\n' "$db_pass" "$db_name" "$jwt" "$port" > "$task_tmp/app.env"
if ! docker run --rm --network "container:$db_id" --env-file "$task_tmp/app.env" --entrypoint npm "$image" run db:migrate:deploy >"$task_tmp/migrate.log" 2>&1; then
  echo 'Migration failed; API was not started.' >&2; exit 1
fi
if ! docker exec -i "$db_id" psql -U minted_test -d "$db_name" -v ON_ERROR_STOP=1 < scripts/isolated-qr-fixtures.sql >"$task_tmp/fixtures.log" 2>&1; then
  echo 'Fixture failed; API was not started.' >&2
  sed -n '/^ERROR:/p' "$task_tmp/fixtures.log" >&2
  exit 1
fi
app_id=$(docker run -d --rm --network "container:$db_id" --env-file "$task_tmp/app.env" --entrypoint npm "$image" run start:prod)
ready=0
for unused in $(seq 1 60); do
  if curl -fs -o /dev/null "http://127.0.0.1:$port/health"; then ready=1; break; fi
  if ! kill -0 "$relay_pid" 2>/dev/null; then break; fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$app_id" 2>/dev/null || true)" != true ]; then break; fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then echo 'Test API did not become ready.' >&2; exit 1; fi
if [ "${1:-}" = '--smoke' ]; then
  if ! docker run --rm --network "container:$db_id" --env-file "$task_tmp/app.env" --entrypoint node "$image" scripts/isolated-qr-smoke.cjs; then
    echo 'Isolated QR smoke failed.' >&2; exit 1
  fi
  state=$(docker exec "$db_id" psql -U minted_test -d "$db_name" -tA -c "SELECT stock_quantity || ':' || (SELECT count(*) FROM payment_events WHERE event_type = 'qr.approved') FROM product_variants WHERE id = 'b2822001-5fd3-4de7-9400-62866bf2f303'")
  if [ "$state" != '4:1' ]; then echo 'Stock or event count was incorrect.' >&2; exit 1; fi
  echo 'Stock and payment event checks passed.'
  exit 0
fi
printf 'Isolated API available at http://127.0.0.1:%s; press Ctrl+C to stop and discard its database.\n' "$port"
docker wait "$app_id" >/dev/null
