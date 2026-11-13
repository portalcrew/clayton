import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: {
        alias: [{ find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) }],
    },
    test: {
        environment: "happy-dom",
        include: ["tests/**/*.integration.test.tsx"],
        // Scenarios start the real Worker and Durable Object in a local workerd.
        testTimeout: 30_000,
        hookTimeout: 60_000,
    },
});
