import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { ClaytonError, encodeBase64Url, FILE_CHUNK_BYTES, type FileRequest, type FileResult } from "@clayton/client";
import { isWayland, linuxDesktopEnvironment, waylandHelper, x11DisplayInputs } from "./linux-screen.ts";
import { resolveExecutable } from "./resolve-executable.ts";

type Encoder = "amf" | "videotoolbox" | "x264";
type Capture = "dxgi" | "avfoundation" | "x11" | "wayland";
interface Display {
    readonly id: number;
    readonly encoder: Encoder;
    readonly input?: readonly string[];
}
export interface ScreenVideoSource {
    readonly executable: string;
    readonly capture: Capture;
    readonly displays: readonly Display[];
    readonly environment?: NodeJS.ProcessEnv;
    readonly portal?: { readonly python: string; readonly script: string };
}

const run = promisify(execFile);
const encoderEnv = () => ({
    SYSTEMROOT: process.env["SYSTEMROOT"],
    TEMP: process.env["TEMP"],
    TMP: process.env["TMP"],
    HOME: process.env["HOME"],
    TMPDIR: process.env["TMPDIR"],
    AV_LOG_FORCE_NOCOLOR: "1",
});
const input = (capture: "dxgi" | "avfoundation", id: number) => [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostdin",
    ...(capture === "dxgi"
        ? ["-f", "lavfi", "-i", `ddagrab=output_idx=${id}:framerate=1`]
        : ["-f", "avfoundation", "-framerate", "1", "-capture_cursor", "1", "-i", `Capture screen ${id}:none`]),
];
const encoderArguments: Readonly<Record<Encoder, readonly string[]>> = {
    amf: [
        "-c:v",
        "h264_amf",
        "-usage",
        "ultralowlatency",
        "-quality",
        "speed",
        "-rc",
        "cqp",
        "-qp_i",
        "20",
        "-qp_p",
        "20",
    ],
    videotoolbox: ["-c:v", "h264_videotoolbox", "-realtime", "1", "-allow_sw", "0", "-b:v", "1M"],
    x264: ["-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-crf", "20"],
};
const options = (capture: Capture, encoder: Encoder) => [
    "-an",
    "-vf",
    [
        ...(capture === "dxgi" ? ["hwdownload", "format=bgra"] : []),
        "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        encoder === "x264" ? "format=yuv420p" : "format=nv12",
    ].join(","),
    ...encoderArguments[encoder],
    "-profile:v",
    encoder === "amf" ? "constrained_baseline" : "baseline",
    "-level:v",
    "4.0",
    "-g",
    "4",
    "-bf",
    "0",
];

export async function macDisplayIds(executable: string, signal: AbortSignal): Promise<readonly number[]> {
    const listing = await run(
        executable,
        ["-hide_banner", "-nostdin", "-f", "avfoundation", "-list_devices", "true", "-i", ""],
        {
            env: encoderEnv(),
            encoding: "utf8",
            maxBuffer: 32_768,
            signal,
            killSignal: "SIGKILL",
        },
    ).then(
        ({ stderr }) => stderr,
        (error: unknown) => {
            signal.throwIfAborted();
            // The listing is printed to stderr and FFmpeg may exit nonzero after listing devices.
            const stderr: unknown = typeof error === "object" && error !== null ? Reflect.get(error, "stderr") : null;
            return typeof stderr === "string" ? stderr : "";
        },
    );
    const lines = listing.split(/\r?\n/u);
    const video = lines.findIndex((line) => line.endsWith("] AVFoundation video devices:"));
    const audio = lines.findIndex((line, index) => index > video && line.endsWith("] AVFoundation audio devices:"));
    if (video < 0 || audio < 0) {
        return [];
    }
    const names = lines.slice(video + 1, audio).flatMap((line) => {
        const name = /^\[[^\]]+\] \[\d+\] (.+)$/u.exec(line)?.[1];
        return name === undefined ? [] : [name];
    });
    // FFmpeg lists physical camera devices first, then the ordered screen block.
    const lastScreen = /^Capture screen (0|[1-9]\d*)$/u.exec(names.at(-1) ?? "")?.[1];
    const count = Number(lastScreen) + 1;
    if (!Number.isSafeInteger(count) || count > names.length) {
        return [];
    }
    const screens = names.slice(-count);
    if (!screens.every((name, index) => name === `Capture screen ${index}`)) {
        return [];
    }
    // The logical screen name stays independent of the number of cameras. AVFoundation tries the camera name first.
    const cameras = names.slice(0, -count);
    return screens
        .slice(0, 16)
        .flatMap((screen, id) => (cameras.some((camera) => camera.startsWith(screen)) ? [] : [id]));
}

