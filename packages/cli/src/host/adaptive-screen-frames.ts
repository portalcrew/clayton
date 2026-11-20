import type { Readable, Writable } from "node:stream";

const maxHeaderBytes = 512;

function frameSize(header: Buffer) {
    const match = /^YUV4MPEG2 W(\d+) H(\d+) .+ C420\S*\s/u.exec(header.toString("ascii"));
    const width = Number(match?.[1]);
    const height = Number(match?.[2]);
    if (
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width < 2 ||
        width > 1920 ||
        height < 2 ||
        height > 1080 ||
        width % 2 !== 0 ||
        height % 2 !== 0
    ) {
        throw new Error("Invalid screen capture header");
    }
    return (width * height * 3) / 2;
}

// Select complete raw frames before encoding so the decoder receives every H.264 reference frame.
export async function forwardAdaptiveScreenFrames(
    capture: Readable,
    encoder: Writable,
    isBoosted: (now: number) => boolean,
    signal: AbortSignal,
) {
    let line = Buffer.alloc(0);
    let bytesPerFrame = 0;
    let remaining = 0;
    let forward = false;
    let nextIdleFrame = 0;
    for await (const value of capture) {
        signal.throwIfAborted();
        const chunk: unknown = value;
        if (!Buffer.isBuffer(chunk)) {
            throw new Error("Invalid capture data");
        }
        let offset = 0;
        while (offset < chunk.length) {
            if (remaining > 0) {
                const count = Math.min(remaining, chunk.length - offset);
                if (forward) {
                    encoder.write(chunk.subarray(offset, offset + count));
                }
                offset += count;
                remaining -= count;
                continue;
            }
            const newline = chunk.indexOf(10, offset);
            const end = newline === -1 ? chunk.length : newline + 1;
            if (line.length + end - offset > maxHeaderBytes) {
                throw new Error("Screen capture header is too large");
            }
            line = Buffer.concat([line, chunk.subarray(offset, end)]);
            offset = end;
            if (newline === -1) {
                continue;
            }
            if (bytesPerFrame === 0) {
                bytesPerFrame = frameSize(line);
                encoder.write(line);
            } else {
                if (!/^FRAME(?:[ \n])/u.test(line.toString("ascii"))) {
                    throw new Error("Invalid screen frame delimiter");
                }
                const now = performance.now();
                // Drop whole frames during backpressure instead of queuing stale screen content.
                forward = !encoder.writableNeedDrain && (isBoosted(now) || now >= nextIdleFrame);
                if (forward) {
                    nextIdleFrame = now + 950;
                    encoder.write(line);
                }
                remaining = bytesPerFrame;
            }
            line = Buffer.alloc(0);
        }
    }
    encoder.end();
}
