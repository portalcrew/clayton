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
