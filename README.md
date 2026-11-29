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

## Verify

```sh
npm run build
npx playwright install chromium
npm test
```

The browser tests run against the production build. For local review of that build, use `npm run preview`. A future static host needs a fallback to `index.html` for direct workspace URLs.

## Layout reference

The initial shell was informed by legacy HyFloWEB at `b046272a78daa96ff6722969c89d0c6cbc6bc36f` and HidraWEB at `355016263cd3abb097bdcc71721a5b6db8b1188d`. This baseline covers the sign-in screen, top bar, navigation, main workspace, scoped views and inspector. The first review can assess navigation grouping, operating scope placement, inspector behavior and landing page.
