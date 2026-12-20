#!/usr/bin/env bash
set -euo pipefail

readonly api_sha=${2:?Pass the expected HyFloAPI commit}
# Match the pinned API's default fixed authentication window; never raise its limits.
readonly auth_window_seconds=60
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

# Two-argument local invocation still exercises every lane with a fresh database each time.
lane=${3:-all}
case "$lane" in
  all)
    for id in 01 02 03 04; do bash "$0" "$api_checkout" "$api_sha" "$id"; done
    exit 0 ;;
  01|02|03|04) ;;
  *) echo "Unknown live lane: $lane" >&2; exit 2 ;;
esac
echo "Live Identity $lane"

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
scratch_dir=$(mktemp -d)
api_pid=''
preview_pids=()
mysql_id=''
cleanup() {
  for pid in "${preview_pids[@]}" "${compile_pid:-}" "${browser_pid:-}"; do
    if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  done
  if [[ -n $api_pid ]]; then
    kill "$api_pid" 2>/dev/null || true
    wait "$api_pid" 2>/dev/null || true
  fi
  if [[ -n $mysql_id ]]; then docker rm -fv "$mysql_id" >/dev/null 2>&1 || true; fi
  rm -f -- "$scratch_dir/wrapper.err" "$scratch_dir/api.log" "$scratch_dir/revocation.request" "$scratch_dir/revocation.done" "$scratch_dir/gis-revocation.request" "$scratch_dir/gis-revocation.done" \
    "$scratch_dir/p104-revocation.request" "$scratch_dir/p104-revocation.done" \
    "$scratch_dir/p105-revocation.request" "$scratch_dir/p105-revocation.done" \
    "$scratch_dir/p10603-revocation.request" "$scratch_dir/p10603-revocation.done"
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


# Only the wrapper download may retry. Never repeat packaging or browser checks.
prepare_maven() {
  local attempt status
  for attempt in 1 2 3; do
    if bash ./mvnw --version 2>"$scratch_dir/wrapper.err"; then
      return 0
    else
      status=$?
    fi
    cat "$scratch_dir/wrapper.err" >&2
    if (( attempt == 3 )) || ! grep -Eq '^(wget|curl): Failed to fetch https://repo[.]maven[.]apache[.]org/' "$scratch_dir/wrapper.err"; then
      return "$status"
    fi
    echo "Maven distribution download failed. Retrying after $((attempt * 3))s." >&2
    sleep "$((attempt * 3))"
  done
}

# Build the pinned executable while the container pulls and initializes.
(
  cd "$api_checkout"
  prepare_maven
  bash ./mvnw --batch-mode --no-transfer-progress -DskipTests package
) &
compile_pid=$!
if [[ ${GITHUB_ACTIONS:-} == true ]]; then
  npx --no-install playwright install --with-deps chromium &
  browser_pid=$!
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


wait "$compile_pid"
compile_pid=''
shopt -s nullglob
jars=("$api_checkout"/target/HyFloAPI-*.jar)
if (( ${#jars[@]} != 1 )); then
  echo 'Expected one packaged HyFloAPI executable.' >&2
  exit 1
fi
start_api() {
  echo 'Starting pinned HyFloAPI on loopback.'
  HYFLO_DB_URL="jdbc:mysql://$mysql_address/hyflo_r02?allowPublicKeyRetrieval=true&sslMode=DISABLED" \
  HYFLO_DB_USERNAME=hyflo_r02 HYFLO_DB_PASSWORD="$db_password" HYFLO_JWT_KEY="$jwt_key" \
  HYFLO_SETUP_SECRET="$setup_secret" HYFLO_SETUP_OPERATOR=r02-ci \
  HYFLO_ACCESS_SECONDS="$1" HYFLO_SESSION_SECONDS="$2" \
  HYFLO_LOGIN_WINDOW_SECONDS="$auth_window_seconds" HYFLO_LOGIN_GLOBAL_LIMIT=120 \
  HYFLO_LOGIN_IP_LIMIT=20 HYFLO_LOGIN_USERNAME_LIMIT=10 \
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

}

# Multi-actor engineering journeys do not exercise timed session expiry.
# Keep the short-token lifecycle tests in lane 01 (and lane 03 unchanged).
# Reuse lane 04's bounded fixture lifetimes to avoid artificial refresh pressure.
if [[ $lane == 02 || $lane == 04 ]]; then start_api 60 300; else start_api 10 30; fi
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
    initialPlatformRoleCode: 'P104D_BOOTSTRAP',
    initialPlatformRoleName: 'Synthetic platform bootstrap',
  }),
  signal: AbortSignal.timeout(20_000),
});
if (response.status !== 204) throw new Error('Synthetic setup failed with HTTP ' + response.status);
NODE

if [[ -n ${browser_pid:-} ]]; then wait "$browser_pid"; browser_pid=''; fi
npx --no-install vite build --mode api --outDir dist-api

# Both strict-port previews belong to this runner. Never attach to a pre-existing server.
start_preview() {
  local port=$1 upstream=$2 pid
  HYFLO_API_PROXY_TARGET="http://127.0.0.1:$upstream" node_modules/.bin/vite preview --mode api \
    --outDir dist-api --host 127.0.0.1 --port "$port" --strictPort &
  pid=$!
  preview_pids+=("$pid")
  for ((attempt=1; attempt<=100; attempt++)); do
    kill -0 "$pid" || return 1
    if curl --noproxy '*' --silent --fail --max-time 2 "http://127.0.0.1:$port/" >/dev/null; then return 0; fi
    sleep 0.1
  done
  echo "Preview failed on port $port" >&2
  return 1
}
start_preview 14175 18080
start_preview 14176 18081
export HYFLO_RUNNER_PREVIEWS=1

if [[ $lane == 01 ]]; then
  npx --no-install playwright test --config playwright.live.config.ts --grep-invert '@r07|@company|@giscompany|@p101|@p104|@p104e02|@p105|@p10603|@p10604|@p10605|@p10606|@p10607|@p10608|@r09'
  exit 0
fi

if [[ $lane == 02 ]]; then
  npx --no-install playwright test --config playwright.live.config.ts --grep '@p101-empty'
fi

echo 'Loading synthetic R07 inventory and topology in disposable MySQL.'
MYSQL_PWD="$db_password" docker exec -i --env MYSQL_PWD "$mysql_id" \
  mysql --protocol=tcp --host=127.0.0.1 --user=hyflo_r02 --database=hyflo_r02 \
  < .github/ci/r07-live-network-fixture.sql
# Reuse the explicitly configured ordinary R07 company role only in this disposable database.
set_company_permissions() {
  local mode=$1
  local overview=FALSE network=FALSE base_network=TRUE
  case "$mode" in
    ordinary) ;;
    map_only) base_network=FALSE ;;
    overview|revoke) overview=TRUE ;;
    network) network=TRUE ;;
    both) overview=TRUE; network=TRUE ;;
    *) return 1 ;;
  esac
  MYSQL_PWD="$db_password" docker exec -i --env MYSQL_PWD "$mysql_id" \
    mysql --protocol=tcp --host=127.0.0.1 --user=hyflo_r02 --database=hyflo_r02 <<SQL
START TRANSACTION;
SET @role = (SELECT r.F_00 FROM T_10_01_15 g
    JOIN T_10_01_04 r ON r.F_00 = g.F_09
    JOIN T_10_01_08 u ON u.F_00 = g.F_08
    WHERE u.F_01 = 'r02-smoke' AND r.F_04 = FALSE AND g.F_03 IS NULL);
DELETE rp FROM T_10_01_14 rp JOIN T_10_01_09 p ON p.F_00 = rp.F_02
 WHERE rp.F_01 = @role AND p.F_01 IN ('overview-inventory.global-read', 'network.global-read', 'network.read');
INSERT INTO T_10_01_14 (F_01, F_02)
 SELECT @role, F_00 FROM T_10_01_09
 WHERE (F_01 = 'overview-inventory.global-read' AND $overview)
    OR (F_01 = 'network.global-read' AND $network)
    OR (F_01 = 'network.read' AND $base_network);
COMMIT;
SQL
}

# The empty map must precede R07. Both admission modes and alarm revocation
# need the same modifications to that network. No later lane consumes this DB.
if [[ $lane == 02 ]]; then
npx --no-install playwright test --config playwright.live.config.ts --grep '@r07'
set_company_permissions map_only
# The fixture contains recorded French labels; negotiate UTF-8 explicitly instead of inheriting the container locale.
p101_fixture_ids=$(MYSQL_PWD="$db_password" docker exec -i --env MYSQL_PWD "$mysql_id" \
  mysql --default-character-set=utf8mb4 --protocol=tcp --host=127.0.0.1 --user=hyflo_r02 --database=hyflo_r02 --batch --skip-column-names \
  < .github/ci/p101-live-company-map-fixture.sql)
