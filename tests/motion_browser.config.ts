import { defineConfig } from '@playwright/test'
export default defineConfig({ testDir: '.', testMatch: 'motion_browser.spec.ts', workers: 1, timeout: 120000, outputDir: '../.cache/motion-browser-results', reporter: 'line' })
