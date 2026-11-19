import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { thirdPartyNotices } from "../../../scripts/third-party-notices.ts";

const packageDirectory = join(import.meta.dirname, "..");
const root = join(packageDirectory, "..", "..");
const manifest: unknown = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8"));

/**
 * The published package installs only its declared runtime dependencies, so each must be exact. The native PTY is the
 * one package that brings its own: prebuilt binaries for each platform, as optional dependencies, with no install
 * script.
 */
const NATIVE_RUNTIME_DEPENDENCIES = new Set(["@lydell/node-pty"]);
const dependencies =
    typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, "dependencies") : undefined;
for (const [name, version] of Object.entries(
    typeof dependencies === "object" && dependencies !== null ? dependencies : {},
)) {
    if (typeof version !== "string" || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/u.test(version)) {
        throw new Error(`Runtime dependency ${name} must be pinned to an exact version, not ${String(version)}`);
    }
    if (!NATIVE_RUNTIME_DEPENDENCIES.has(name)) {
        throw new Error(`Runtime dependency ${name} is not allowed; bundle it instead`);
    }
}

/** Bundles the CLI and its SQLite reader as ESM entry points. The PTY stays external because it ships native binaries. */
const result = await build({
    entryPoints: { cli: "src/cli/entrypoint.ts", "sqlite-reader": "src/host/sqlite-reader.ts" },
    outdir: "dist",
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    sourcemap: true,
    metafile: true,
    external: [...NATIVE_RUNTIME_DEPENDENCIES],
    banner: {
        js: "#!/usr/bin/env node\n// Third-party licenses: THIRD-PARTY-NOTICES.txt in this package.\nimport { createRequire as __claytonRequire } from 'node:module';\nconst require = __claytonRequire(import.meta.url);",
    },
});

writeFileSync(
    join(packageDirectory, "THIRD-PARTY-NOTICES.txt"),
    thirdPartyNotices(
        "The Clayton CLI",
        Object.keys(result.metafile.inputs).map((input) => join(packageDirectory, input)),
    ),
);
copyFileSync(join(root, "LICENSE"), join(packageDirectory, "LICENSE"));
copyFileSync(join(root, "NOTICE"), join(packageDirectory, "NOTICE"));

copyFileSync(
    join(packageDirectory, "src", "host", "wayland-screen.mjs"),
    join(packageDirectory, "dist", "wayland-screen.mjs"),
);
