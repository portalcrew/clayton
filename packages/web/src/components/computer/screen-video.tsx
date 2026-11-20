import { ClaytonError } from "@clayton/client";
import { useEffect, useRef, useState } from "react";
import type { WindowsUiaAction, WindowsUiaSnapshot } from "../../services/windows-uia.ts";
import { WindowsScreenControls } from "./windows-screen-controls.tsx";

declare global {
    interface Window {
        readonly ManagedMediaSource?: typeof MediaSource;
    }
}

type Append = (bytes: Uint8Array, restart: boolean) => Promise<void>;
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

function createAppender(
    source: MediaSource,
    video: HTMLVideoElement,
    isTypeSupported: (mime: string) => boolean,
    signal: AbortSignal,
): (bytes: Uint8Array) => Promise<void> {
    let buffer: SourceBuffer | null = null;
    let initial = new Uint8Array(0);
    return async (bytes) => {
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
            if (!isTypeSupported(mime)) {
                throw new ClaytonError("screen_unsupported", "This browser cannot play the H.264 screen stream.");
            }
            buffer = source.addSourceBuffer(mime);
            data = prefix;
            initial = new Uint8Array(0);
        }
        // Let MSE evict old data when needed. Explicit time-based removal can also discard dependent live frames.
        try {
            buffer.appendBuffer(data);
            await waitFor(buffer, "updateend", update);
        } catch (cause) {
            signal.throwIfAborted();
            throw new ClaytonError("screen_decode_failed", "Could not decode the live screen.", { cause });
        }
        const last = buffer.buffered.length - 1;
        if (last < 0) {
            return;
        }
        const end = buffer.buffered.end(last);
        if (end - video.currentTime > 2) {
            video.currentTime = Math.max(buffer.buffered.start(last), end - 1);
        }
    };
}

export function ScreenVideo({
    label,
    play,
    onFailure,
    snapshot,
    submit,
}: {
    readonly label: string;
    readonly play: Play;
    readonly onFailure: (cause: unknown) => void;
    readonly snapshot: WindowsUiaSnapshot | null;
    readonly submit: (action: WindowsUiaAction) => Promise<boolean>;
}) {
    const element = useRef<HTMLVideoElement>(null);
    const [videoRatio, setVideoRatio] = useState(0);
    useEffect(() => {
        const video = element.current;
        if (video === null) {
            return;
        }
        const Source = window.MediaSource ?? window.ManagedMediaSource;
        if (Source === undefined) {
            onFailure(new ClaytonError("screen_unsupported", "This browser cannot play the H.264 screen stream."));
            return;
        }
        const controller = new AbortController();
        const { signal } = controller;
        const resume = () => {
            if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
                void video.play().catch(() => undefined);
            }
        };
        document.addEventListener("fullscreenchange", resume, { signal });
        window.addEventListener("resize", resume, { signal });
        video.disableRemotePlayback = true;
        let url: string | null = null;
        const attach = () => {
            if (url !== null) {
                URL.revokeObjectURL(url);
            }
            const source = new Source();
            url = URL.createObjectURL(source);
            const open = waitFor(source, "sourceopen", AbortSignal.any([signal, AbortSignal.timeout(8_000)]));
            video.src = url;
            return {
                open,
                append: createAppender(source, video, (mime) => Source.isTypeSupported(mime), signal),
            };
        };
        const start = async () => {
            let media = attach();
            await media.open;
            signal.throwIfAborted();
            const ready = waitFor(video, "loadeddata", signal);
            void ready.catch(() => undefined);
            await play(
                async (bytes, restart) => {
                    if (restart) {
                        media = attach();
                        await media.open;
                    }
                    await media.append(bytes);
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
            if (url !== null) {
                URL.revokeObjectURL(url);
            }
        };
    }, [onFailure, play]);

    const resize = (video: HTMLVideoElement) => {
        setVideoRatio(video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 0);
    };
    return (
        <>
            {/* The screen source streams the remote desktop without audio. */}
            <video
                ref={element}
                aria-label={label}
                className="size-full object-contain"
                autoPlay
                muted
                playsInline
                disableRemotePlayback
                onLoadedMetadata={(event) => resize(event.currentTarget)}
                onResize={(event) => resize(event.currentTarget)}
            />
            {snapshot !== null && videoRatio > 0 && (
                <WindowsScreenControls snapshot={snapshot} videoRatio={videoRatio} submit={submit} />
            )}
        </>
    );
}
