import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
    testMatch: ["*.e2e.test.ts"],
    // CLAYTON_E2E_SKIP_BUILD=1 reuses the last build, for repeated runs while developing.
    ...(process.env["CLAYTON_E2E_SKIP_BUILD"] === "1" ? {} : { globalSetup: "./global-setup.ts" }),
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
