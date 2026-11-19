import { ClaytonError } from "@clayton/client";
import { useEffect, useRef } from "react";

type Append = (bytes: Uint8Array) => Promise<void>;
type Play = (append: Append, ready: Promise<void>, signal: AbortSignal) => Promise<void>;
function codecInHeader(bytes: Uint8Array): string | null {
    // FFmpeg writes avcC in the initial movie box. Its first four payload bytes are version, profile, flags, and level.
    for (let start = 4; start + 8 <= bytes.length; start++) {
        if (
            bytes[start] === 0x61 &&
            bytes[start + 1] === 0x76 &&
            bytes[start + 2] === 0x63 &&
            bytes[start + 3] === 0x43 &&
            bytes[start + 4] === 1
        ) {
            const codec = Array.from(bytes.subarray(start + 5, start + 8), (byte) =>
                byte.toString(16).padStart(2, "0"),
            ).join("");
            return `video/mp4; codecs="avc1.${codec}"`;
        }
    }
    return null;
}

function waitFor(target: EventTarget, name: string, signal: AbortSignal) {
    signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
        const listeners = new AbortController();
        const finish = (complete: () => void) => {
            listeners.abort();
            complete();
        };
        const options = { once: true, signal: listeners.signal };
        target.addEventListener(name, () => finish(resolve), options);
        target.addEventListener(
            "error",
            () =>
                finish(() =>
                    reject(new ClaytonError("screen_decode_failed", "This browser could not play the screen.")),
                ),
            options,
        );
        signal.addEventListener("abort", () => finish(() => reject(signal.reason)), options);
    });
}

export function ScreenVideo({
    label,
    play,
    onFailure,
}: {
    readonly label: string;
    readonly play: Play;
    readonly onFailure: (cause: unknown) => void;
}) {
    const element = useRef<HTMLVideoElement>(null);
    useEffect(() => {
        const video = element.current;
        if (video === null) {
            return;
        }
        if (typeof MediaSource === "undefined") {
            onFailure(new ClaytonError("screen_unsupported", "This browser cannot play the H.264 screen stream."));
            return;
        }
        const controller = new AbortController();
        const { signal } = controller;
        const source = new MediaSource();
        const url = URL.createObjectURL(source);
        const open = waitFor(source, "sourceopen", AbortSignal.any([signal, AbortSignal.timeout(8_000)]));
        video.src = url;
        const start = async () => {
            await open;
            signal.throwIfAborted();
            let buffer: SourceBuffer | null = null;
            let initial = new Uint8Array(0);
            const ready = waitFor(video, "loadeddata", signal);
            void ready.catch(() => undefined);
            await play(
                async (bytes) => {
                    signal.throwIfAborted();
                    const update = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
                    let data = new Uint8Array(bytes);
                    if (buffer === null) {
                        if (initial.length + data.length > 512 * 1024) {
                            throw new ClaytonError("screen_decode_failed", "The screen format could not be read.");
                        }
                        const prefix = new Uint8Array(initial.length + data.length);
                        prefix.set(initial);
                        prefix.set(data, initial.length);
                        const mime = codecInHeader(prefix);
                        if (mime === null) {
                            initial = prefix;
                            return;
                        }
                        if (!MediaSource.isTypeSupported(mime)) {
                            throw new ClaytonError(
                                "screen_unsupported",
                                "This browser cannot play the H.264 screen stream.",
                            );
                        }
                        buffer = source.addSourceBuffer(mime);
                        data = prefix;
                        initial = new Uint8Array(0);
                    }
                    buffer.appendBuffer(data);
                    await waitFor(buffer, "updateend", update);
                    const last = buffer.buffered.length - 1;
                    if (last < 0) {
                        return;
                    }
                    const end = buffer.buffered.end(last);
                    if (end - video.currentTime > 2) {
                        video.currentTime = Math.max(buffer.buffered.start(last), end - 1);
                    }
                    const discardBefore = video.currentTime - 4;
                    if (discardBefore > buffer.buffered.start(0)) {
                        buffer.remove(0, discardBefore);
                        await waitFor(buffer, "updateend", update);
                    }
                },
                ready,
                signal,
            );
        };
        void start().catch((cause: unknown) => {
            if (!signal.aborted) {
                onFailure(cause);
            }
        });
        return () => {
            controller.abort();
            video.removeAttribute("src");
            video.load();
            URL.revokeObjectURL(url);
        };
    }, [onFailure, play]);

    return (
        // The screen source streams the remote desktop without audio.
        <video
            ref={element}
            aria-label={label}
            className="size-full object-contain"
            autoPlay
            muted
            playsInline
            disableRemotePlayback
        />
    );
}
