import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/browser',
  timeout: 45_000,
  use: {
    baseURL: process.env.PLYFINITY_TEST_URL || 'http://127.0.0.1:5173',
    browserName: 'chromium',
    launchOptions: { executablePath: process.env.PLYFINITY_CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'] },
    trace: 'retain-on-failure',
  },
})
