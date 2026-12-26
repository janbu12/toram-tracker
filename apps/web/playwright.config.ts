/** Playwright configuration for Toram Tracker E2E tests. */
export default {
  testDir: './e2e',
  timeout: 30_000,
  expect: {
    timeout: 5000,
  },
  fullyParallel: true,
  workers: process.env.CI ? 1 : 4,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:8787',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },

  webServer: {
    command: 'npm run start -w @toram/server',
    port: 8787,
    env: {
      DATA_DIR: 'C:\\Users\\Acer\\AppData\\Local\\Temp\\toram-e2e-test',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'admin12345',
      SERVE_WEB: 'true',
      PORT: '8787',
    },
    reuseExistingServer: true,
  },
};