export async function findScreenVideoSource(
    env: NodeJS.ProcessEnv,
    lifetime: AbortSignal,
): Promise<ScreenVideoSource | null> {
    const capture =
        process.platform === "win32"
            ? "dxgi"
            : process.platform === "darwin"
              ? "avfoundation"
              : process.platform === "linux"
                ? isWayland(env)
                    ? "wayland"
                    : "x11"
                : null;
    if (capture === null) {
        return null;
    }
    const executable = await resolveExecutable(
        { location: "path", relative: capture === "dxgi" ? "ffmpeg.exe" : "ffmpeg" },
        env,
        lifetime,
    );
    if (executable === null) {
        return null;
    }
    const deadline = AbortSignal.any([lifetime, AbortSignal.timeout(6_000)]);
    const probe = async (args: readonly string[]) => {
        try {
            await run(executable, [...args, "-frames:v", "1", "-f", "null", "-"], {
                env: encoderEnv(),
                windowsHide: true,
                maxBuffer: 16_384,
                signal: AbortSignal.any([deadline, AbortSignal.timeout(2_500)]),
                killSignal: "SIGKILL",
            });
            return true;
        } catch {
            lifetime.throwIfAborted();
            return false;
        }
    };
    if (capture === "x11" || capture === "wayland") {
        const sample = [
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-f",
            "lavfi",
            "-i",
            "color=size=640x480:rate=1",
        ];
        const environment = linuxDesktopEnvironment(env);
        try {
            if (capture === "wayland") {
                const portal = await waylandHelper(env, deadline);
                if (portal === null || !(await probe([...sample, ...options(capture, "x264")]))) {
                    return null;
                }
                return { executable, capture, environment, portal, displays: [{ id: 0, encoder: "x264" }] };
            }
            const inputs = await x11DisplayInputs(env, deadline);
            if (inputs.length === 0 || !(await probe([...sample, ...options(capture, "x264")]))) {
                return null;
            }
            return {
                executable,
                capture,
                environment,
                displays: inputs.map(({ id, input }) => ({ id, input, encoder: "x264" })),
            };
        } catch (cause) {
            lifetime.throwIfAborted();
            if (deadline.aborted) {
                return null;
            }
            throw cause;
        }
    }
    if (capture === "avfoundation") {
        const ids = await macDisplayIds(executable, AbortSignal.any([deadline, AbortSignal.timeout(2_500)])).catch(
            (cause: unknown) => {
                lifetime.throwIfAborted();
                if (cause instanceof DOMException && cause.name === "TimeoutError") {
                    return [];
                }
                throw cause;
            },
        );
        if (ids.length === 0) {
            return null;
        }
        // Verify the encoder with a synthetic frame so discovery does not start recording or trigger the permission prompt.
        const sample = [
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-f",
            "lavfi",
            "-i",
            "color=size=640x480:rate=1",
        ];
        const encoder = (await probe([...sample, ...options(capture, "videotoolbox")]))
            ? "videotoolbox"
            : (await probe([...sample, ...options(capture, "x264")]))
              ? "x264"
              : null;
        return encoder === null ? null : { executable, capture, displays: ids.map((id) => ({ id, encoder })) };
    }
    const displays: Display[] = [];
    for (let id = 0; id < 16 && !deadline.aborted; id++) {
        // DXGI enumerates contiguous outputs on the default adapter. Probing avoids assuming every output can capture.
        if (!(await probe([...input(capture, id), "-c:v", "wrapped_avframe"]))) {
            break;
        }
        if (await probe([...input(capture, id), ...options(capture, "amf")])) {
            displays.push({ id, encoder: "amf" });
        } else if (await probe([...input(capture, id), ...options(capture, "x264")])) {
            displays.push({ id, encoder: "x264" });
        }
    }
    return displays.length === 0 ? null : { executable, capture, displays };
}

type ScreenRequest = Extract<FileRequest, { operation: "screen-read" | "screen-close" }>;

