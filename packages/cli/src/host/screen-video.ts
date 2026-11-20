import { type SpawnOptionsWithStdioTuple, spawn } from "node:child_process";
import { once } from "node:events";
import { ClaytonError, encodeBase64Url, FILE_CHUNK_BYTES, type FileResult, type ScreenRequest } from "@clayton/client";
import {
    macDisplayIds,
    type ScreenDisplay,
    type ScreenVideoSource,
    screenCapabilities,
    screenVideoArguments,
} from "./screen-capture.ts";
import { createScreenOutputQueue } from "./screen-output-queue.ts";

export function createScreenVideoSession(source: ScreenVideoSource, now: () => number = () => performance.now()) {
    const canRecover = screenCapabilities(source).screenRecovery === true;
    const streams = new Map<
        string,
        {
            readonly display: number;
            readonly recoverable: boolean;
            process: ReturnType<typeof launch>;
            offset: number;
            reading: boolean;
        }
    >();
    const close = (id: string) => {
        const stream = streams.get(id);
        streams.delete(id);
        stream?.process.stop();
    };
    const launch = (display: ScreenDisplay, recoverable: boolean, restarting = false) => {
        const stopped = new AbortController();
        // Give a fresh keyframe time to arrive on a slow link after a reset.
        const output = recoverable ? createScreenOutputQueue(now, restarting ? 5_000 : 0) : null;
        const start = () => {
            const captureOptions: SpawnOptionsWithStdioTuple<"ignore", "pipe", "ignore"> = {
                env: source.environment,
                windowsHide: true,
                stdio: ["ignore", "pipe", "ignore"],
            };
            const capture =
                source.capture === "wayland"
                    ? spawn(source.portal.gjs, ["-m", source.portal.script], captureOptions)
                    : null;
            const args = screenVideoArguments(source, display);
            const encoder = spawn(source.executable, args, {
                env: source.environment,
                windowsHide: true,
                stdio: ["pipe", "pipe", "ignore"],
            });
            encoder.stdout.once("error", () => stopped.abort());
            if (output !== null) {
                encoder.stdout.on("data", (bytes: Buffer) => {
                    if (!output.push(bytes)) {
                        encoder.stdout.pause();
                    }
                });
            }
            encoder.stdin.once("error", () => stopped.abort());
            if (capture === null) {
                encoder.stdin.end();
            } else {
                capture.stdout.once("error", () => stopped.abort());
                capture.stdout.pipe(encoder.stdin);
            }
            for (const child of capture === null ? [encoder] : [capture, encoder]) {
                child.once("error", () => stopped.abort());
                child.once("exit", () => stopped.abort());
            }
            return { encoder, capture };
        };
        let running: ReturnType<typeof start> | null = null;
        return {
            stop: () => {
                stopped.abort();
                if (running === null) {
                    return;
                }
                const { capture, encoder } = running;
                encoder.kill("SIGKILL");
                encoder.stdin.destroy();
                encoder.stdout.destroy();
                if (capture !== null) {
                    if (capture.exitCode === null && capture.signalCode === null) {
                        const timeout = setTimeout(() => capture.kill("SIGKILL"), 2_000);
                        timeout.unref();
                        capture.once("exit", () => clearTimeout(timeout));
                        capture.kill("SIGTERM");
                    }
                    capture.stdout.destroy();
                }
            },
            read: async (lifetime: AbortSignal): Promise<Buffer | null> => {
                const timeout = source.capture === "wayland" ? (running === null ? 62_000 : 25_000) : 8_000;
                const signal = AbortSignal.any([stopped.signal, lifetime, AbortSignal.timeout(timeout)]);
                if (running === null) {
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
                    running = start();
                }
                if (output !== null) {
                    return await output.read(signal);
                }
                const { stdout } = running.encoder;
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
                const recoverable = request.recoverable === true && canRecover;
                stream = {
                    display: display.id,
                    recoverable,
                    process: launch(display, recoverable),
                    offset: 0,
                    reading: false,
                };
                streams.set(request.id, stream);
            }
            if (stream.display !== request.display || request.offset !== stream.offset || stream.reading) {
                throw new ClaytonError("screen_offset", "Open a fresh screen preview.");
            }
            if (request.recover === true && (!stream.recoverable || request.offset === 0)) {
                throw new ClaytonError("screen_offset", "Open a fresh screen preview.");
            }
            stream.reading = true;
            try {
                let bytes = request.recover === true ? null : await stream.process.read(signal);
                const restart = bytes === null;
                if (restart) {
                    stream.process.stop();
                    stream.process = launch(display, stream.recoverable, true);
                    bytes = await stream.process.read(signal);
                }
                signal.throwIfAborted();
                if (bytes === null) {
                    throw new ClaytonError("screen_ended", "The screen stream could not be refreshed.");
                }
                stream.offset += bytes.length;
                return {
                    kind: "screen-data",
                    offset: request.offset,
                    data: encodeBase64Url(bytes),
                    ...(restart ? { restart: true } : {}),
                };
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
