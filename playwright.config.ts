import { defineConfig, devices } from '@playwright/test';

// End-to-end tests in a phone viewport, against a production build. Supabase is faked in the browser (e2e/backend.ts),
// so no database, edge functions or LLM are needed. See README.md, "Tests".
const PORT = 4173;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    // The service worker would answer requests itself, out of reach of the fake backend.
    serviceWorkers: 'block',
    locale: 'nl-NL',
    timezoneId: 'Europe/Vienna',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // iPhone layout bugs are WebKit bugs: the iPhone project runs Safari's engine. CI installs it; locally:
    // `npx playwright install webkit`, or run only `--project=android`.
    { name: 'iphone', use: { ...devices['iPhone 13'] } },
    { name: 'android', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `npm run build && npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    env: {
      VITE_SUPABASE_URL: 'http://supabase.e2e',
      VITE_SUPABASE_ANON_KEY: 'e2e-anon-key',
      VITE_VAPID_PUBLIC_KEY: '',
    },
  },
});
