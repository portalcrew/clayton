// Copies the browser terminal (xterm.js) from node_modules into public/vendor.
// Runs as the wrangler build step before `wrangler dev` and `wrangler deploy`.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "vendor");
mkdirSync(out, { recursive: true });
for (const [from, to] of [
    ["node_modules/@xterm/xterm/lib/xterm.mjs", "xterm.mjs"],
    ["node_modules/@xterm/xterm/css/xterm.css", "xterm.css"],
    ["node_modules/@xterm/addon-fit/lib/addon-fit.mjs", "addon-fit.mjs"],
]) {
    copyFileSync(join(root, from), join(out, to));
}
