import { useStore } from "zustand";
import { ScreenPreviewSurface } from "../../components/computer/screen-preview-surface.tsx";
import { ScreenVideo } from "../../components/computer/screen-video.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Notice } from "../../components/ui/notice.tsx";
import type { ScreenPreviewStore } from "../../view-models/computer/screen-preview-store.ts";

export function ScreenPreview({
    label,
    store,
    chooseOnHost,
    supportsInteraction,
}: {
    readonly label: string;
    readonly store: ScreenPreviewStore;
    readonly chooseOnHost: boolean;
    readonly supportsInteraction: boolean;
}) {
    const { playback, attempt, play, fail, retry, interaction, actionError, submit, startInteraction, endInteraction } =
        useStore(store);
    const full = interaction.kind !== "idle";
    const snapshot = interaction.kind === "ready" ? interaction.snapshot : null;
    const status =
        interaction.kind === "loading"
            ? "Reading controls from the active window…"
            : interaction.kind === "failed"
              ? interaction.message
              : actionError;
    return (
        <section aria-label={`${label} preview`} className="relative h-full min-h-0 overflow-hidden bg-black">
            <ScreenPreviewSurface
                label={label}
                full={full}
                status={status}
                onDone={endInteraction}
                onStart={supportsInteraction && playback.kind === "playing" ? startInteraction : null}
            >
                {playback.kind === "failed" ? (
                    <Notice title={playback.message} action={<Button onClick={retry}>Try again</Button>} />
                ) : (
                    <ScreenVideo
                        key={attempt}
                        label={label}
                        play={play}
                        onFailure={fail}
                        snapshot={snapshot}
                        submit={submit}
                    />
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
            </ScreenPreviewSurface>
        </section>
    );
}