# Configure the geographic and classification contracts through the pinned HTTP API.
# Only prerequisite locality and topology rows were seeded by the SQL fixture.
p104d_locality_id=$(MYSQL_PWD="$db_password" docker exec --env MYSQL_PWD "$mysql_id" \
  mysql --protocol=tcp --host=127.0.0.1 --user=hyflo_r02 --database=hyflo_r02 --batch --skip-column-names \
  --execute="SELECT F_00 FROM T_10_03_06 WHERE F_01='P104D_CITY'")
p104d_curator_password=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then
  printf '::add-mask::%s\n' "$p104d_curator_password"
fi
HYFLO_P101_FIXTURE_IDS="$p101_fixture_ids" HYFLO_P104D_LOCALITY_ID="$p104d_locality_id" \
HYFLO_P104D_CURATOR_PASSWORD="$p104d_curator_password" node --input-type=module <<'NODE'
const root = 'http://127.0.0.1:18080/hyflo/api';
const reason = 'Synthetic P1-04D browser fixture';
const company = process.env.HYFLO_P101_FIXTURE_IDS.split(',').at(-1);
const localityId = process.env.HYFLO_P104D_LOCALITY_ID;
if (!/^[1-9][0-9]*$/.test(company) || !/^[1-9][0-9]*$/.test(localityId)) throw new Error('Missing synthetic fixture IDs');
async function call(path, status, method = 'GET', body, bearer) {
  const response = await fetch(root + path, {
    method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  });
  if (response.status !== status) throw new Error(method + ' ' + path + ': expected ' + status + ', got ' + response.status);
  return status === 204 ? undefined : response.json();
}
async function session(username, password) {
  const login = () => call('/v1/auth/login', 200, 'POST', { username, password });
  let tokens = await login();
  return async (path, status, method, body) => {
    if (Date.parse(tokens.sessionExpiresAt) - Date.now() < 3000) {
      tokens = await login();
    } else if (Date.parse(tokens.accessExpiresAt) - Date.now() < 3000) {
      tokens = await call('/v1/auth/refresh', 200, 'POST', { refreshToken: tokens.refreshToken });
    }
    return call(path, status, method, body, tokens.accessToken);
  };
}
const admin = await session('r02-smoke', process.env.HYFLO_R02_PASSWORD);
const account = await admin('/v1/identity/users?companyId=' + company, 201, 'POST', {
  username: 'p104d-curator', email: 'p104d-curator@example.invalid', userTypeCode: 'HUMAN', reason,
});
const user = '/v1/identity/users/' + account.id;
await admin(user + '/credential/initialize?companyId=' + company, 204, 'POST', {
  password: process.env.HYFLO_P104D_CURATOR_PASSWORD, reason,
});
const activated = await admin(user + '/activate?companyId=' + company, 200, 'POST', { reason });
if (activated.id !== account.id || activated.userStatusCode !== 'ACTIVE' || activated.userTypeCode !== 'HUMAN') {
  throw new Error('Synthetic curator activation did not return the active HUMAN account');
}
const role = await admin('/v1/platform/roles', 201, 'POST', {
  code: 'P104D_CURATOR', displayName: 'Synthetic map curator', platformRole: true, reason,
});
const permissionCodes = ['platform-facility-classification.read', 'platform-facility-classification.configure',
  'platform-map-place.read', 'platform-map-place.configure'];
const permissions = await admin('/v1/platform/permissions', 200);
for (const code of permissionCodes) {
  const permission = permissions.find(row => row.code === code && row.platformPermission && row.supported);
  if (!permission) throw new Error('Missing curator permission ' + code);
  await admin('/v1/platform/roles/' + role.id + '/permissions/' + permission.id + '/associate', 204, 'POST', { reason });
}
await admin(user + '/platform-role-grants/map-curator-initialize', 201, 'POST', { roleId: role.id, reason });
const curator = await session('p104d-curator', process.env.HYFLO_P104D_CURATOR_PASSWORD);
const categories = new Map((await curator('/v1/platform/facility-classification/categories', 200)).items.map(row => [row.code, row.categoryId]));
for (const [code, nameEn, nameFr] of [['PRODUCTION','Production','Production'], ['TRANSPORT','Transport','Transport'],
    ['TRANSFORMATION','Transformation','Transformation']]) {
  if (categories.has(code)) continue;
  const result = await curator('/v1/platform/facility-classification/categories', 201, 'POST', { code, nameEn, nameFr, nameAr: null });
  categories.set(code, result.categoryId);
}
const types = (await curator('/v1/platform/facility-classification/types', 200)).items;
for (const [code, category, station, markerKind] of [['CS','TRANSPORT',true,'compressor'],
    ['DT','TRANSFORMATION',false,'terminal'], ['P104D_PROD','PRODUCTION',false,'other'],
    ['P104D_OTHER_STATION','TRANSPORT',true,'station']]) {
  const type = types.find(row => row.code === code);
  if (!type || !categories.has(category)) throw new Error('Missing fixture classification ' + code);
  await curator('/v1/platform/facility-classification/types/' + type.typeId + '/assignment', 204, 'PUT', {
    categoryId: categories.get(category), station, terminal: code === 'DT', markerKind, expectedVersion: type.version,
  });
}
for (const [kind, nameEn, nameFr, latitudeDeg, longitudeDeg, published] of [
    ['CITY','Synthetic city','Ville synthétique',34.012,2.011,true],
    ['INTEREST_ZONE','Synthetic public zone','Zone publique synthétique',34.077,2.077,true],
    ['INTEREST_ZONE','Unpublished synthetic zone','Zone non publiée',34.045,2.04,false]]) {
  const point = await curator('/v1/platform/map-places', 201, 'POST', {
    kind, nameEn, nameFr, nameAr: null, latitudeDeg, longitudeDeg, localityId: kind === 'CITY' ? localityId : null,
    priority: 50, sourceReference: 'Synthetic browser fixture only',
  });
  if (published) await curator('/v1/platform/map-places/' + point.pointId + '/publish', 204, 'POST', { expectedVersion: point.version });
}
// Runtime schema comes from the running exact-pinned API, not a static snapshot.
const docs = await curator('/api-docs', 200);
for (const name of ['facilities', 'places']) {
  const operation = docs.paths['/v1/network/map/' + name]?.get;
  if (!operation || !['afterId','language'].every(key => operation.parameters?.some(p => p.name === key)) ||
      !operation.responses?.['200']?.content) throw new Error('Missing runtime shared-map contract ' + name);
}
for (const [schema, fields] of [['SharedMapFacility',['facilityTypeLabel','facilityCategory','station','terminal','markerKind']],
    ['SharedMapPlace',['pointId','kind','label','location','priority']]]) {
  const definition = docs.components.schemas[schema];
  if (!fields.every(field => definition?.required?.includes(field))) throw new Error('Missing required fields in ' + schema);
}
const sharedFacilitySchema = docs.components.schemas.SharedMapFacility;
const facilityOperation = docs.paths['/v1/network/map/facilities'].get;
const facilityPageRef = facilityOperation.responses['200'].content['application/json']?.schema?.$ref
  ?? facilityOperation.responses['200'].content['*/*']?.schema?.$ref;
const terminalSchema = sharedFacilitySchema.properties.terminal;
if (facilityPageRef !== '#/components/schemas/SharedMapFacilityPage' ||
    docs.components.schemas.SharedMapFacilityPage?.properties?.items?.items?.$ref !== '#/components/schemas/SharedMapFacility' ||
    !sharedFacilitySchema.required.includes('terminal') ||
    !(terminalSchema?.type === 'boolean' || (Array.isArray(terminalSchema?.type) && terminalSchema.type.length === 1 && terminalSchema.type[0] === 'boolean')) ||
    terminalSchema.nullable === true) throw new Error('Invalid runtime required terminal contract');
