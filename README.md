# HyFloWEB

An interactive layout baseline for the HyFlo pipeline operations workspace. The first pass uses bundled synthetic data and can run without a backend.

## Run

Use Node 24.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite and sign in using **operator / hyflo-demo**, the bundled demo account. The demo supports English, French and Arabic, desktop and mobile navigation, two synthetic operating scopes, and an asset inspector.

The login form checks the bundled demo account in the browser and controls demo navigation through a browser-tab flag. Use the displayed demo credentials only. It supplies no authentication or authorization guarantee. The application bundles all demo records and makes no API or telemetry requests. The demo session, selected scope and language are browser-tab preferences. Future backend-enabled workspaces require server authorization and approved API contracts.

## HyFloAPI identity mode

Use a running HyFloAPI with an initialized local account and a development database. Start the web app with:

```sh
npm run dev -- --mode api
```

Vite proxies `/hyflo/api` to `http://localhost:8080` by default. Set `HYFLO_API_PROXY_TARGET` if the development API uses another origin. For a static API-mode build, run `npm run build -- --mode api` and serve `/hyflo/api` from the same origin through a reverse proxy.

API mode uses `POST /hyflo/api/v1/auth/login`, `POST /hyflo/api/v1/auth/refresh`, `POST /hyflo/api/v1/auth/logout`, and `GET /hyflo/api/v1/me/profile`. Access and rotating refresh tokens stay in memory for the current page. A full reload requires signing in again. Operational workspaces and the scope selector remain available in demo mode while their server contracts are pending.

## Verify

```sh
npm run build
npx playwright install chromium
npm test
```

The browser tests run against the demo and API-mode production builds. API-mode tests intercept identity requests using contract fixtures. For local review of that build, use `npm run preview`. A future static host needs a fallback to `index.html` for direct workspace URLs.

## Live Identity smoke test

The separate `live-identity` CI job builds HyFloAPI commit `405159b80e4f8df681c1d8441052a28890e3161f`, starts disposable MySQL 8.4 and provisions a synthetic account through first-use setup. Chromium exercises Identity through the actual Vite proxy. The job verifies login rejection, live profile, token rotation, logout and revocation, session expiry, and backend unavailability. The regular `npm test` job still runs the demo and intercepted-API tests separately.

To reproduce locally, use Bash, Node 24, Java 25, Docker, curl, and OpenSSL. Check out the pinned HyFloAPI commit in a separate clean directory, then run from the HyFloWEB root:

```sh
npm ci
npx playwright install chromium
bash .github/ci/run-live-identity.sh ../HyFloAPI
```

The runner requires free loopback ports 18080, 18081, 14175 and 14176. It allocates a separate MySQL port, generates temporary credentials and removes its database container and application on exit. The run uses no existing account or database.

## Layout reference

The initial shell was informed by legacy HyFloWEB at `b046272a78daa96ff6722969c89d0c6cbc6bc36f` and HidraWEB at `355016263cd3abb097bdcc71721a5b6db8b1188d`. This baseline covers the sign-in screen, top bar, navigation, main workspace, scoped views and inspector. The first review can assess navigation grouping, operating scope placement, inspector behavior and landing page.
