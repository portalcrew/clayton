import { spawn } from "node:child_process";
import { once } from "node:events";
import { ClaytonError, encodeBase64Url, FILE_CHUNK_BYTES, type FileRequest, type FileResult } from "@clayton/client";
import { macDisplayIds, type ScreenDisplay, type ScreenVideoSource, screenVideoArguments } from "./screen-capture.ts";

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
    const launch = (display: ScreenDisplay) => {
        const stopped = new AbortController();
        const start = () => {
            const args = screenVideoArguments(source, display);
            const [executable, argv] =
                source.capture === "wayland"
                    ? ([source.portal.gjs, ["-m", source.portal.script, source.executable, ...args]] as const)
                    : ([source.executable, args] as const);
            const child = spawn(executable, argv, {
                env: source.environment,
                windowsHide: true,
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
                if (child !== null && child.exitCode === null && child.signalCode === null) {
                    if (source.capture === "wayland") {
                        const timeout = setTimeout(() => child?.kill("SIGKILL"), 2_000);
                        timeout.unref();
                        child.once("exit", () => clearTimeout(timeout));
                        child.kill("SIGTERM");
                    } else {
                        child.kill("SIGKILL");
                    }
                }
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