const responseSchema = path => {
  const operation = docs.paths[path]?.get;
  const schema = operation?.responses?.['200']?.content?.['application/json']?.schema
    ?? operation?.responses?.['200']?.content?.['*/*']?.schema;
  if (!schema?.$ref?.startsWith('#/components/schemas/')) throw new Error('Missing inventory schema reference: ' + path);
  return { operation, schema: docs.components.schemas[schema.$ref.split('/').at(-1)] };
};
const countKeys = ['pipelineSystems','pipelines','stations','pumpingStations','compressionStations'];
function checkInventory(schema, keys) {
  if (!schema?.required?.includes('asOfDate') || schema.properties.asOfDate?.format !== 'date' ||
      !keys.every(key => schema.required.includes(key) && schema.properties[key]?.type === 'integer' &&
        schema.properties[key]?.format === 'int64' && schema.properties[key]?.minimum === 0)) {
    throw new Error('Invalid runtime inventory schema');
  }
}
const mapInventory = responseSchema('/v1/network/map/inventory');
if (mapInventory.operation.parameters?.some(parameter => parameter.in === 'query')) throw new Error('Unexpected inventory selector');
checkInventory(mapInventory.schema, countKeys);
if (Object.keys(mapInventory.schema.properties).length !== 6) throw new Error('Unexpected map inventory fields');
const scopedKeys = [...countKeys,'inletTerminals','outletTerminals'];
checkInventory(responseSchema('/v1/overview/inventory').schema, scopedKeys);
const workspaceInventory = responseSchema('/v1/workspace/overview/inventory').schema;
const blockRef = workspaceInventory?.properties?.items?.items?.$ref;
if (!blockRef?.startsWith('#/components/schemas/')) throw new Error('Missing workspace inventory block reference');
checkInventory(docs.components.schemas[blockRef.split('/').at(-1)], scopedKeys);
console.log('Synthetic HTTP map configuration and runtime OpenAPI verified.');
NODE
HYFLO_P101_FIXTURE_IDS="$p101_fixture_ids" \
  npx --no-install playwright test --config playwright.live.config.ts --grep '@p101-records'
set_company_permissions network
HYFLO_P101_FIXTURE_IDS="$p101_fixture_ids" HYFLO_P104_MODE=allowed \
  npx --no-install playwright test --config playwright.live.config.ts --grep '@p104-selection'
(
  for (( attempt=0; attempt<600; attempt++ )); do
    if [[ -f "$scratch_dir/p104-revocation.request" ]]; then
      set_company_permissions map_only
      touch "$scratch_dir/p104-revocation.done"
      exit 0
    fi
    sleep 0.1
  done
  exit 1
) &
revocation_pid=$!
if HYFLO_P101_FIXTURE_IDS="$p101_fixture_ids" HYFLO_P104_MODE=revoke HYFLO_P104_SIGNAL="$scratch_dir/p104-revocation" \
    npx --no-install playwright test --config playwright.live.config.ts --grep '@p104-selection'; then
  wait "$revocation_pid"
else
  kill "$revocation_pid" 2>/dev/null || true
  wait "$revocation_pid" 2>/dev/null || true
  exit 1
fi
set_company_permissions network
p105_fixture_ids=$(MYSQL_PWD="$db_password" docker exec -i --env MYSQL_PWD "$mysql_id" \
  mysql --default-character-set=utf8mb4 --protocol=tcp --host=127.0.0.1 --user=hyflo_r02 --database=hyflo_r02 --batch --skip-column-names \
  < .github/ci/p105-live-asset-pages-fixture.sql)
p105_password=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then printf '::add-mask::%s\n' "$p105_password"; fi
HYFLO_P105_FIXTURE_IDS="$p105_fixture_ids" HYFLO_P105_PASSWORD="$p105_password" \
HYFLO_P105_SIGNAL="$scratch_dir/p105-revocation" node --input-type=module <<'NODE'
import { spawn } from 'node:child_process';
import { access, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const root = 'http://127.0.0.1:18080/hyflo/api';
const reason = 'Synthetic P1-05 browser fixture';
const [company, networkRole, pipeline, branch, facility] = process.env.HYFLO_P105_FIXTURE_IDS.split(',');
if (![company, networkRole, pipeline, branch, facility].every(id => /^[1-9][0-9]*$/.test(id ?? ''))) {
  throw new Error('Missing synthetic P1-05 fixture IDs');
}
const signal = process.env.HYFLO_P105_SIGNAL;
let tokens;
async function call(path, expected, method = 'GET', body, bearer) {
  const response = await fetch(root + path, {
    method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12_000),
  });
  if (response.status !== expected) throw new Error(method + ' ' + path + ': expected ' + expected + ', got ' + response.status);
  return expected === 204 ? undefined : response.json();
}
async function admin(path, status, method, body) {
  if (!tokens || Date.parse(tokens.sessionExpiresAt) - Date.now() < 3000) {
    tokens = await call('/v1/auth/login', 200, 'POST', { username: 'r02-smoke', password: process.env.HYFLO_R02_PASSWORD });
  } else if (Date.parse(tokens.accessExpiresAt) - Date.now() < 3000) {
    tokens = await call('/v1/auth/refresh', 200, 'POST', { refreshToken: tokens.refreshToken });
  }
  return call(path, status, method, body, tokens.accessToken);
}
const selector = '?companyId=' + company;
const account = await admin('/v1/identity/users' + selector, 201, 'POST', {
  username: 'p105-reader', email: 'p105-reader@example.invalid', userTypeCode: 'HUMAN', reason,
});
const user = '/v1/identity/users/' + account.id;
await admin(user + '/credential/initialize' + selector, 204, 'POST', { password: process.env.HYFLO_P105_PASSWORD, reason });
await admin(user + '/activate' + selector, 200, 'POST', { reason });
const validTo = new Date(Date.now() + 20 * 60_000).toISOString();
await admin(user + '/role-grants' + selector, 201, 'POST', { roleId: Number(networkRole), validTo, reason });
const role = await admin('/v1/platform/roles', 201, 'POST', {
  code: 'P105_ALARM_READER', displayName: 'Synthetic alarm reader', platformRole: false, reason,
});
const permissions = await admin('/v1/platform/permissions', 200);
const permission = permissions.find(entry => entry.code === 'alarm.read' && entry.supported && !entry.platformPermission);
if (!permission) throw new Error('Missing supported alarm.read permission');
await admin('/v1/platform/roles/' + role.id + '/permissions/' + permission.id + '/associate', 204, 'POST', { reason });
const grant = await admin(user + '/role-grants/alarm-reader-initialize' + selector, 201, 'POST', { roleId: role.id, reason });
if (grant.scopeType !== 'GLOBAL' || grant.validTo !== null || grant.companyId !== Number(company)) {
  throw new Error('Invalid first alarm-reader grant');
}

const docs = await admin('/api-docs', 200);
const workspace = '/v1/workspace/network';
for (const [path, schema, params] of [
  ['/pipelines/{pipelineId}/geometry', 'WorkspaceRouteGeometry', ['pipelineId', 'language']],
  ['/pipelines/{pipelineId}/schematic', 'Schematic', ['pipelineId']],
  ['/pipelines/{pipelineId}/placements', 'WorkspacePlacements', ['pipelineId']],
  ['/pipelines/{pipelineId}/alarms', 'AssetAlarmPage', ['pipelineId', 'language', 'afterId']],
  ['/assets/{assetId}', 'WorkspaceAssetDetail', ['assetId', 'language']],
  ['/assets/{assetId}/composition', 'WorkspaceComposition', ['assetId', 'language', 'afterFacilityId', 'afterInstallationId']],
  ['/assets/{assetId}/alarms', 'AssetAlarmPage', ['assetId', 'language', 'afterId']],
]) {
  const operation = docs.paths[workspace + path]?.get;
  if (!operation || operation.parameters?.length !== params.length ||
      !params.every(name => operation.parameters.some(parameter => parameter.name === name)) ||
      !Object.values(operation.responses?.['200']?.content ?? {}).some(value => value.schema?.$ref === '#/components/schemas/' + schema)) {
    throw new Error('Missing pinned asset OpenAPI contract ' + path);
  }
}
for (const [schema, fields] of [
  ['WorkspaceRouteGeometry', ['information']], ['WorkspaceAssetDetail', ['information']],
  ['WorkspaceComposition', ['children', 'equipment']], ['AssetAlarmPage', ['subjectTypeCode', 'subjectId', 'items', 'nextAfterId']],
]) {
  if (!fields.every(key => docs.components.schemas[schema]?.required?.includes(key))) throw new Error('Missing required fields in ' + schema);
}
// W4B: follow the running API's actual response schema, including nullable wrappers.
const w4bSchemas = docs.components.schemas;
const w4bAlternatives = schema => schema ? [schema, ...['oneOf','anyOf','allOf'].flatMap(key =>
  (schema[key] ?? []).flatMap(w4bAlternatives))] : [];
const w4bRefs = schema => [...new Set(w4bAlternatives(schema).flatMap(part => part.$ref ? [part.$ref] : []))];
const w4bType = (schema,type) => w4bAlternatives(schema).some(part => part.type===type ||
  (Array.isArray(part.type) && part.type.includes(type)));
