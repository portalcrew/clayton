import { useStore } from "zustand";
import { ScreenVideo } from "../../components/computer/screen-video.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Notice } from "../../components/ui/notice.tsx";
import type { ScreenPreviewStore } from "../../view-models/computer/screen-preview-store.ts";

export function ScreenPreview({
    label,
    store,
    chooseOnHost,
}: {
    readonly label: string;
    readonly store: ScreenPreviewStore;
    readonly chooseOnHost: boolean;
}) {
    const { playback, attempt, play, fail, retry } = useStore(store);
    return (
        <section
            aria-label={`${label} preview`}
            className="relative flex h-full min-h-0 items-center justify-center overflow-hidden bg-black"
        >
            {playback.kind === "failed" ? (
                <Notice title={playback.message} action={<Button onClick={retry}>Try again</Button>} />
            ) : (
                <ScreenVideo key={attempt} label={label} play={play} onFailure={fail} />
            )}
            {playback.kind === "loading" ? (
                <div className="absolute inset-0">
                    <Notice
                        title={chooseOnHost ? "Choose a screen on the host computer…" : "Opening screen preview…"}
                        pending
                    />
                </div>
            ) : null}
            {playback.kind === "playing" ? (
                <span className="sr-only" role="status" aria-label="Screen is playing">
                    Screen is playing
                </span>
            ) : null}
        </section>
    );
}
