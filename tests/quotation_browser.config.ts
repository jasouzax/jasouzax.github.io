import { defineConfig } from "@playwright/test"
import { fileURLToPath } from "node:url"
export default defineConfig({
    testDir: ".", testMatch: "quotation_print.spec.ts", workers: 1, timeout: 45000,
    use: { baseURL: "http://127.0.0.1:8129", viewport: { width: 1100, height: 1100 }, serviceWorkers: "block" },
    webServer: { command: "node --import tsx tests/quotation_site.ts", cwd: fileURLToPath(new URL("../", import.meta.url)), url: "http://127.0.0.1:8129/", timeout: 120000 },
    outputDir: "../.cache/quotation-browser-results", reporter: "line",
})
