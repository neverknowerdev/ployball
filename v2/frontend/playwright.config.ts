import { defineConfig, devices } from '@playwright/test';

// End-to-end tests against a running app and backend canister.
//   Local:  next dev (NEXT_PUBLIC_BACKEND_CANISTER_ID, NEXT_PUBLIC_IC_HOST) on :3001
//   CI:     `icp deploy -e local`, then E2E_BASE_URL=http://<frontend id>.localhost:8000
// Every test signs up fresh accounts, so tests share one canister safely.
export default defineConfig({
    testDir: './e2e',
    timeout: 180_000,
    expect: { timeout: 20_000 },
    fullyParallel: false,
    workers: 1,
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
});
