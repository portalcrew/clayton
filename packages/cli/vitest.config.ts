import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: { conditions: ["clayton-source"] },
    test: {
        include: ["tests/**/*.integration.test.ts"],
        // Scenarios start a real local relay and a real pseudo-terminal.
        testTimeout: 30_000,
        hookTimeout: 60_000,
    },
});
