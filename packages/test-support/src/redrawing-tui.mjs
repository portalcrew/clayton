// A full-screen program that never stops redrawing, like top, a progress spinner or an agent's "thinking" line.
// It shows the last key pressed and exits with code 0 on "q".
const spinner = ["|", "/", "-", "\\"];
let frame = 0;
let lastKey = "none";

process.stdout.write("\u001b[?1049h\u001b[?25l");
if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
}
const draw = () => {
    frame += 1;
    process.stdout.write(
        `\u001b[H\u001b[2JRedrawing TUI ${spinner[frame % spinner.length]} frame ${frame}\r\nLast key: ${lastKey}\r\nPress q to quit.`,
    );
};
const timer = setInterval(draw, 50);
draw();
process.stdin.on("data", (data) => {
    const key = data.toString("utf8");
    if (key === "q") {
        clearInterval(timer);
        process.stdout.write("\u001b[?25h\u001b[?1049l");
        process.exit(0);
    }
    lastKey = JSON.stringify(key).slice(1, -1);
    draw();
});
