import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { NativeChatJumpToLatest } from "../history/orca/NativeChatJumpToLatest.tsx";
import {
    NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS,
    nativeChatTranscriptOuterClass,
} from "../history/orca/native-chat-transcript-layout.ts";

export function TranscriptScroll({
    firstEntry,
    lastEntry,
    olderEntry,
    children,
}: {
    readonly firstEntry: string | undefined;
    readonly lastEntry: string | undefined;
    readonly olderEntry: string | undefined;
    readonly children: ReactNode;
}) {
    const [showJump, setShowJump] = useState(false);
    const scroll = useRef<HTMLDivElement>(null);
    const before = useRef({ firstEntry, lastEntry, olderEntry, height: 0, atEnd: true });
    useLayoutEffect(() => {
        const node = scroll.current;
        if (node === null) {
            return;
        }
        const previous = before.current;
        if (olderEntry !== undefined && olderEntry !== previous.olderEntry) {
            const target = node.querySelector(`[data-transcript-entry="${CSS.escape(olderEntry)}"]`);
            if (target !== null) {
                node.scrollTop += target.getBoundingClientRect().top - node.getBoundingClientRect().top - 12;
            }
        } else if (previous.height === 0 || (previous.atEnd && lastEntry !== previous.lastEntry)) {
            node.scrollTop = node.scrollHeight;
        } else if (firstEntry !== previous.firstEntry && lastEntry === previous.lastEntry) {
            node.scrollTop += node.scrollHeight - previous.height;
        }
        const atEnd = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
        before.current = {
            firstEntry,
            lastEntry,
            olderEntry,
            height: node.scrollHeight,
            atEnd,
        };
        setShowJump(!atEnd);
    }, [firstEntry, lastEntry, olderEntry]);
    // Orca NativeChatMessageList's scrolling column. Clayton supplies its saved rows and history anchors.
    return (
        <div className="relative min-h-0 flex-1">
            <section
                ref={scroll}
                data-native-chat-scroll
                aria-label="Conversation history"
                className="relative h-full overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]"
                onScroll={(event) => {
                    const node = event.currentTarget;
                    const atEnd = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
                    before.current.atEnd = atEnd;
                    setShowJump(!atEnd);
                }}
            >
                <div className={nativeChatTranscriptOuterClass(false)}>
                    <div data-native-chat-transcript-column className={NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS}>
                        {children}
                    </div>
                </div>
            </section>
            <NativeChatJumpToLatest
                visible={showJump}
                onJump={() => {
                    const node = scroll.current;
                    if (node !== null) {
                        node.scrollTop = node.scrollHeight;
                    }
                }}
            />
        </div>
    );
}
