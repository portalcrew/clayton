import { build } from "esbuild";

/** Bundles the CLI into one ESM file. node-pty stays external because it ships a native addon. */
await build({
    entryPoints: { cli: "src/cli/entrypoint.ts" },
    outdir: "dist",
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    sourcemap: true,
    external: ["node-pty"],
    conditions: ["clayton-source"],
    banner: {
        js: "#!/usr/bin/env node\nimport { createRequire as __claytonRequire } from 'node:module';\nconst require = __claytonRequire(import.meta.url);",
    },
});
