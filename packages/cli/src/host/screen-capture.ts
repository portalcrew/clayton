import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isWayland, linuxDesktopEnvironment, waylandHelper, x11DisplayInputs } from "./linux-screen.ts";
import { resolveExecutable } from "./resolve-executable.ts";

type Encoder = "amf" | "videotoolbox" | "x264";
type Capture = "dxgi" | "avfoundation" | "x11" | "wayland";
export interface ScreenDisplay {
    readonly id: number;
    readonly encoder: Encoder;
    readonly ffmpegInput: readonly string[];
}
export type ScreenVideoSource = {
    readonly executable: string;
    readonly displays: readonly ScreenDisplay[];
    readonly environment: NodeJS.ProcessEnv;
} & (
    | { readonly capture: "dxgi" | "avfoundation" | "x11" }
    | { readonly capture: "wayland"; readonly portal: { readonly gjs: string; readonly script: string } }
);

const run = promisify(execFile);
const encoderEnv = () => ({
    SYSTEMROOT: process.env["SYSTEMROOT"],
    TEMP: process.env["TEMP"],
    TMP: process.env["TMP"],
    HOME: process.env["HOME"],
    TMPDIR: process.env["TMPDIR"],
    AV_LOG_FORCE_NOCOLOR: "1",
});
const nativeInput = (capture: "dxgi" | "avfoundation", id: number, frameRate = 1) => [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostdin",
    ...(capture === "dxgi"
        ? ["-f", "lavfi", "-i", `ddagrab=output_idx=${id}:framerate=${frameRate}`]
        : ["-f", "avfoundation", "-framerate", "1", "-capture_cursor", "1", "-i", `Capture screen ${id}:none`]),
];
const screenTargetRate = "180k";
const screenMaxRate = "260k";
const screenRateBuffer = "320k";
const encoderArguments: Readonly<Record<Encoder, readonly string[]>> = {
    amf: [
        "-c:v",
        "h264_amf",
        "-usage",
        "ultralowlatency",
        "-quality",
        "balanced",
        "-rc",
        "vbr_latency",
        "-b:v",
        screenTargetRate,
        "-maxrate",
        screenMaxRate,
        "-bufsize",
        screenRateBuffer,
        "-enforce_hrd",
        "1",
        "-qmin",
        "34",
        "-qmax",
        "51",
        "-filler_data",
        "0",
    ],
    videotoolbox: [
        "-c:v",
        "h264_videotoolbox",
        "-realtime",
        "1",
        "-allow_sw",
        "0",
        "-b:v",
        screenTargetRate,
        "-maxrate",
        screenMaxRate,
    ],
    x264: [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-tune",
        "zerolatency",
        "-crf",
        "32",
        "-maxrate",
        screenMaxRate,
        "-bufsize",
        screenRateBuffer,
    ],
};
const screenScale = "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
const h264Options = (encoder: Encoder, maxKeyframeInterval = 8) => [
    ...encoderArguments[encoder],
    "-profile:v",
    encoder === "amf" ? "constrained_baseline" : "baseline",
    "-level:v",
    "4.0",
    "-g",
    String(maxKeyframeInterval),
    "-bf",
    "0",
];
const encodingOptions = (capture: Capture, encoder: Encoder) => [
    "-an",
    "-vf",
    [
        ...(capture === "dxgi" ? ["hwdownload", "format=bgra"] : []),
        screenScale,
        encoder === "x264" ? "format=yuv420p" : "format=nv12",
    ].join(","),
    ...h264Options(encoder),
];

const ffmpegFlags = ["-hide_banner", "-loglevel", "error", "-nostdin"];
const testPattern = [...ffmpegFlags, "-f", "lavfi", "-i", "color=size=640x480:rate=1"];
const fragmentedVideo = [
    "-movflags",
    "+empty_moov+frag_every_frame+default_base_moof+skip_trailer",
    "-flush_packets",
    "1",
    "-f",
    "mp4",
    "pipe:1",
];

export function screenVideoArguments(source: ScreenVideoSource, display: ScreenDisplay) {
    return [...display.ffmpegInput, ...encodingOptions(source.capture, display.encoder), ...fragmentedVideo];
}

export function adaptiveCaptureArguments(display: ScreenDisplay) {
    return [
        ...nativeInput("dxgi", display.id, 6),
        "-vf",
        ["hwdownload", "format=bgra", screenScale, "format=yuv420p"].join(","),
        "-f",
        "yuv4mpegpipe",
        "pipe:1",
    ];
}

export function adaptiveVideoArguments(display: ScreenDisplay) {
    return [
        ...ffmpegFlags,
        "-f",
        "yuv4mpegpipe",
        "-use_wallclock_as_timestamps",
        "1",
        "-probesize",
        "32",
        "-analyzeduration",
        "0",
        "-i",
        "pipe:0",
        "-vf",
        display.encoder === "amf" ? "format=nv12" : "format=yuv420p",
        ...h264Options(display.encoder, 120),
        "-fps_mode",
        "vfr",
        "-force_key_frames",
        "expr:gte(t,n_forced*8)",
        ...(display.encoder === "amf" ? ["-forced_idr", "1"] : []),
        ...fragmentedVideo,
    ];
}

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
        const environment = linuxDesktopEnvironment(env);
        try {
            if (capture === "wayland") {
                const portal = await waylandHelper(env, deadline);
                if (portal === null || !(await probe([...testPattern, ...encodingOptions(capture, "x264")]))) {
                    return null;
                }
                return {
                    executable,
                    capture,
                    environment,
                    portal,
                    displays: [
                        {
                            id: 0,
                            encoder: "x264",
                            ffmpegInput: [
                                ...ffmpegFlags,
                                "-probesize",
                                "32",
                                "-analyzeduration",
                                "1",
                                "-f",
                                "yuv4mpegpipe",
                                "-i",
                                "pipe:0",
                            ],
                        },
                    ],
                };
            }
            const inputs = await x11DisplayInputs(env, deadline);
            if (inputs.length === 0 || !(await probe([...testPattern, ...encodingOptions(capture, "x264")]))) {
                return null;
            }
            return {
                executable,
                capture,
                environment,
                displays: inputs.map(({ id, input }) => ({
                    id,
                    ffmpegInput: [...ffmpegFlags, ...input],
                    encoder: "x264",
                })),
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
        const encoder = (await probe([...testPattern, ...encodingOptions(capture, "videotoolbox")]))
            ? "videotoolbox"
            : (await probe([...testPattern, ...encodingOptions(capture, "x264")]))
              ? "x264"
              : null;
        return encoder === null
            ? null
            : {
                  executable,
                  capture,
                  environment: encoderEnv(),
                  displays: ids.map((id) => ({ id, encoder, ffmpegInput: nativeInput(capture, id) })),
              };
    }
    const displays: ScreenDisplay[] = [];
    for (let id = 0; id < 16 && !deadline.aborted; id++) {
        // DXGI enumerates contiguous outputs on the default adapter. Probing avoids assuming every output can capture.
        const ffmpegInput = nativeInput(capture, id);
        if (!(await probe([...ffmpegInput, "-c:v", "wrapped_avframe"]))) {
            break;
        }
        if (await probe([...ffmpegInput, ...encodingOptions(capture, "amf")])) {
            displays.push({ id, encoder: "amf", ffmpegInput });
        } else if (await probe([...ffmpegInput, ...encodingOptions(capture, "x264")])) {
            displays.push({ id, encoder: "x264", ffmpegInput });
        }
    }
    return displays.length === 0 ? null : { executable, capture, environment: encoderEnv(), displays };
}
