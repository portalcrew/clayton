import {
    NativeChatJumpToLatest,
    NativeChatOlderHistoryRow,
    type NativeChatOlderPageResult,
    useNativeChatOlderHistoryAutoload,
    useNativeChatReaderScrollInput,
    useNativeChatTranscriptScroll,
    useNativeChatTranscriptWindow,
} from "virtual:clayton-orca-markdown";
import { Fragment, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
    NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS,
    nativeChatTranscriptOuterClass,
} from "../history/orca/native-chat-transcript-layout.ts";
import type { TranscriptTurn } from "../history/orca/transcript-turns.ts";
import { TranscriptPrependAnchor } from "./transcript-prepend-anchor.tsx";

// Paint a bounded tail before the browser has measured the viewport.
const INITIAL_TURNS = 24;

export function TranscriptScroll({
    turns,
    hasOlder,
    loadingOlder,
    loadOlder,
    renderTurn,
}: {
    readonly turns: readonly TranscriptTurn[];
    readonly hasOlder: boolean;
    readonly loadingOlder: boolean;
    readonly loadOlder: () => Promise<NativeChatOlderPageResult>;
    readonly renderTurn: (turn: TranscriptTurn, scrollToTop: (row: HTMLElement) => void) => ReactNode;
}) {
    const scrollRef = useRef<HTMLElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const slots = useMemo(
        () =>
            turns.map(({ id, rows }) => ({
                kind: "message" as const,
                message: { id },
                estimatedHeight: Math.max(48, rows.length * 44),
            })),
        [turns],
    );
    const viewport = useNativeChatTranscriptWindow({ scrollRef, slots, isVisible: true, revealIndex: -1 });
    const {
        showJump,
        onScroll,
        scrollToBottom,
        recordReaderScroll,
        scrollMessageToTop,
        readerLeavesEnd,
        forwardedGesture,
    } = useNativeChatTranscriptScroll({
        ...viewport,
        scrollRef,
        contentRef,
        itemCount: turns.length,
        isWorking: false,
        showsTailRow: false,
        isVisible: true,
    });
    const { scrollerProps } = useNativeChatReaderScrollInput(scrollRef, {
        onReaderScroll: recordReaderScroll,
        onTakeScroll: viewport.cancelAlign,
        onReaderAct: viewport.releaseEndPin,
        onLeaveEnd: readerLeavesEnd,
        onScrollGesture: forwardedGesture,
    });

    const [hasViewport, setHasViewport] = useState(false);
    useLayoutEffect(() => {
        const scroller = scrollRef.current;
        if (scroller === null) {
            return;
        }
        const measure = () => setHasViewport(scroller.clientHeight > 0);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(scroller);
        return () => observer.disconnect();
    }, []);

    const olderHistory = useNativeChatOlderHistoryAutoload({
        scrollRef,
        // The panel remounts this scroller when the saved file is replaced or a different session opens.
        historyKey: "saved-transcript",
        autoLoad: hasViewport,
        isVisible: true,
        hasMore: hasOlder,
        loadingEarlier: loadingOlder,
        loadEarlier: loadOlder,
        onManualLoad: readerLeavesEnd,
    });

    return (
        <div className="relative min-h-0 flex-1">
            <section
                {...scrollerProps}
                ref={scrollRef}
                data-native-chat-scroll
                aria-label="Conversation history"
                className="relative h-full overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable_both-edges] focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-ring"
                onScroll={onScroll}
                onKeyDown={(event) => {
                    scrollerProps.onKeyDown?.(event);
                    if (
                        event.target === event.currentTarget &&
                        event.key === "Home" &&
                        !event.defaultPrevented &&
                        !event.nativeEvent.isComposing &&
                        !event.altKey &&
                        !event.ctrlKey &&
                        !event.metaKey &&
                        !event.shiftKey
                    ) {
                        // Keep the jump with the virtualizer while newly mounted rows are measured.
                        event.preventDefault();
                        viewport.restoreScrollOffset(0);
                    }
                }}
            >
                {hasOlder && <NativeChatOlderHistoryRow olderHistory={olderHistory} loadingEarlier={loadingOlder} />}
                {turns.length === 0 && !hasOlder && (
                    <p className="px-4 py-2 text-sm text-zinc-400">No messages saved in this session yet.</p>
                )}
                <div className={nativeChatTranscriptOuterClass(false)}>
                    <div
                        ref={contentRef}
                        data-native-chat-transcript-column
                        className={NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS}
                    >
                        <div ref={viewport.sizerRef} className="relative w-full">
                            <TranscriptPrependAnchor
                                firstEntry={turns[0]?.rows[0]?.id}
                                scroller={scrollRef}
                                restoreOffset={viewport.restoreScrollOffset}
                            >
                                {viewport.virtualItems.length === 0
                                    ? turns
                                          .slice(-INITIAL_TURNS)
                                          .map((turn) => <li key={turn.id}>{renderTurn(turn, scrollMessageToTop)}</li>)
                                    : viewport.virtualItems.map((item, position) => {
                                          const turn = turns[item.index];
                                          if (turn === undefined) {
                                              return null;
                                          }
                                          const previousEnd =
                                              viewport.virtualItems[position - 1]?.end ?? viewport.scrollMargin;
                                          return (
                                              <Fragment key={item.key}>
                                                  <li
                                                      aria-hidden
                                                      style={{ height: Math.max(0, item.start - previousEnd) }}
                                                  />
                                                  <li
                                                      data-index={item.index}
                                                      aria-posinset={item.index + 1}
                                                      aria-setsize={turns.length}
                                                      ref={viewport.measureRow}
                                                      className="flow-root"
                                                  >
                                                      {renderTurn(turn, scrollMessageToTop)}
                                                  </li>
                                              </Fragment>
                                          );
                                      })}
                                <li
                                    aria-hidden
                                    style={{
                                        height: Math.max(
                                            0,
                                            viewport.totalSize -
                                                ((viewport.virtualItems.at(-1)?.end ?? viewport.scrollMargin) -
                                                    viewport.scrollMargin),
                                        ),
                                    }}
                                />
                            </TranscriptPrependAnchor>
                        </div>
                    </div>
                </div>
            </section>
            <NativeChatJumpToLatest visible={showJump} onJump={scrollToBottom} />
        </div>
    );
}
