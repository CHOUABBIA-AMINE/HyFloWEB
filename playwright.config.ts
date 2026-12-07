import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  use: {
    browserName: 'chromium',
    launchOptions: { executablePath: process.env.HYFLO_TEST_CHROMIUM },
  },
  projects: [
    { name: 'demo', testMatch: 'shell.spec.ts', use: { baseURL: 'http://127.0.0.1:4173' } },
    { name: 'api', testMatch: ['identity.spec.ts', 'workspace.spec.ts'], use: { baseURL: 'http://127.0.0.1:4174' } },
  ],
  webServer: [
    {
      command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
      url: 'http://127.0.0.1:4173',
    },
    {
      command: 'vite build --mode api --outDir dist-api && vite preview --mode api --outDir dist-api --host 127.0.0.1 --port 4174 --strictPort',
      url: 'http://127.0.0.1:4174',
      env: { VITE_HYFLO_ONLINE_SATELLITE: 'true' },
    },
  ],
});
