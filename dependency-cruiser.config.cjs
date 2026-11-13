module.exports = {
    forbidden: [
        {
            name: "storage-does-not-depend-on-upper-layers",
            severity: "error",
            comment: "Server behavior flows inward: http -> service -> storage -> schema.",
            from: { path: "^packages/worker/src/terminal-relay/(schema|storage|infra)/" },
            to: { path: "^packages/worker/src/terminal-relay/(service|http)/" },
        },
        {
            name: "http-uses-services-not-storage",
            severity: "error",
            comment: "Routes translate requests and call services; persistence belongs to storage behind a service.",
            from: { path: ["^packages/worker/src/terminal-relay/http/", "^packages/worker/src/worker/"] },
            to: { path: "^packages/worker/src/terminal-relay/(storage|schema)/", dependencyTypesNot: ["type-only"] },
        },
        {
            name: "worker-tier-does-not-import-relay-implementation",
            severity: "error",
            comment: "The stateless Worker reaches the Durable Object only through its binding.",
            from: { path: "^packages/worker/src/worker/" },
            to: { path: "^packages/worker/src/terminal-relay/", dependencyTypesNot: ["type-only"] },
        },
        {
            name: "client-is-runtime-neutral",
            severity: "error",
            comment: "The client package runs in browsers, Node and Workers; it may not import any application.",
            from: { path: "^packages/client/src/" },
            to: { path: "^packages/(worker|web|cli)/" },
        },
        {
            name: "browser-does-not-import-server-or-cli",
            severity: "error",
            from: { path: "^packages/web/src/" },
            to: { path: "^packages/(worker|cli)/" },
        },
        {
            name: "web-components-do-not-import-business-layers",
            severity: "error",
            comment:
                "Components may use React hooks but stay business-decoupled; they may only receive view-model types.",
            from: { path: "^packages/web/src/components/" },
            to: {
                path: ["^packages/web/src/views/", "^packages/web/src/view-models/", "^packages/web/src/services/"],
                dependencyTypesNot: ["type-only"],
            },
        },
        {
            name: "web-stores-live-in-view-models",
            severity: "error",
            comment: "Zustand stores belong to the view-model layer (packages/web/AGENTS.md).",
            from: { path: "^packages/web/src/", pathNot: "^packages/web/src/view-models/" },
            to: { path: "/node_modules/zustand/esm/vanilla", dependencyTypesNot: ["type-only"] },
        },
    ],
    options: {
        doNotFollow: { path: "node_modules" },
        tsPreCompilationDeps: true,
        tsConfig: { fileName: "tsconfig.json" },
        enhancedResolveOptions: { exportsFields: ["exports"], conditionNames: ["import", "types", "default"] },
    },
};
