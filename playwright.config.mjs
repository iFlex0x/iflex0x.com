import { defineConfig } from "@playwright/test";

const baseURL = "http://localhost:4328";
export default defineConfig({
    testDir: "tests",
    testMatch: "**/*.spec.mjs",
    workers: 2,
    webServer: {
        command:
            "wrangler pages functions build --outdir .wrangler/demo-test && node scripts/demo.mjs",
        env: { DEMO_PORT: "4328", DEMO_WORKER: ".wrangler/demo-test/index.js" },
        url: baseURL,
    },
    use: {
        baseURL,
        launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    },
    projects: [
        { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
        {
            name: "phone",
            use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
        },
    ],
});
