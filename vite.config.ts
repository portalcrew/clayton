import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// A deployment supplies its own Wrangler configuration; the repository's wrangler.jsonc serves local development.
const workerConfig = process.env["CLAYTON_WORKER_CONFIG"];

export default defineConfig({
    plugins: [react(), tailwindcss(), cloudflare(workerConfig === undefined ? {} : { configPath: workerConfig })],
    build: {
        sourcemap: "hidden",
    },
    resolve: {
        alias: [{ find: "@", replacement: fileURLToPath(new URL("./packages/web/src", import.meta.url)) }],
    },
    server: {
        host: "localhost",
        port: 5173,
        strictPort: true,
    },
});
