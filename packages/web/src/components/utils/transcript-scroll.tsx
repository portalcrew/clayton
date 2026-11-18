import { type ReactNode, useLayoutEffect, useRef } from "react";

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
        before.current = {
            firstEntry,
            lastEntry,
            olderEntry,
            height: node.scrollHeight,
            atEnd: node.scrollHeight - node.scrollTop - node.clientHeight < 48,
        };
    }, [firstEntry, lastEntry, olderEntry]);
    return (
        <div
            ref={scroll}
            className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
            onScroll={(event) => {
                const node = event.currentTarget;
                before.current.atEnd = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
            }}
        >
            {children}
        </div>
    );
}
