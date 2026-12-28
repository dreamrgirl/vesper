import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests',
  testMatch: /.*\.spec\.mjs$/,
  timeout: 35000,
  expect: { timeout: 7500 },
  workers: 1,
  reporter: 'line',
  use: {
    browserName: 'chromium',
    channel: process.env.BROWSER || 'chrome',
    offline: false,
    viewport: {width:1280,height:800},
    screenshot: 'only-on-failure',
    reducedMotion: 'reduce',
    headless: true,
  },
})