const w4bNullable = schema => w4bType(schema,'null') || w4bAlternatives(schema).some(part => part.nullable===true);
const w4bResolve = (schema,name) => {
  const refs=w4bRefs(schema);
  if(refs.length!==1 || refs[0]!=='#/components/schemas/'+name || !w4bSchemas[name])
    throw Error('Invalid W4B schema reference '+name);
  return w4bSchemas[name];
};
const w4bGeometryOperation = docs.paths[workspace+'/pipelines/{pipelineId}/geometry'].get;
const w4bGeometry = w4bResolve(Object.values(w4bGeometryOperation.responses['200'].content)
  .find(value=>w4bRefs(value.schema).includes('#/components/schemas/WorkspaceRouteGeometry'))?.schema,'WorkspaceRouteGeometry');
if(!w4bGeometry.required?.includes('segmentDetails') || !w4bType(w4bGeometry.properties.segmentDetails,'array'))
  throw Error('Missing W4B composition contract');
const w4bInfo = w4bResolve(w4bGeometry.properties.information,'PipelineInformation');
const w4bSegment = w4bResolve(w4bGeometry.properties.segmentDetails.items,'WorkspaceSegmentDetail');
const w4bRequiredNullableString = (schema,field,format) => {
  const property=schema.properties?.[field];
  if(!schema.required?.includes(field) || !w4bNullable(property) || !w4bType(property,'string') ||
      (format && !w4bAlternatives(property).some(part=>part.format===format))) throw Error('Invalid W4B field '+field);
};
for(const field of ['decommissioningDate','retirementDate'])w4bRequiredNullableString(w4bInfo,field,'date');
for(const field of ['departureFacility','arrivalFacility']){
  if(!w4bSegment.required?.includes(field) || !w4bNullable(w4bSegment.properties[field]))throw Error('Invalid W4B endpoint '+field);
  const endpoint=w4bResolve(w4bSegment.properties[field],'SegmentFacilityReference');
  w4bRequiredNullableString(endpoint,'localityLabel');
}
const placementSchema = w4bSchemas.WorkspacePlacements;
if (!placementSchema?.required?.includes('placements') || !w4bType(placementSchema.properties?.placements,'array'))
  throw Error('Missing required placement array');
const reachSchema = w4bResolve(placementSchema.properties.placements.items,'ReachPlacement');
for (const field of ['companyId','systemScopeId','pipelineId','asOfDate']) {
  if (!w4bType(placementSchema.properties?.[field],'string')) throw Error('Invalid placement context '+field);
}
for (const field of ['pipelineId','connectionId','segmentId','fromNodeId','toNodeId','startChainageKm','endChainageKm','entryKm','exitKm','chainageBasis','sourceVersion','recordedAt']) {
  if (!w4bType(reachSchema.properties?.[field],'string')) throw Error('Invalid reach field '+field);
}
for (const field of ['parentConnectionId','junctionNodeId','parentTieKm']) {
  if (!w4bNullable(reachSchema.properties?.[field]) || !w4bType(reachSchema.properties?.[field],'string')) throw Error('Invalid nullable reach field '+field);
}
if (!w4bType(reachSchema.properties?.root,'boolean') || !w4bType(reachSchema.properties?.orientation,'integer')) throw Error('Invalid reach orientation/root contract');
const placementRevisionRefs=w4bRefs(placementSchema.properties?.publishedRevision);
if(placementRevisionRefs.length!==1||!placementRevisionRefs[0].startsWith('#/components/schemas/'))throw Error('Invalid placement revision reference');
const placementRevision=w4bSchemas[placementRevisionRefs[0].split('/').at(-1)];
if(!w4bType(placementRevision?.properties?.revisionId,'string')||!w4bType(placementRevision?.properties?.revisionNumber,'integer')||!w4bType(placementRevision?.properties?.publishedAt,'string'))throw Error('Invalid placement revision shape');
const w4bManagement=w4bResolve(w4bSchemas.SegmentPage?.properties?.items?.items,'SegmentDetail');
if(!w4bManagement.properties?.startPointKm || w4bManagement.properties.startChainageKm)throw Error('Workspace/management schema collision');
const appointment = docs.paths['/v1/identity/users/{userId}/role-grants/alarm-reader-initialize']?.post;
if (!appointment?.responses?.['201'] || Object.keys(docs.paths).some(path => path.startsWith(workspace) && path.includes('/telemetry'))) {
  throw new Error('Unexpected workspace appointment or telemetry OpenAPI');
}

const child = spawn('npx', ['--no-install', 'playwright', 'test', '--config', 'playwright.live.config.ts', '--grep', '@p105'],
  { stdio: 'inherit', env: process.env });
