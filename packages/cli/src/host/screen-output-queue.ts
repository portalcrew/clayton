import { EventEmitter, once } from "node:events";
import { FILE_CHUNK_BYTES } from "@clayton/client";

const maxQueuedBytes = 4 * 1024 * 1024;
const maxQueueAge = 2_000;

export function createScreenOutputQueue(now: () => number, recoveryGrace = 0) {
    const events = new EventEmitter();
    const chunks: { readonly time: number; bytes: Buffer }[] = [];
    let size = 0;
    let stale = false;
    let firstOutput: number | null = null;

    const expire = (time: number) => {
        const front = chunks[0];
        const pastGrace = firstOutput !== null && time - firstOutput >= recoveryGrace;
        if (size > maxQueuedBytes || (pastGrace && front !== undefined && time - front.time >= maxQueueAge)) {
            stale = true;
            chunks.length = 0;
            size = 0;
        }
    };

    return {
        canBoost: (time: number) => {
            const front = chunks[0];
            return !stale && size < 2 * FILE_CHUNK_BYTES && (front === undefined || time - front.time < 750);
        },
        push: (bytes: Buffer) => {
            if (stale) {
                return false;
            }
            const time = now();
            firstOutput ??= time;
            chunks.push({ time, bytes });
            size += bytes.byteLength;
            expire(time);
            events.emit("available");
            return !stale;
        },
        read: async (signal: AbortSignal): Promise<Buffer | null> => {
            while (true) {
                signal.throwIfAborted();
                expire(now());
                if (stale) {
                    return null;
                }
                const front = chunks[0];
                if (front !== undefined) {
                    const bytes = front.bytes.subarray(0, FILE_CHUNK_BYTES);
                    size -= bytes.byteLength;
                    if (bytes.byteLength === front.bytes.byteLength) {
                        chunks.shift();
                    } else {
                        front.bytes = front.bytes.subarray(bytes.byteLength);
                    }
                    return bytes;
                }
                await once(events, "available", { signal });
            }
        },
    };
}
