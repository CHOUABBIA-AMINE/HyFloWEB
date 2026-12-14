import { defineConfig } from '@playwright/test';

const livePreview = 'http://127.0.0.1:14175';

export default defineConfig({
  testDir: './tests',
  testMatch: 'identity.live.spec.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: 'dot',
  use: {
    baseURL: livePreview,
    browserName: 'chromium',
    launchOptions: { executablePath: process.env.HYFLO_TEST_CHROMIUM },
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  webServer: process.env.HYFLO_RUNNER_PREVIEWS === "1" ? undefined : [
    {
      command: 'npm run preview -- --mode api --outDir dist-api --host 127.0.0.1 --port 14175 --strictPort',
      url: livePreview,
      env: { HYFLO_API_PROXY_TARGET: 'http://127.0.0.1:18080' },
    },
    {
      command: 'npm run preview -- --mode api --outDir dist-api --host 127.0.0.1 --port 14176 --strictPort',
      url: 'http://127.0.0.1:14176',
      env: { HYFLO_API_PROXY_TARGET: 'http://127.0.0.1:18081' },
    },
  ],
});
