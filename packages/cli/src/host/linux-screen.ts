import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { resolveExecutable } from "./resolve-executable.ts";

const run = promisify(execFile);

export function linuxDesktopEnvironment(env: NodeJS.ProcessEnv) {
    return {
        HOME: env["HOME"],
        DISPLAY: env["DISPLAY"],
        XAUTHORITY: env["XAUTHORITY"],
        WAYLAND_DISPLAY: env["WAYLAND_DISPLAY"],
        XDG_RUNTIME_DIR: env["XDG_RUNTIME_DIR"],
        DBUS_SESSION_BUS_ADDRESS: env["DBUS_SESSION_BUS_ADDRESS"],
        XDG_CURRENT_DESKTOP: env["XDG_CURRENT_DESKTOP"],
        LC_ALL: "C",
    };
}

export function isWayland(env: NodeJS.ProcessEnv) {
    return (
        env["XDG_SESSION_TYPE"] === "wayland" ||
        (env["XDG_SESSION_TYPE"] !== "x11" && Boolean(env["WAYLAND_DISPLAY"] || env["WAYLAND_SOCKET"]))
    );
}

export async function x11DisplayInputs(env: NodeJS.ProcessEnv, signal: AbortSignal) {
    const display = env["DISPLAY"];
    if (display === undefined || !/^(?:unix)?:\d+(?:\.\d+)?$/u.test(display)) {
        return [];
    }
    const xrandr = await resolveExecutable({ location: "path", relative: "xrandr" }, env, signal);
    if (xrandr === null) {
        return [];
    }
    try {
        const { stdout } = await run(xrandr, ["--listactivemonitors"], {
            env: linuxDesktopEnvironment(env),
            signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
            maxBuffer: 32_768,
        });
        return stdout.split("\n").flatMap((line) => {
            const geometry = /^\s*(\d+):\s+\S+\s+(\d+)\/\d+x(\d+)\/\d+([+-]\d+)([+-]\d+)(?:\s|$)/u.exec(line);
            if (geometry === null) {
                return [];
            }
            const [, index, columns, rows, left, top] = geometry;
            const id = Number(index);
            const width = Number(columns);
            const height = Number(rows);
            const x = Number(left);
            const y = Number(top);
            if (
                id > 15 ||
                width < 2 ||
                height < 2 ||
                width > 16_384 ||
                height > 16_384 ||
                x < 0 ||
                y < 0 ||
                x > 65_535 ||
                y > 65_535
            ) {
                return [];
            }
            return [
                {
                    id,
                    input: [
                        "-f",
                        "x11grab",
                        "-framerate",
                        "1",
                        "-video_size",
                        `${width}x${height}`,
                        "-grab_x",
                        String(x),
                        "-grab_y",
                        String(y),
                        "-i",
                        display,
                    ],
                },
            ];
        });
    } catch {
        signal.throwIfAborted();
        return [];
    }
}

export async function waylandHelper(env: NodeJS.ProcessEnv, signal: AbortSignal) {
    if (!env["XDG_RUNTIME_DIR"] || !env["DBUS_SESSION_BUS_ADDRESS"]) {
        return null;
    }
    const python = await resolveExecutable({ location: "unix", relative: "python3" }, env, signal);
    if (python === null) {
        return null;
    }
    const script = fileURLToPath(new URL("./wayland-screen.py", import.meta.url));
    try {
        await run(python, ["-I", script, "--check"], {
            env: linuxDesktopEnvironment(env),
            signal: AbortSignal.any([signal, AbortSignal.timeout(3_000)]),
            maxBuffer: 16_384,
        });
        return { python, script };
    } catch {
        signal.throwIfAborted();
        return null;
    }
}
