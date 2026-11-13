import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: { conditions: ["clayton-source"] },
    test: {
        include: ["tests/**/*.integration.test.ts"],
        // Scenarios start the real Worker and Durable Object in a local workerd.
        testTimeout: 30_000,
        hookTimeout: 60_000,
    },
});
