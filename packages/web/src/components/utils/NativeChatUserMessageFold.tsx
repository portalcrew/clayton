// From stablyai/orca at 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
// NativeChatUserMessageFold with session-local disclosure state for read-only history.
import { type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { NATIVE_CHAT_UNKERNED_CSS, nativeChatTextHasUnkernedRun } from "../history/orca/native-chat-unkerned-runs.ts";
import { nativeChatUserMessageFolds } from "../history/orca/native-chat-user-message-fold.ts";

export function NativeChatUserMessageFold({
    markdown,
    children,
}: {
    readonly markdown: string;
    readonly children: ReactNode;
}) {
    const [expanded, setExpanded] = useState(false);
    const longText = useMemo(() => nativeChatUserMessageFolds(markdown), [markdown]);
    // A fold clips but still lays out the whole text, so it needs the composer's long-run rule.
    const unkerned = useMemo(() => nativeChatTextHasUnkernedRun(markdown), [markdown]);
    // Measure each text revision; long-text heuristics can select a prompt that already fits the clip.
    const [measured, setMeasured] = useState({ markdown, fits: false });
    const fits = measured.markdown === markdown && measured.fits;
    const folds = longText && !fits;
    const folded = folds && !expanded;
    const clipRef = useRef<HTMLDivElement | null>(null);
    const clipId = useId();
    useLayoutEffect(() => {
        const clip = clipRef.current;
        if (folded && clip) {
            const fitsNow = clip.scrollHeight <= clip.clientHeight;
            setMeasured((current) =>
                current.markdown === markdown && current.fits === fitsNow ? current : { markdown, fits: fitsNow },
            );
        }
    }, [folded, markdown]);

    return (
        <>
            <div
                ref={clipRef}
                id={clipId}
                data-native-chat-user-message-folded={folded ? "" : undefined}
                className={
                    folded
                        ? "max-h-44 overflow-hidden mask-b-from-[calc(100%-1.75rem)] has-[:focus-visible]:max-h-none"
                        : undefined
                }
                style={unkerned ? NATIVE_CHAT_UNKERNED_CSS : undefined}
            >
                {children}
            </div>
            {folds ? (
                <div className="-mr-1.5 -mb-1 mt-1 flex select-none justify-end">
                    <button
                        type="button"
                        className="rounded-md px-2 py-1 text-xs text-zinc-300 hover:bg-white/10 focus-visible:outline-emerald-400"
                        aria-expanded={expanded}
                        aria-controls={clipId}
                        onClick={() => setExpanded(!expanded)}
                    >
                        {expanded ? "Show less" : "Show full message"}
                    </button>
                </div>
            ) : null}
        </>
    );
}
