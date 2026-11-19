import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { orcaHistory } from "../../scripts/orca-history-plugin.ts";
import { orcaMarkdown } from "../../scripts/orca-markdown-plugin.ts";
import { orcaTerminal } from "../../scripts/orca-terminal-plugin.ts";
import { orcaVaultBrowser } from "../../scripts/orca-vault-browser-plugin.ts";

export default defineConfig({
    plugins: [orcaHistory(), orcaMarkdown(), orcaVaultBrowser(), orcaTerminal()],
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
