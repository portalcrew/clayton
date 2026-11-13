import { defineConfig } from "drizzle-kit";

export default defineConfig({
    dialect: "sqlite",
    out: "packages/worker/migrations/terminal-relay-do",
    schema: "packages/worker/src/terminal-relay/schema/terminal-relay-do/*.ts",
});
