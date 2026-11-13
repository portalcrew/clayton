import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
    testMatch: ["*.e2e.test.ts"],
    globalSetup: "./global-setup.ts",
    workers: 1,
    retries: 0,
    timeout: 120_000,
    expect: { timeout: 30_000 },
    use: { actionTimeout: 30_000, trace: "retain-on-failure" },
    projects: [
        { name: "desktop", use: { ...devices["Desktop Chrome"] } },
        { name: "phone", use: { ...devices["Pixel 7"] } },
    ],
});
