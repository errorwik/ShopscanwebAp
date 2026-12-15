import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  use: {
    baseURL: 'http://127.0.0.1:3199',
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'PORT=3199 DATA_DIR=./data/e2e-test NODE_ENV=test tsx server/index.ts',
    url: 'http://127.0.0.1:3199/health',
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
