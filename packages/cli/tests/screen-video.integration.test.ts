import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { temporaryStateDirectory } from "@clayton/test-support";
import { expect, test } from "vitest";
import { macDisplayIds } from "../src/host/screen-capture.ts";
import { createScreenVideoSession } from "../src/host/screen-video.ts";

test.skipIf(process.platform === "win32")(
    "Given an AVFoundation listing with cameras and audio, When Clayton discovers Mac displays, Then only unambiguous screen ordinals are returned",
    async () => {
        await using directory = await temporaryStateDirectory();
        const ffmpeg = join(directory.path, "ffmpeg");
        await writeFile(
            ffmpeg,
            [
                "#!/bin/sh",
                "if [ \"$*\" != '-hide_banner -nostdin -f avfoundation -list_devices true -i ' ]; then exit 2; fi",
                "cat >&2 <<'DEVICES'",
                "[AVFoundation indev @ 0x1] AVFoundation video devices:",
                "[AVFoundation indev @ 0x1] [0] Built-in camera",
                "[AVFoundation indev @ 0x1] [1] Capture screen 1 Webcam",
                "[AVFoundation indev @ 0x1] [2] Capture screen 2",
                "[AVFoundation indev @ 0x1] [3] Capture screen 0",
                "[AVFoundation indev @ 0x1] [4] Capture screen 1",
                "[AVFoundation indev @ 0x1] [5] Capture screen 2",
                "[AVFoundation indev @ 0x1] [6] Capture screen 3",
                "[AVFoundation indev @ 0x1] AVFoundation audio devices:",
                "[AVFoundation indev @ 0x1] [0] Capture screen 4",
                "DEVICES",
                "exit 1",
                "",
            ].join("\n"),
            { mode: 0o700 },
        );
        await expect(macDisplayIds(ffmpeg, AbortSignal.timeout(5_000))).resolves.toEqual([0, 3]);
        const session = createScreenVideoSession({
            executable: ffmpeg,
            capture: "avfoundation",
            environment: {},
            displays: [{ id: 1, encoder: "videotoolbox", ffmpegInput: [] }],
        });
        try {
            await expect(
                session.request(
                    { operation: "screen-read", id: "previously-discovered-screen", display: 1, offset: 0 },
                    AbortSignal.timeout(5_000),
                ),
            ).rejects.toMatchObject({ code: "screen_unavailable" });
        } finally {
            session.close();
        }
    },
);

test.skipIf(process.platform !== "linux")(
    "Given buffered screen data from a live encoder, When the viewer falls behind, Then the next response starts a fresh H.264 stream",
    async ({ skip }) => {
        const ffmpeg = "/usr/bin/ffmpeg";
        if (!existsSync(ffmpeg)) {
            skip();
            return;
        }
        let now = 0;
        let onProduced: (() => void) | undefined;
        const session = createScreenVideoSession(
            {
                executable: ffmpeg,
                capture: "x11",
                environment: process.env,
                displays: [
                    {
                        id: 0,
                        encoder: "x264",
                        ffmpegInput: [
                            "-hide_banner",
                            "-loglevel",
                            "error",
                            "-re",
                            "-f",
                            "lavfi",
                            "-i",
                            "testsrc2=s=320x180:r=5",
                        ],
                    },
                ],
            },
            () => {
                onProduced?.();
                return now;
            },
        );
        try {
            const signal = AbortSignal.timeout(7_000);
            const id = "live-screen";
            const first = await session.request(
                { operation: "screen-read", id, display: 0, offset: 0, recoverable: true },
                signal,
            );
            if (first.kind !== "screen-data") {
                throw new Error("Missing initial stream data");
            }
            expect(first.restart).toBeUndefined();
            const pending = Promise.withResolvers<void>();
            onProduced = () => pending.resolve();
            await pending.promise;
            onProduced = undefined;
            now = 2_500;
            const offset = Buffer.from(first.data, "base64url").length;
            const restarted = await session.request({ operation: "screen-read", id, display: 0, offset }, signal);
            expect(restarted).toMatchObject({ kind: "screen-data", offset, restart: true });
            if (restarted.kind !== "screen-data") {
                throw new Error("Missing restarted stream data");
            }
            const initialMovie = Buffer.from(restarted.data, "base64url");
            expect(initialMovie.toString("ascii", 4, 8)).toBe("ftyp");

            const requested = await session.request(
                { operation: "screen-read", id, display: 0, offset: offset + initialMovie.length, recover: true },
                signal,
            );
            expect(requested).toMatchObject({
                kind: "screen-data",
                offset: offset + initialMovie.length,
                restart: true,
            });
        } finally {
            session.close();
        }
    },
);
