// End-to-end smoke test against a running relay with a connected agent.
//
//   CLAYTON_TOKEN=... node scripts/smoke.mjs <relay-base-url> <host-id>
//
// Given an agent sharing <host-id>, when a viewer types a command, then the viewer
// sees its output; a second viewer that joins later sees it in the replay; and a
// wrong token is rejected.

const [base, host] = process.argv.slice(2);
const token = process.env.CLAYTON_TOKEN;
if (!base || !host || !token) {
    console.error("usage: CLAYTON_TOKEN=... node scripts/smoke.mjs <relay-base-url> <host-id>");
    process.exit(2);
}

const viewerUrl = (t) => {
    const url = new URL(`/api/hosts/${host}/viewer`, base);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("token", t);
    return url;
};

function openViewer(t) {
    const ws = new WebSocket(viewerUrl(t));
    ws.binaryType = "arraybuffer";
    const viewer = { ws, output: "", agentOnline: false, waiters: [] };
    const decoder = new TextDecoder();
    const check = () => {
        viewer.waiters = viewer.waiters.filter((w) => !w(viewer));
    };
    ws.addEventListener("message", (event) => {
        if (typeof event.data === "string") {
            const notice = JSON.parse(event.data);
            if (notice.type === "agent") viewer.agentOnline = notice.online;
        } else {
            viewer.output += decoder.decode(event.data, { stream: true });
        }
        check();
    });
    viewer.until = (predicate, label, timeoutMs = 10_000) =>
        new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}; output so far:\n${viewer.output}`)), timeoutMs);
            const waiter = (v) => {
                if (!predicate(v)) return false;
                clearTimeout(timer);
                resolve();
                return true;
            };
            if (!waiter(viewer)) viewer.waiters.push(waiter);
        });
    viewer.opened = new Promise((resolve, reject) => {
        ws.addEventListener("open", resolve, { once: true });
        ws.addEventListener("error", () => reject(new Error("viewer socket failed")), { once: true });
    });
    viewer.send = (command) => ws.send(JSON.stringify(command));
    return viewer;
}

const step = (name) => console.log(`- ${name}`);

step("a wrong token is rejected");
const denied = await fetch(new URL(`/api/hosts/${host}/viewer?token=wrong`, base));
if (denied.status !== 401) throw new Error(`expected 401 for a wrong token, got ${denied.status}`);

step("a viewer sees the agent online");
const first = openViewer(token);
await first.opened;
await first.until((v) => v.agentOnline, "agent online");

step("typed input runs in the shell and its output comes back");
first.send({ type: "resize", cols: 100, rows: 30 });
first.send({ type: "input", data: "echo clayton-$((6*7)) && tput cols\r" });
await first.until((v) => /clayton-42\r?\n100\b/.test(v.output), "command output with resized width");

step("a viewer that joins later gets the recent output replayed");
const second = openViewer(token);
await second.opened;
await second.until((v) => v.output.includes("clayton-42"), "replayed output");

first.ws.close();
second.ws.close();
console.log("smoke test passed");
