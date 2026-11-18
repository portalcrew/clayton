import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
    entryPoints: {
        cli: "src/cli/entrypoint.ts",
        "sqlite-reader": "src/host/sqlite-reader.ts",
        "sqlite-history-reader": "src/host/sqlite-history-reader.ts",
    },
    plugins: [
        {
            name: "clayton-orca-sqlite",
            setup(builder) {
                builder.onResolve({ filter: /^virtual:clayton-orca-sqlite$/ }, ({ path }) => ({
                    path,
                    namespace: "orca-sqlite",
                }));
                builder.onLoad({ filter: /transcript-hermes-sqlite\.ts$/ }, ({ path }) => ({
                    contents: readFileSync(path, "utf8").concat("\nexport { hermesChatMessages };"),
                    loader: "ts",
                    resolveDir: dirname(path),
                }));
                builder.onLoad({ filter: /.*/, namespace: "orca-sqlite" }, () => ({
                    resolveDir: join(root, "vendor/orca/src"),
                    contents: [
                        'export { getHermesHome } from "./main/hermes/hermes-default-home.ts";',
                        'export { HERMES_PROFILE_NAME, hermesProfileRoot } from "./shared/agent-launch/startup/hermes-profile.ts";',
                        'export { listHermesSqliteSessions, parseHermesSqliteSession } from "./main/ai-vault/scanners/hermes/session-scanner-hermes-sqlite.ts";',
                        'export { readHermesSchema } from "./main/ai-vault/scanners/hermes/hermes-state-db-schema.ts";',
                        'export { readHermesConversation } from "./main/ai-vault/scanners/hermes/hermes-state-db-conversations.ts";',
                        'export { displayedMessages, readMessageIdentities, readMessageBodies } from "./main/ai-vault/scanners/hermes/hermes-state-db-messages.ts";',
                        'export { hermesChatMessages } from "./main/native-chat/transcript-history/hermes/transcript-hermes-sqlite.ts";',
                        'export { readOpenCodeDatabase } from "./main/ai-vault/scanners/opencode/sqlite/session-scanner-opencode-sqlite-open.ts";',
                        'export { listOpenCodeSqliteSessions } from "./main/ai-vault/scanners/opencode/sqlite/session-scanner-opencode-sqlite-list.ts";',
                        'export { readOpenCodeTranscriptPage } from "./main/native-chat/transcript-history/opencode/transcript-opencode-sqlite-query.ts";',
                        'export { splitOpenCodeSqliteCandidate } from "./shared/agent-session/lifecycle/provider-handles/opencode-sqlite-session-path.ts";',
                    ].join("\n"),
                }));
            },
        },
    ],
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
        Object.keys(result.metafile.inputs)
            .filter((input) => !input.startsWith("orca-sqlite:"))
            .map((input) => join(packageDirectory, input)),
    ),
);
copyFileSync(join(root, "LICENSE"), join(packageDirectory, "LICENSE"));
writeFileSync(
    join(packageDirectory, "NOTICE"),
    [
        readFileSync(join(root, "NOTICE"), "utf8").trim(),
        "Bundled Orca history reader (MIT)",
        readFileSync(join(root, "vendor/orca/LICENSE"), "utf8").trim(),
    ]
        .join("\n\n")
        .concat("\n"),
);