let browserFinished = false;
const browser = new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', code => {
    browserFinished = true;
    if (code === 0) resolve();
    else reject(new Error('P1-05 live Chromium failed'));
  });
});
const revoke = async () => {
  for (let attempt = 0; attempt < 600 && !browserFinished; attempt++) {
    const requested = await access(signal + '.request').then(() => true, () => false);
    if (requested) {
      await admin(user + '/role-grants/' + grant.id + '/revoke' + selector, 204, 'POST');
      await writeFile(signal + '.done', 'revoked', { flag: 'wx' });
      return;
    }
    await sleep(100);
  }
  throw new Error('The P1-05 browser did not request grant revocation');
};
try { await Promise.all([browser, revoke()]); }
finally { if (!browserFinished) child.kill('SIGTERM'); }
NODE
unset p105_password
p104e02_creator_password=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then printf '::add-mask::%s\n' "$p104e02_creator_password"; fi
HYFLO_P101_FIXTURE_IDS="$p101_fixture_ids" HYFLO_P104D_CURATOR_PASSWORD="$p104d_curator_password" \
HYFLO_P104E02_CREATOR_PASSWORD="$p104e02_creator_password" \
HYFLO_P104E02_CONTAINER="$mysql_id" MYSQL_PWD="$db_password" node --input-type=module <<'NODE'
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
const root='http://127.0.0.1:18080/hyflo/api';
const reason='Synthetic P1-04E.02 isolated browser fixture';
const company=process.env.HYFLO_P101_FIXTURE_IDS.split(',').at(-1);
const container=process.env.HYFLO_P104E02_CONTAINER;
const decimal=value=>/^[1-9][0-9]*$/.test(String(value));
if(!decimal(company)||!/^[0-9a-f]{64}$/.test(container)||!process.env.MYSQL_PWD)throw Error('Missing isolated fixture context');
function mysql(sql){
  const result=spawnSync('docker',['exec','--env','MYSQL_PWD',container,'mysql','--protocol=tcp','--host=127.0.0.1',
    '--user=hyflo_r02','--database=hyflo_r02','--batch','--skip-column-names','--execute='+sql],
    {encoding:'utf8',env:process.env});
  if(result.status!==0)throw Error('Isolated MySQL fixture operation failed');
  return result.stdout.trim();
}
async function call(path,status,method='GET',body,bearer){
  const response=await fetch(root+path,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),
    ...(bearer?{Authorization:'Bearer '+bearer}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
  if(response.status!==status)throw Error(method+' '+path+': expected '+status+', got '+response.status);
  return status===204?undefined:response.json();
}
function session(username,password){
  let tokens;
  return async(path,status,method,body)=>{
    if(!tokens||Date.parse(tokens.sessionExpiresAt)-Date.now()<3000)
      tokens=await call('/v1/auth/login',200,'POST',{username,password});
    else if(Date.parse(tokens.accessExpiresAt)-Date.now()<3000)
      tokens=await call('/v1/auth/refresh',200,'POST',{refreshToken:tokens.refreshToken});
    return call(path,status,method,body,tokens.accessToken);
  };
}
const admin=session('r02-smoke',process.env.HYFLO_R02_PASSWORD);
const curator=session('p104d-curator',process.env.HYFLO_P104D_CURATOR_PASSWORD);
const adminProfile=await admin('/v1/me/profile',200);
const curatorProfile=await curator('/v1/me/profile',200);
if(adminProfile.username!=='r02-smoke'||curatorProfile.username!=='p104d-curator'||String(curatorProfile.companyId)!==company||
   !decimal(adminProfile.userId)||!decimal(curatorProfile.userId))throw Error('Unexpected fixture actors');
const base='/v1/platform/facility-classification',visual='/v1/graphical-symbols';
await admin(base+'/symbols',403);
await curator(base+'/symbols',403);
const codes=['platform-graphical-symbol.read','platform-graphical-symbol.configure','platform-facility-type.create'];
const permissions=await admin('/v1/platform/permissions',200);
async function role(code,allowed){
  const row=await admin('/v1/platform/roles',201,'POST',{code,displayName:code,platformRole:true,reason});
  if(!decimal(row.id))throw Error('Invalid fixture role');
  for(const name of allowed){
    const permission=permissions.find(p=>p.code===name&&p.platformPermission&&p.supported);
    if(!permission||!decimal(permission.id))throw Error('Missing supported symbol capability '+name);
    await admin('/v1/platform/roles/'+row.id+'/permissions/'+permission.id+'/associate',204,'POST',{reason});
  }
  return row.id;
}
const holder=await role('P104E02_DELEGATOR',codes);
const symbolRole=await role('P104E02_CURATOR',codes.slice(0,2));
const creatorRole=await role('P104E02_CREATOR',[codes[2]]);
const grants=id=>'/v1/identity/users/'+id+'/platform-role-grants';
await admin(grants(curatorProfile.userId),403,'POST',{roleId:symbolRole,reason});
const verified=mysql("SELECT CONCAT(DATABASE(),':',F_00) FROM T_10_01_08 WHERE F_01='r02-smoke'");
const bootstrap=mysql("SELECT F_00 FROM T_10_01_08 WHERE F_01='hyflo-bootstrap'");
if(verified!=='hyflo_r02:'+adminProfile.userId||!decimal(bootstrap))throw Error('Fixture ownership mismatch');
// Test-only equivalent of API prepareSyntheticSymbolDelegator; never a real first-grant mechanism.
const inserted=mysql("INSERT INTO T_10_01_20 (F_01,F_04,F_05,F_08,F_09,F_10,A_01) VALUES (UTC_TIMESTAMP(6) - INTERVAL 5 SECOND,'Synthetic pre-existing symbol authority','"+randomUUID()+"',"+adminProfile.userId+","+holder+","+bootstrap+",0); SELECT ROW_COUNT()");
if(inserted!=='1')throw Error('Synthetic grant was not inserted exactly once');
const curatorGrant=await admin(grants(curatorProfile.userId),201,'POST',{roleId:symbolRole,reason});
const account=await admin('/v1/identity/users?companyId='+company,201,'POST',
  {username:'p104e02-creator',email:'p104e02-creator@example.invalid',userTypeCode:'HUMAN',reason});
if(!decimal(account.id))throw Error('Invalid fixture creator');
const user='/v1/identity/users/'+account.id;
await admin(user+'/credential/initialize?companyId='+company,204,'POST',{password:process.env.HYFLO_P104E02_CREATOR_PASSWORD,reason});
await admin(user+'/activate?companyId='+company,200,'POST',{reason});
const creatorGrant=await admin(grants(account.id),201,'POST',{roleId:creatorRole,reason});
await curator(base+'/symbols',200);
const creator=session('p104e02-creator',process.env.HYFLO_P104E02_CREATOR_PASSWORD);
await creator(base+'/symbols',403);
await creator(visual,200);
const docs=await curator('/api-docs',200);
const schemaRef=(operation,status,name)=>{
  if(!operation||!Object.values(operation.responses?.[status]?.content??{}).some(c=>c.schema?.$ref==='#/components/schemas/'+name))throw Error('Missing runtime response schema '+name);
};
for(const [path,method,status,name] of [
  [visual,'get','200','GraphicalSymbolVisualPage'],
  [base+'/symbols','get','200','GraphicalSymbolAdministrativePage'],
  [base+'/symbols','post','201','GraphicalSymbolAdministrative'],
  [base+'/symbols/{symbolId}','put','200','GraphicalSymbolAdministrative'],
  [base+'/symbols/{symbolId}/retire','post','200','GraphicalSymbolAdministrative'],
  [base+'/types','get','200','TypePage'],
  [base+'/types','post','201','Type'],
  [base+'/types/{typeId}/symbol','put','200','Type'],
])schemaRef(docs.paths[path]?.[method],status,name);
const schemas=docs.components.schemas;
const hasType=(schema,type)=>schema&&(schema.type===type||Array.isArray(schema.type)&&schema.type.includes(type)||
  ['oneOf','anyOf'].some(k=>schema[k]?.some(s=>s.type===type)));
const nullable=schema=>schema&&(schema.nullable===true||hasType(schema,'null'));
for(const name of ['GraphicalSymbolVisual','GraphicalSymbolAdministrative']){
  const s=schemas[name];
  if(!['symbolId','code','nameAr','nameFr','nameEn','svgContent','active','version'].every(k=>s?.required?.includes(k))||
     !hasType(s.properties.symbolId,'string')||!hasType(s.properties.version,'string')||
     (name==='GraphicalSymbolAdministrative')!==Object.hasOwn(s.properties,'referencingTypeCount'))throw Error('Invalid symbol schema '+name);
}
for(const name of ['GraphicalSymbolVisualPage','GraphicalSymbolAdministrativePage']){
  const s=schemas[name];
  if(!s?.required?.includes('items')||!s.required.includes('nextAfterId')||s.properties.items.maxItems!==50||
     !nullable(s.properties.nextAfterId))throw Error('Invalid bounded symbol page '+name);
}
// The accepted API's legacy wildcard-response routes do not promise a concrete OpenAPI schema.
// Their Asset payload is checked over real HTTP in @r07 and @p104e02. If published, check it too.
for(const path of ['/v1/network/assets','/v1/network/assets/{assetId}']){
  if(!docs.paths[path]?.get?.responses?.['200'])throw Error('Missing legacy scoped asset operation '+path);
}
// Resolve the corrected facility lookup through the actual published response chain.
schemaRef(docs.paths['/v1/facilities/lookups/{catalog}']?.get,'200','LookupPage');
const facilityLookupRef=schemas.LookupPage?.properties?.items?.items?.$ref;
if(facilityLookupRef!=='#/components/schemas/FacilityLookupEntry')throw Error('Invalid facility lookup response reference');
const facilityLookupName=facilityLookupRef.slice('#/components/schemas/'.length);
for(const name of ['FacilitySummary','FacilityDetail']){
  for(const field of ['facilityType','assetStatus']){
    if(schemas[name]?.properties?.[field]?.$ref!==facilityLookupRef)throw Error('Invalid facility lookup reference '+name+'.'+field);
  }
}
const facilityLookup=schemas[facilityLookupName];
if(!['categoryId','station','markerKind','graphicalSymbolRef'].every(k=>Object.hasOwn(facilityLookup?.properties??{},k))||
   Object.hasOwn(facilityLookup.properties,'equipmentTypeId')||
   !JSON.stringify(facilityLookup.properties.graphicalSymbolRef).includes('#/components/schemas/GraphicalSymbolSymbolRef'))
  throw Error('Invalid facility lookup schema identity');
schemaRef(docs.paths['/v1/equipment/lookups/{catalog}']?.get,'200','EquipmentLookupPage');
if(schemas.EquipmentLookupPage?.properties?.items?.items?.$ref!=='#/components/schemas/LookupEntry'||
   !['equipmentTypeId','modelNumber'].every(k=>Object.hasOwn(schemas.LookupEntry?.properties??{},k))||
   Object.hasOwn(schemas.LookupEntry.properties,'graphicalSymbolRef'))throw Error('Invalid equipment lookup schema identity');
for(const name of ['Node','CompanyAsset','SharedMapFacility','SchematicFacility','SegmentFacilityReference','FacilityInformation','ChildFacility',facilityLookupName,'Type',...(schemas.Asset?['Asset']:[])]){
  const s=schemas[name];
  if(!s?.required?.includes('graphicalSymbolRef')||!nullable(s.properties.graphicalSymbolRef))throw Error('Missing explicit nullable symbol reference '+name);
}
for(const name of ['GraphicalSymbolReference','GraphicalSymbolSymbolRef']){
  const s=schemas[name];
  if(!['symbolId','version'].every(k=>s?.required?.includes(k)&&hasType(s.properties[k],'string')))throw Error('Invalid symbol reference '+name);
}
const assignment=schemas.FacilityTypeSymbolAssignment;
if(!assignment?.required?.includes('symbolId')||!assignment.required.includes('expectedVersion')||!nullable(assignment.properties.symbolId))
  throw Error('Missing explicit nullable assignment field');
const child=spawnSync('npx',['--no-install','playwright','test','--config','playwright.live.config.ts','--grep','@p104e02'],
  {stdio:'inherit',env:process.env});
if(child.status!==0)throw Error('P1-04E.02 live browser failed');
await admin(grants(curatorProfile.userId)+'/'+curatorGrant.id+'/revoke',204,'POST',{reason});
await admin(grants(account.id)+'/'+creatorGrant.id+'/revoke',204,'POST',{reason});
await curator(base+'/symbols',403);
await creator(base+'/types',403);
console.log('Synthetic symbol delegation, revocation and runtime contract verified.');
NODE
unset p104d_curator_password p104e02_creator_password
echo 'Preparing isolated R09 Telemetry browser fixture.'
MYSQL_PWD="$db_password" docker exec -i --env MYSQL_PWD "$mysql_id" \
  mysql --protocol=tcp --host=127.0.0.1 --user=hyflo_r02 --database=hyflo_r02 \
  < .github/ci/r09-live-telemetry-fixture.sql
r09_password=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then printf '::add-mask::%s\n' "$r09_password"; fi
# The previous multi-actor scenarios share the API's peer/global login/refresh
# buckets. Start R09's fixture and browser journey in a new fixed window,
# without changing limits or retrying a failed protected action.
now=$(date +%s)
delay=$((auth_window_seconds - now % auth_window_seconds + 1))
echo "Waiting ${delay}s for the next authentication window before R09"
sleep "$delay"
HYFLO_R09_PASSWORD="$r09_password" HYFLO_R09_MYSQL="$mysql_id" MYSQL_PWD="$db_password" node --input-type=module <<'NODE'
import { spawnSync } from 'node:child_process';
const root='http://127.0.0.1:18080/hyflo/api';
const reason='Synthetic R09 browser fixture';
function sql(statement){
  const result=spawnSync('docker',['exec','--env','MYSQL_PWD',process.env.HYFLO_R09_MYSQL,'mysql','--protocol=tcp','--host=127.0.0.1','--user=hyflo_r02','--database=hyflo_r02','--batch','--skip-column-names','--execute',statement],{encoding:'utf8',env:process.env});
  if(result.status!==0)throw Error('R09 isolated fixture SQL failed');
  return result.stdout.trim();
}
function id(value){if(!/^[1-9][0-9]*$/.test(String(value))||!Number.isSafeInteger(Number(value)))throw Error('Invalid synthetic identity');return Number(value);}
async function call(path,status,method='GET',body,bearer){
  const response=await fetch(root+path,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(bearer?{Authorization:'Bearer '+bearer}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  if(response.status!==status)throw Error(method+' '+path+' returned '+response.status+', expected '+status);
  return status===204?undefined:response.json();
}
function session(username,password){
  let tokens;
  return async(path,status,method,body)=>{
    if(!tokens||Date.parse(tokens.sessionExpiresAt)-Date.now()<5000)tokens=await call('/v1/auth/login',200,'POST',{username,password});
    else if(Date.parse(tokens.accessExpiresAt)-Date.now()<5000)tokens=await call('/v1/auth/refresh',200,'POST',{refreshToken:tokens.refreshToken});
    return call(path,status,method,body,tokens.accessToken);
  };
}
const admin=session('r02-smoke',process.env.HYFLO_R02_PASSWORD);
const profile=await admin('/v1/me/profile',200);
const company=id(profile.companyId),adminId=id(profile.userId),scope='?companyId='+company;
if(sql("SELECT CONCAT(DATABASE(),':',F_00) FROM T_10_01_08 WHERE F_01='r02-smoke'")!=='hyflo_r02:'+adminId)throw Error('R09 fixture not isolated');
await admin('/v1/platform/capabilities/reconcile',200,'POST',{reason});
const permissions=await admin('/v1/platform/permissions',200);
async function role(code,codes){
  const row=await admin('/v1/platform/roles',201,'POST',{code,displayName:code,platformRole:false,reason});
  const roleId=id(row.id);
  for(const code of codes){
    const p=permissions.find(p=>p.code===code&&!p.platformPermission&&p.supported);
    if(!p)throw Error('Missing R09 capability '+code);
    await admin('/v1/platform/roles/'+roleId+'/permissions/'+id(p.id)+'/associate',204,'POST',{reason});
  }
  return roleId;
}
const actors={};
for(const [actor,capability] of [['config','configure'],['capture','capture'],['reader','read'],['assessor','qualify']]){
  const username='r09-'+actor;
  const account=await admin('/v1/identity/users'+scope,201,'POST',{username,email:username+'@example.invalid',userTypeCode:'HUMAN',reason});
  const userId=id(account.id),user='/v1/identity/users/'+userId;
  await admin(user+'/credential/initialize'+scope,204,'POST',{password:process.env.HYFLO_R09_PASSWORD,reason});
  await admin(user+'/activate'+scope,200,'POST',{reason});
  const roleId=await role('R09_'+capability.toUpperCase(),['telemetry.'+capability]);
  const grant=await admin(user+'/role-grants/telemetry-initialize'+scope+'&capability=telemetry.'+capability,201,'POST',{roleId,reason});
  actors[actor]={userId,roleId,grantId:id(grant.id),username};
}
// Only disposable synthetic ordinary roles: no product default or actual user grant changes.
const networkRole=await role('R09_NETWORK',['network.read','operating-scope.read']);
function ordinaryGrant(user,role){
  sql("INSERT INTO T_10_01_15 (F_01,F_04,F_05,F_06,F_08,F_09,F_10,A_01) VALUES (UTC_TIMESTAMP(6)-INTERVAL 1 SECOND,'Synthetic R09 scope fixture','GLOBAL',"+company+","+id(user)+","+id(role)+","+adminId+",0)");
}
for(const actor of Object.values(actors))ordinaryGrant(actor.userId,networkRole);
ordinaryGrant(actors.capture.userId,actors.reader.roleId);
const config=session(actors.config.username,process.env.HYFLO_R09_PASSWORD);
const system=id(sql("SELECT F_00 FROM T_30_01_06 WHERE F_01='R09_MEASUREMENT'"));
const empty=id(sql("SELECT F_00 FROM T_30_01_06 WHERE F_01='R09_EMPTY'"));
const base='/v1/telemetry/systems/'+system;
const manual=String(id(sql("SELECT F_00 FROM T_40_01_01 WHERE F_01='MANUAL'")));
const metric=String(id(sql("SELECT F_00 FROM T_10_03_12 WHERE F_01='R09_PRESSURE'")));
const unit=String(id(sql("SELECT F_00 FROM T_10_03_03 WHERE F_01='R09_BAR'")));
const source=await config(base+'/sources'+scope,201,'POST',{code:'R09_MANUAL',nameEn:'Manual station',sourceNatureId:manual,reason});
const from=new Date(Date.now()-3600000).toISOString();
const point=await config(base+'/points'+scope,201,'POST',{code:'R09_POINT',nameEn:'Discharge pressure',sourceId:String(id(source.id)),metricId:metric,unitId:unit,effectiveFrom:from,reason});
// Verify actual ordinary-user admission before the browser runs; no synthetic response substitution.
for(const [actor,expected] of [['capture',['telemetry.capture','telemetry.read']],['reader',['telemetry.read']]]){
  const user=session(actors[actor].username,process.env.HYFLO_R09_PASSWORD);
  const own=await user('/v1/me/profile',200);
  if(own.companyId!==company||own.userId!==actors[actor].userId||own.userTypeCode!=='HUMAN'||own.userStatusCode!=='ACTIVE')
    throw Error('R09 '+actor+' profile admission mismatch');
  const grants=await user('/v1/me/permissions'+scope,200);
  if(grants.companyId!==company||!Array.isArray(grants.permissionCodes)||
     JSON.stringify(grants.permissionCodes.filter(code=>code.startsWith('telemetry.')).sort())!==JSON.stringify(expected))
    throw Error('R09 '+actor+' telemetry capability mismatch');
  // Use the authoritative first page to check both registered synthetic systems.
  const first=await user('/v1/me/operating-scopes',200);
  if(!first.items?.some(item=>item.scopeId==='pipeline-system:'+system)||
     !first.items?.some(item=>item.scopeId==='pipeline-system:'+empty))
    throw Error('R09 '+actor+' operating scope admission mismatch');
  const admitted=await user(base+'/points'+scope+'&language=en',200);
  if(!admitted.items?.some(item=>item.pointId===String(point.pointId)&&item.bindingId===String(point.bindingId)))
    throw Error('R09 '+actor+' point admission mismatch');
  const observations=await user(base+'/observations'+scope,200);
  if(!Array.isArray(observations.items)||observations.items.length!==0)
    throw Error('R09 '+actor+' initial observation state mismatch');
}
const docs=await admin('/api-docs',200);
const prefix='/v1/telemetry/systems/{pipelineSystemId}';
function schema(operation,status){
  const content=Object.values(operation?.responses?.[status]?.content??{}).find(c=>c.schema?.$ref);
  if(!content)throw Error('Missing R09 response schema '+status);
  return docs.components.schemas[content.schema.$ref.split('/').at(-1)];
}
for(const suffix of ['/points','/observations','/observations/{readingId}'])schema(docs.paths[prefix+suffix]?.get,'200');
const post=docs.paths[prefix+'/observations']?.post;
for(const status of ['200','201']){
  const response=schema(post,status);
  for(const field of ['id','pointId','bindingId','numericValue','unitId','companyId','pipelineSystemId'])
    if(response?.properties?.[field]?.type!=='string'&&!response?.properties?.[field]?.types?.includes('string'))throw Error('R09 response field mismatch '+field);
}
const requestRef=post?.requestBody?.content?.['application/json']?.schema?.$ref;
const request=docs.components.schemas[requestRef?.split('/').at(-1)];
for(const field of ['pointId','bindingId','numericValue','unitId','submissionId'])
  if(request?.properties?.[field]?.type!=='string'&&!request?.properties?.[field]?.types?.includes('string'))throw Error('R09 request field mismatch '+field);
const accepted=String(id(sql("SELECT F_00 FROM T_40_01_05 WHERE F_01='ACCEPTED'")));
const good=String(id(sql("SELECT F_00 FROM T_40_01_04 WHERE F_01='GOOD'")));
const child=spawnSync('npx',['--no-install','playwright','test','--config','playwright.live.config.ts','--grep','@r09'],{
  stdio:'inherit',env:{...process.env,HYFLO_R09_FIXTURE:JSON.stringify({company,system,empty,pointId:String(id(point.pointId)),bindingId:String(id(point.bindingId)),unit,accepted,good,actors})}});
if(child.status!==0)throw Error('R09 live browser failed');
if(sql("SELECT COUNT(*) FROM T_40_01_11 r JOIN T_40_01_09 b ON b.F_00=r.F_24 WHERE b.F_00="+id(point.bindingId))!=='1')throw Error('R09 duplicate raw measurement');
if(sql("SELECT COUNT(*) FROM T_20_02_01 WHERE F_01='telemetry' AND F_02='observation.capture'")!=='1')throw Error('R09 duplicate capture audit');
console.log('R09 real manual capture, exact retry, independent read and revocation verified.');
NODE
unset r09_password
exit 0
fi

if [[ $lane == 03 ]]; then
for mode in ordinary overview network both; do
  set_company_permissions "$mode"
  echo "Checking real R07.4.4 company capability: $mode"
  HYFLO_R744_MODE="$mode" npx --no-install playwright test --config playwright.live.config.ts --grep '@company'
done
set_company_permissions revoke
# A bounded test-only handshake revokes the grant while the browser session remains alive.
(
  for (( attempt=0; attempt<600; attempt++ )); do
    if [[ -f "$scratch_dir/revocation.request" ]]; then
      set_company_permissions ordinary
      touch "$scratch_dir/revocation.done"
      exit 0
    fi
    sleep 0.1
  done
  exit 1
) &
revocation_pid=$!
if HYFLO_R744_MODE=revoke HYFLO_R744_SIGNAL="$scratch_dir/revocation" \
    npx --no-install playwright test --config playwright.live.config.ts --grep '@company'; then
  wait "$revocation_pid"
else
  kill "$revocation_pid" 2>/dev/null || true
  wait "$revocation_pid" 2>/dev/null || true
  exit 1
fi
fi

echo 'Loading representative synthetic company GIS workload in disposable MySQL.'
MYSQL_PWD="$db_password" docker exec -i --env MYSQL_PWD "$mysql_id" \
  mysql --protocol=tcp --host=127.0.0.1 --user=hyflo_r02 --database=hyflo_r02 \
  < .github/ci/r0745-live-company-gis-fixture.sql

if [[ $lane == 03 ]]; then
for mode in network both; do
  set_company_permissions "$mode"
  HYFLO_R745_MODE="$mode" npx --no-install playwright test --config playwright.live.config.ts --grep '@giscompany'
done
set_company_permissions network
(
  for (( attempt=0; attempt<600; attempt++ )); do
    if [[ -f "$scratch_dir/gis-revocation.request" ]]; then
      set_company_permissions map_only
      touch "$scratch_dir/gis-revocation.done"
      exit 0
    fi
    sleep 0.1
  done
  exit 1
) &
revocation_pid=$!
if HYFLO_R745_MODE=revoke HYFLO_R745_SIGNAL="$scratch_dir/gis-revocation" \
    npx --no-install playwright test --config playwright.live.config.ts --grep '@giscompany'; then
  wait "$revocation_pid"
else
  kill "$revocation_pid" 2>/dev/null || true
  wait "$revocation_pid" 2>/dev/null || true
  exit 1
fi
exit 0
fi

# Reproduce the post-GIS access state before management exercises independent grants.
set_company_permissions map_only
echo 'Loading Organization management fixtures in disposable MySQL.'
organization_sql() {
  MYSQL_PWD="$db_password" docker exec -i --env MYSQL_PWD "$mysql_id" \
    mysql --protocol=tcp --host=127.0.0.1 --user=hyflo_r02 --database=hyflo_r02 "$@"
}
organization_sql < .github/ci/p10603-live-organization-fixture.sql

# Each group starts at most the reserved number of requests from this peer,
# including a margin for refresh. Charge the whole group to its ending window
# when it straddles a boundary. Never pause an active revocation handshake.
budget_window=0
used=0
reserve_auth() {
  local now window delay
  now=$(date +%s)
  window=$((now / auth_window_seconds))
  if (( window != budget_window )); then used=0; fi
  if (( used + $1 > 20 )); then
    delay=$((auth_window_seconds - now % auth_window_seconds + 1))
    echo "Waiting ${delay}s for the next authentication window before $2"
    sleep "$delay"
    used=0
  fi
  budget_window=$(( $(date +%s) / auth_window_seconds ))
  used=$((used + $1))
}
finish_group() {
  local window=$(( $(date +%s) / auth_window_seconds ))
  if (( window != budget_window )); then used=$1; budget_window=$window; fi
}

reserve_auth 5 organization
p10603_password=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then printf '::add-mask::%s\n' "$p10603_password"; fi
HYFLO_P10603_PASSWORD="$p10603_password" HYFLO_P10603_SIGNAL="$scratch_dir/p10603-revocation" node --input-type=module <<'NODE'
import { spawn } from 'node:child_process';
import { access, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
const origin = 'http://127.0.0.1:18080/hyflo/api';
const reason = 'Synthetic Organization browser setup';
const signal = process.env.HYFLO_P10603_SIGNAL;
async function api(path, expected, method = 'GET', body, token) {
  const response = await fetch(origin + path, {
    method, headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  });
  if (response.status !== expected) throw new Error(method + ' ' + path + ' returned ' + response.status + ', expected ' + expected);
  return expected === 204 ? undefined : response.json();
}
const login = () => api('/v1/auth/login', 200, 'POST', { username: 'r02-smoke', password: process.env.HYFLO_R02_PASSWORD });
let tokens = await login();
const admin = async (path, status, method, body) => {
  if (Date.parse(tokens.accessExpiresAt) - Date.now() < 8000) {
    tokens = await api('/v1/auth/refresh', 200, 'POST', { refreshToken: tokens.refreshToken });
  }
  return api(path, status, method, body, tokens.accessToken);
};
const { companyId } = await admin('/v1/me/profile', 200);
if (!Number.isSafeInteger(companyId) || companyId <= 0) throw new Error('Missing setup company');
const scope = '?companyId=' + companyId;
await admin('/v1/platform/capabilities/reconcile', 200, 'POST', { reason });
const catalog = [];
for (let after = 0;;) {
  const rows = await admin('/v1/platform/permissions?afterId=' + after, 200);
  if (!Array.isArray(rows) || rows.length > 100 || rows.some((row, index) => row.id <= (index ? rows[index - 1].id : after))) {
    throw new Error('Invalid permission catalog page');
  }
  catalog.push(...rows);
  if (rows.length < 100) break;
  after = rows.at(-1).id;
}
const selections = [];
for (const [actor, roleCode, displayName, prefix, platformRole] of [
  ['p10603-organization', 'P10603_ORGANIZATION', 'P10603 Organization Manager', 'organization', false],
  ['p10603-positions', 'P10603_POSITIONS', 'P10603 Shared Position Manager', 'platform-position', true],
]) {
  const account = await admin('/v1/identity/users' + scope, 201, 'POST', {
    username: actor, email: actor + '@example.invalid', userTypeCode: 'HUMAN', reason,
  });
  const user = '/v1/identity/users/' + account.id;
  await admin(user + '/credential/initialize' + scope, 204, 'POST', { password: process.env.HYFLO_P10603_PASSWORD, reason });
  const active = await admin(user + '/activate' + scope, 200, 'POST', { reason });
  if (active.id !== account.id || active.userStatusCode !== 'ACTIVE' || active.userTypeCode !== 'HUMAN') throw new Error('Invalid fixture account');
  const role = await admin('/v1/platform/roles', 201, 'POST', { code: roleCode, displayName, platformRole, reason });
  for (const action of ['read', 'manage']) {
    const permission = catalog.find(row => row.code === prefix + '.' + action && row.platformPermission === platformRole && row.supported);
    if (!permission) throw new Error('Missing fixture permission ' + prefix + '.' + action);
    await admin('/v1/platform/roles/' + role.id + '/permissions/' + permission.id + '/associate', 204, 'POST', { reason });
  }
  selections.push({ userId: account.id, roleId: role.id });
}

const docs = await admin('/api-docs', 200);
for (const [path, method, code, request, response, keys] of [
  ['/v1/organization/units', 'post', '201', 'UnitCreate', 'Unit', ['id', 'parentId', 'validFrom']],
  ['/v1/organization/employees', 'post', '201', 'EmployeeCreate', 'EmployeeRecord', ['id', 'employeeNumber', 'statusCode']],
  ['/v1/organization/employees/{employeeId}/assignments/transfer', 'post', '201', 'AssignmentTransfer', 'Assignment', ['id', 'employeeId', 'validFrom']],
  ['/v1/platform/positions', 'post', '201', 'PositionCreate', 'PositionRecord', ['id', 'code', 'levelId']],
  ['/v1/platform/positions/{positionId}/deactivate', 'post', '200', 'PositionDeactivate', 'PositionRecord', ['id', 'statusCode']],
]) {
  const operation = docs.paths[path]?.[method];
  const content = operation?.responses?.[code]?.content ?? {};
  if (!operation?.requestBody?.content?.['application/json']?.schema?.$ref.endsWith('/' + request) ||
      !Object.values(content).some(value => value.schema?.$ref?.endsWith('/' + response)) ||
      !keys.every(key => Object.hasOwn(docs.components.schemas[response]?.properties ?? {}, key))) {
    throw new Error('Organization OpenAPI mismatch at ' + path);
  }
}

const child = spawn('npx', ['--no-install', 'playwright', 'test', '--config', 'playwright.live.config.ts', '--grep', '@p10603'], {
  stdio: 'inherit', env: { ...process.env, HYFLO_P10603_SELECTIONS: JSON.stringify(selections), HYFLO_P10603_COMPANY: String(companyId) },
});
let finished = false;
const browser = new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', code => {
    finished = true;
    if (code === 0) resolve();
    else reject(new Error('P1-06.03 live Chromium failed'));
  });
});
try {
  await Promise.all([browser, (async () => {
    for (let attempt = 0; attempt < 600 && !finished; attempt++) {
      if (await access(signal + '.request').then(() => true, () => false)) {
        const grantId = Number(await readFile(signal + '.request', 'utf8'));
        if (!Number.isSafeInteger(grantId) || grantId <= 0) throw new Error('Invalid fixture grant ID');
        await admin('/v1/identity/users/' + selections[0].userId + '/role-grants/' + grantId + '/revoke' + scope, 204, 'POST');
        await writeFile(signal + '.done', 'revoked', { flag: 'wx' });
        return;
      }
      await sleep(100);
    }
    throw new Error('The P1-06.03 browser did not request grant revocation');
  })()]);
} finally {
  if (!finished) child.kill('SIGTERM');
}
NODE
unset p10603_password

