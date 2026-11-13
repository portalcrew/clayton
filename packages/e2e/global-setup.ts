import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Browser journeys run against the exact production build of Clayton Web and the Worker. */
export default function globalSetup(): void {
    execFileSync("pnpm", ["build"], {
        cwd: fileURLToPath(new URL("../..", import.meta.url)),
        env: { ...process.env, NODE_ENV: "production" },
        stdio: "inherit",
    });
}
