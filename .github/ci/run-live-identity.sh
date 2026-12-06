#!/usr/bin/env bash
set -euo pipefail

readonly api_sha=${2:?Pass the expected HyFloAPI commit}
if [[ ! $api_sha =~ ^[a-f0-9]{40}$ ]]; then
  echo 'Expected an exact HyFloAPI commit SHA.' >&2
  exit 1
fi
web_root=$(git rev-parse --show-toplevel)
api_checkout=$(cd "${1:?Pass the pinned HyFloAPI checkout directory}" && pwd)
if [[ $(git -C "$api_checkout" rev-parse HEAD) != "$api_sha" ]] ||
   [[ -n $(git -C "$api_checkout" status --porcelain --untracked-files=no) ]]; then
  echo "Use a clean HyFloAPI checkout at $api_sha." >&2
  exit 1
fi
cd "$web_root"

# Refuse to contact an existing service, including one at the intended dead upstream.
node --input-type=module <<'NODE'
import { createServer } from 'node:net';
for (const port of [18080, 18081, 14175, 14176]) {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
NODE

printf 'Live browser sources: HyFloWEB %s, HyFloAPI %s\n' "$(git rev-parse HEAD)" "$api_sha"
(cd "$api_checkout" && bash ./mvnw --batch-mode --no-transfer-progress -DskipTests package)
shopt -s nullglob
jars=("$api_checkout"/target/HyFloAPI-*.jar)
if (( ${#jars[@]} != 1 )); then
  echo 'Expected one packaged HyFloAPI executable.' >&2
  exit 1
fi
npx --no-install vite build --mode api --outDir dist-api

scratch_dir=$(mktemp -d)
api_pid=''
mysql_id=''
cleanup() {
  if [[ -n $api_pid ]]; then
    kill "$api_pid" 2>/dev/null || true
    wait "$api_pid" 2>/dev/null || true
  fi
  if [[ -n $mysql_id ]]; then docker rm -fv "$mysql_id" >/dev/null 2>&1 || true; fi
  rm -f -- "$scratch_dir/api.log"
  rmdir -- "$scratch_dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

db_password=$(openssl rand -hex 24)
db_root_password=$(openssl rand -hex 24)
jwt_key=$(openssl rand -base64 32)
setup_secret=$(openssl rand -base64 32)
export HYFLO_R02_PASSWORD
HYFLO_R02_PASSWORD=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then
  for value in "$db_password" "$db_root_password" "$jwt_key" "$setup_secret" "$HYFLO_R02_PASSWORD"; do
    printf '::add-mask::%s\n' "$value"
  done
fi

echo 'Starting disposable MySQL 8.4.'
mysql_id=$(MYSQL_ROOT_PASSWORD="$db_root_password" MYSQL_PASSWORD="$db_password" \
  docker run --detach --publish 127.0.0.1::3306 \
  --env MYSQL_ROOT_PASSWORD --env MYSQL_PASSWORD \
  --env MYSQL_DATABASE=hyflo_r02 --env MYSQL_USER=hyflo_r02 mysql:8.4)
mysql_address=$(docker port "$mysql_id" 3306/tcp)
if [[ ! $mysql_address =~ ^127\.0\.0\.1:[0-9]+$ ]]; then
  echo 'Expected a loopback MySQL port.' >&2
  exit 1
fi
db_ready=false
for (( attempt=1; attempt<=60; attempt++ )); do
  if MYSQL_PWD="$db_password" docker exec --env MYSQL_PWD "$mysql_id" \
      mysql --protocol=tcp --host=127.0.0.1 --user=hyflo_r02 --database=hyflo_r02 \
      --execute='SELECT 1' >/dev/null 2>&1; then
    db_ready=true
    break
  fi
  sleep 2
done
if [[ $db_ready != true ]]; then echo 'MySQL did not become ready.' >&2; exit 1; fi

echo 'Starting pinned HyFloAPI on loopback.'
HYFLO_DB_URL="jdbc:mysql://$mysql_address/hyflo_r02?allowPublicKeyRetrieval=true&sslMode=DISABLED" \
HYFLO_DB_USERNAME=hyflo_r02 HYFLO_DB_PASSWORD="$db_password" HYFLO_JWT_KEY="$jwt_key" \
HYFLO_SETUP_SECRET="$setup_secret" HYFLO_SETUP_OPERATOR=r02-ci \
HYFLO_ACCESS_SECONDS=10 HYFLO_SESSION_SECONDS=30 \
java -jar "${jars[0]}" --spring.profiles.active=dev --server.address=127.0.0.1 --server.port=18080 \
  --spring.jpa.show-sql=false >"$scratch_dir/api.log" 2>&1 &
api_pid=$!

api_ready=false
for (( attempt=1; attempt<=60; attempt++ )); do
  if curl --noproxy '*' --fail --silent --max-time 2 http://127.0.0.1:18080/hyflo/api/actuator/health |
      node -e 'const s = require("node:fs").readFileSync(0, "utf8"); process.exit(s && JSON.parse(s).status === "UP" ? 0 : 1);' \
      >/dev/null 2>&1; then
    api_ready=true
    break
  fi
  if ! kill -0 "$api_pid" 2>/dev/null; then break; fi
  sleep 2
done
if [[ $api_ready != true ]]; then echo 'HyFloAPI health did not reach UP.' >&2; exit 1; fi

echo 'Provisioning the synthetic browser account through first-use setup.'
HYFLO_R02_SETUP_SECRET="$setup_secret" node --input-type=module <<'NODE'
const response = await fetch('http://127.0.0.1:18080/hyflo/api/v1/setup/initialize', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Hyflo-Setup-Secret': process.env.HYFLO_R02_SETUP_SECRET,
  },
  body: JSON.stringify({
    companyCode: 'R02_SMOKE',
    companyNameEn: 'R02 Synthetic Company',
    username: 'r02-smoke',
    email: 'r02-smoke@example.invalid',
    password: process.env.HYFLO_R02_PASSWORD,
  }),
  signal: AbortSignal.timeout(20_000),
});
if (response.status !== 204) throw new Error('Synthetic setup failed with HTTP ' + response.status);
NODE
npx --no-install playwright test --config playwright.live.config.ts --grep-invert '@r07'

echo 'Loading synthetic R07 inventory and topology in disposable MySQL.'
MYSQL_PWD="$db_password" docker exec -i --env MYSQL_PWD "$mysql_id" \
  mysql --protocol=tcp --host=127.0.0.1 --user=hyflo_r02 --database=hyflo_r02 \
  < .github/ci/r07-live-network-fixture.sql
npx --no-install playwright test --config playwright.live.config.ts --grep '@r07'