export function createScreenVideoSession(source: ScreenVideoSource) {
    const streams = new Map<
        string,
        {
            readonly display: number;
            readonly process: ReturnType<typeof launch>;
            offset: number;
            reading: boolean;
        }
    >();
    const close = (id: string) => {
        const stream = streams.get(id);
        streams.delete(id);
        stream?.process.stop();
    };
    const launch = (display: Display) => {
        const stopped = new AbortController();
        const start = () => {
            const captureArgs =
                source.capture === "dxgi" || source.capture === "avfoundation"
                    ? input(source.capture, display.id)
                    : [
                          "-hide_banner",
                          "-loglevel",
                          "error",
                          "-nostdin",
                          ...(display.input ?? ["-f", "yuv4mpegpipe", "-i", "pipe:0"]),
                      ];
            const args = [
                ...captureArgs,
                ...options(source.capture, display.encoder),
                "-movflags",
                "+empty_moov+frag_every_frame+default_base_moof+skip_trailer",
                "-flush_packets",
                "1",
                "-f",
                "mp4",
                "pipe:1",
            ];
            const child =
                source.portal === undefined
                    ? spawn(source.executable, args, {
                          env: source.environment ?? encoderEnv(),
                          windowsHide: true,
                          stdio: ["ignore", "pipe", "ignore"],
                      })
                    : spawn(source.portal.python, ["-I", source.portal.script, source.executable, ...args], {
                          env: source.environment,
                          stdio: ["ignore", "pipe", "ignore"],
                      });
            child.once("error", () => stopped.abort());
            child.once("close", () => stopped.abort());
            return child;
        };
        let child: ReturnType<typeof start> | null = null;
        return {
            stop: () => {
                stopped.abort();
                child?.kill("SIGKILL");
                child?.stdout.destroy();
            },
            read: async (lifetime: AbortSignal): Promise<Buffer> => {
                const timeout = source.capture === "wayland" ? (child === null ? 62_000 : 25_000) : 8_000;
                const signal = AbortSignal.any([stopped.signal, lifetime, AbortSignal.timeout(timeout)]);
                if (child === null) {
                    if (source.capture === "avfoundation") {
                        // Recheck before recording because capture devices can change while sharing is active.
                        const displays = await macDisplayIds(
                            source.executable,
                            AbortSignal.any([signal, AbortSignal.timeout(2_500)]),
                        );
                        if (!displays.includes(display.id)) {
                            throw new ClaytonError("screen_unavailable", "This display is unavailable.");
                        }
                    }
                    signal.throwIfAborted();
                    child = start();
                }
                const { stdout } = child;
                while (!signal.aborted && !stdout.readableEnded) {
                    if (stdout.readableLength > 0) {
                        const data: unknown = stdout.read(Math.min(FILE_CHUNK_BYTES, stdout.readableLength));
                        if (Buffer.isBuffer(data)) {
                            return data;
                        }
                    }
                    await once(stdout, "readable", { signal });
                }
                throw new ClaytonError("screen_ended", "The screen stream ended. Try opening it again.");
            },
        };
    };
    return {
        close: () => {
            for (const id of streams.keys()) {
                close(id);
            }
        },
        request: async (request: ScreenRequest, signal: AbortSignal): Promise<FileResult> => {
            if (request.operation === "screen-close") {
                close(request.id);
                return { kind: "accepted" };
            }
            const display = source.displays.find(({ id }) => id === request.display);
            if (display === undefined) {
                throw new ClaytonError("screen_unavailable", "This screen is unavailable.");
            }
            let stream = streams.get(request.id);
            if (stream === undefined) {
                if (streams.size >= 2 || request.offset !== 0) {
                    throw new ClaytonError("screen_unavailable", "Close a screen preview and try again.");
                }
                stream = { display: display.id, process: launch(display), offset: 0, reading: false };
                streams.set(request.id, stream);
            }
            if (stream.display !== request.display || request.offset !== stream.offset || stream.reading) {
                throw new ClaytonError("screen_offset", "Open a fresh screen preview.");
            }
            stream.reading = true;
            try {
                const bytes = await stream.process.read(signal);
                signal.throwIfAborted();
                stream.offset += bytes.length;
                return { kind: "screen-data", offset: request.offset, data: encodeBase64Url(bytes) };
            } catch (cause) {
                if (streams.get(request.id) === stream) {
                    close(request.id);
                }
                signal.throwIfAborted();
                if (cause instanceof ClaytonError) {
                    throw cause;
                }
                throw new ClaytonError("screen_ended", "The screen stream ended. Try opening it again.", { cause });
            } finally {
                stream.reading = false;
            }
        },
    };
}
