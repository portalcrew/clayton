// A program that reports its status with OSC 7501, the way Claude Code does: it asks whether the terminal understands
// the reports, and sends them only after the terminal answers. Press "g" to start a task that needs permission, "y" to
// grant it, and "q" to quit with code 0.
const ST = "\u001b\\";
const report = (pairs) => process.stdout.write(`\u001b]7501;${pairs}${ST}`);
const message = (text) => Buffer.from(text, "utf8").toString("base64");

if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
}
let supported = false;
let state = "starting";
let received = "";

const timer = setTimeout(() => {
    process.stdout.write("Program status: unsupported\r\n");
    ready();
}, 3000);
process.stdout.write(`\u001b]7501;?${ST}`);

function ready() {
    state = "idle";
    if (supported) {
        report("state=idle:app=status-tui");
    }
    process.stdout.write("Ready. Press g to start a task.\r\n");
}

process.stdin.on("data", (data) => {
    const text = data.toString("utf8");
    if (state === "starting") {
        received += text;
        if (received.includes("\u001b]7501;?")) {
            supported = true;
            clearTimeout(timer);
            process.stdout.write("Program status: supported\r\n");
            ready();
        }
        return;
    }
    if (text === "q") {
        process.exit(0);
    }
    if (text === "g" && state === "idle") {
        state = "working";
        report("state=working:app=status-tui");
        process.stdout.write("Working...\r\n");
        setTimeout(() => {
            state = "blocked";
            report(`state=blocked:kind=permission:app=status-tui:msg=${message("Allow writing notes.txt?")}`);
            process.stdout.write("Allow writing notes.txt? (y/n)\r\n");
        }, 300);
    }
    if (text === "y" && state === "blocked") {
        state = "idle";
        report("state=done:app=status-tui");
        process.stdout.write("Task done.\r\n");
        setTimeout(ready, 100);
    }
});