if [[ $(organization_sql --skip-column-names --batch --execute="
  SELECT COUNT(DISTINCT F_02) FROM T_20_02_01 WHERE F_02 IN
    ('organization-manager.initialize','position-manager.initialize','unit.create','unit.rename',
     'position.create','position.amend','position.deactivate','employee.create','assignment.transfer','employee.terminate');
") != 10 ]]; then
  echo 'Missing persisted Organization audit operations.' >&2
  exit 1
fi
if [[ $(organization_sql --skip-column-names --batch --execute="
  SELECT COUNT(*) FROM T_10_02_12 a JOIN T_10_02_09 e ON e.F_00=a.F_05
  WHERE (e.F_01='P106-TRANSFER' AND a.F_02 IS NULL) OR (e.F_01='P106-TERMINATE' AND a.F_02=UTC_DATE());
") != 2 ]]; then
  echo 'Missing persisted assignment readback.' >&2
  exit 1
fi

finish_group 5
reserve_auth 3 identity
# Reuse the final Organization session settings and the employee created through its browser form.
export HYFLO_ID_EMPLOYEE HYFLO_ID_PASSWORD
HYFLO_ID_EMPLOYEE=$(organization_sql --skip-column-names --batch --execute="SELECT F_00 FROM T_10_02_09 WHERE F_01='P106-LIVE-HIRE'")
[[ $HYFLO_ID_EMPLOYEE =~ ^[1-9][0-9]*$ ]]
HYFLO_ID_PASSWORD=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then printf '::add-mask::%s\n' "$HYFLO_ID_PASSWORD"; fi
npx --no-install playwright test --config playwright.live.config.ts --grep '@p10604'
unset HYFLO_ID_EMPLOYEE HYFLO_ID_PASSWORD

finish_group 3
reserve_auth 4 parties
organization_sql < .github/ci/p10605-live-party-fixture.sql
export HYFLO_PARTY_PASSWORD
HYFLO_PARTY_PASSWORD=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then printf '::add-mask::%s\n' "$HYFLO_PARTY_PASSWORD"; fi
npx --no-install playwright test --config playwright.live.config.ts --grep '@p10605'
unset HYFLO_PARTY_PASSWORD

finish_group 4
reserve_auth 6 facilities
# Previous isolated map tests remove their temporary products. Add only the
# synthetic selector rows needed for the final positive status/product changes.
organization_sql <<'SQL'
INSERT INTO T_30_02_03 (F_01,F_04,F_05) VALUES ('P10606_REVIEWED','Synthetic reviewed',TRUE);
INSERT INTO T_10_03_09 (F_01,F_04,F_10) VALUES ('P10606_PRODUCT','Synthetic gas product',TRUE);
SQL
export HYFLO_FACILITY_PASSWORD
HYFLO_FACILITY_PASSWORD=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then printf '::add-mask::%s\n' "$HYFLO_FACILITY_PASSWORD"; fi
npx --no-install playwright test --config playwright.live.config.ts --grep '@p10606'
unset HYFLO_FACILITY_PASSWORD

finish_group 6
reserve_auth 6 network
# The GIS cleanup removed alternate classifications. Leave existing selections intact.
organization_sql <<'SQL'
INSERT INTO T_30_01_01 (F_01,F_04,F_05) VALUES ('P10607_SYSTEM','Synthetic distribution',TRUE);
INSERT INTO T_30_01_02 (F_01,F_04,F_05) VALUES ('P10607_LINE','Synthetic branch',TRUE);
INSERT INTO T_30_01_03 (F_01,F_04,F_05) VALUES ('P10607_STATUS','Synthetic reviewed',TRUE);
SQL
export HYFLO_NETWORK_PASSWORD
HYFLO_NETWORK_PASSWORD=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then printf '::add-mask::%s\n' "$HYFLO_NETWORK_PASSWORD"; fi
npx --no-install playwright test --config playwright.live.config.ts --grep '@p10607'
unset HYFLO_NETWORK_PASSWORD

finish_group 6
reserve_auth 6 equipment
# The P1-05 pump fixtures were removed. Add only synthetic selector catalog rows.
organization_sql <<'SQL'
SET @manufacturer = (SELECT F_00 FROM T_30_03_04 WHERE F_01='P10605_SAMPLE');
INSERT INTO T_30_02_02 (F_01,F_04,F_05) VALUES ('P10608_PUMP','Synthetic equipment type',TRUE);
SET @eq_type = LAST_INSERT_ID();
INSERT INTO T_30_02_06 (F_01,F_02,F_03,F_05,F_06) VALUES ('P10608_MODEL','Synthetic equipment model','MODEL-10608',@manufacturer,@eq_type);
INSERT INTO T_10_03_08 (F_01,F_04) VALUES ('P10608_DOMAIN','Synthetic pressure domain');
SET @eq_domain = LAST_INSERT_ID();
INSERT INTO T_10_03_03 (F_01,F_04,F_05,F_06,F_07) VALUES ('P10608_UNIT','Synthetic pressure unit','bar',TRUE,@eq_domain);
INSERT INTO T_30_02_08 (F_01,F_04,F_05,F_06,F_07,F_08,F_09) VALUES
  ('P10608_NUM','Synthetic pressure','NUMERIC',TRUE,TRUE,@eq_domain,@eq_type),
  ('P10608_TEXT','Synthetic text','TEXT',FALSE,TRUE,NULL,@eq_type),
  ('P10608_BOOL','Synthetic boolean','BOOLEAN',FALSE,TRUE,NULL,@eq_type),
  ('P10608_DATE','Synthetic date','DATE',FALSE,TRUE,NULL,@eq_type);
SQL
export HYFLO_EQUIPMENT_PASSWORD
HYFLO_EQUIPMENT_PASSWORD=$(openssl rand -hex 24)
if [[ ${GITHUB_ACTIONS:-} == true ]]; then printf '::add-mask::%s\n' "$HYFLO_EQUIPMENT_PASSWORD"; fi
npx --no-install playwright test --config playwright.live.config.ts --grep '@p10608'
unset HYFLO_EQUIPMENT_PASSWORD
