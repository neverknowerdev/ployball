import { defineConfig, devices } from '@playwright/test';

// End-to-end tests against a running app and backend canister.
//   Local:  next dev (NEXT_PUBLIC_BACKEND_CANISTER_ID, NEXT_PUBLIC_IC_HOST) on :3001
//   CI:     `icp deploy -e local`, then E2E_BASE_URL=http://<frontend id>.localhost:8000
// Every test signs up fresh accounts with unique team names, so tests share one
// canister safely and run in parallel. The one test that depends on what else
// is open in the canister (quick match takes the newest lobby) is in a
// `*.solo.spec.ts` file and runs alone after the others.
export default defineConfig({
    testDir: './e2e',
    timeout: 180_000,
    expect: { timeout: 20_000 },
    fullyParallel: true,
    // Each test drives 2-3 browsers; 3 workers keep a 4-core CI runner and
    // the local replica busy without starving either.
    workers: process.env.CI ? 3 : 2,
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
    use: {
        baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3001',
        ...devices['Pixel 7'],
        browserName: 'chromium',
        trace: 'retain-on-failure',
        video: process.env.E2E_VIDEO ? 'on' : 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    projects: [
        { name: 'parallel', testIgnore: /\.solo\.spec\.ts$/ },
        { name: 'solo', testMatch: /\.solo\.spec\.ts$/, dependencies: ['parallel'] },
    ],
});
