import {
    NativeChatJumpToLatest,
    useNativeChatReaderScrollInput,
    useNativeChatTranscriptScroll,
    useNativeChatTranscriptWindow,
} from "virtual:clayton-orca-markdown";
import { Fragment, type ReactNode, useLayoutEffect, useMemo, useRef } from "react";
import {
    NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS,
    nativeChatTranscriptOuterClass,
} from "../history/orca/native-chat-transcript-layout.ts";
import type { TranscriptTurn } from "../history/orca/transcript-turns.ts";

// Paint a bounded tail before the browser has measured the viewport.
const INITIAL_TURNS = 24;

export function TranscriptScroll({
    turns,
    olderEntry,
    renderTurn,
}: {
    readonly turns: readonly TranscriptTurn[];
    readonly olderEntry: string | undefined;
    readonly renderTurn: (turn: TranscriptTurn, scrollToTop: (row: HTMLElement) => void) => ReactNode;
}) {
    const scrollRef = useRef<HTMLElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const lastReveal = useRef<string | undefined>(undefined);
    const slots = useMemo(
        () =>
            turns.map(({ id, rows }) => ({
                kind: "message" as const,
                message: { id },
                estimatedHeight: Math.max(48, rows.length * 44),
            })),
        [turns],
    );
    const revealIndex =
        olderEntry === undefined ? -1 : turns.findIndex(({ rows }) => rows.some(({ id }) => id === olderEntry));
    const viewport = useNativeChatTranscriptWindow({ scrollRef, slots, isVisible: true, revealIndex });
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

    useLayoutEffect(() => {
        if (olderEntry === undefined) {
            lastReveal.current = undefined;
        } else if (lastReveal.current !== olderEntry) {
            const target = contentRef.current?.querySelector<HTMLElement>(
                `[data-transcript-entry="${CSS.escape(olderEntry)}"]`,
            );
            if (target !== null && target !== undefined) {
                lastReveal.current = olderEntry;
                scrollMessageToTop(target);
            }
        }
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
                <div className={nativeChatTranscriptOuterClass(false)}>
                    <div
                        ref={contentRef}
                        data-native-chat-transcript-column
                        className={NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS}
                    >
                        <div ref={viewport.sizerRef} className="relative w-full">
                            <ol aria-label="Saved conversation">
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
                            </ol>
                        </div>
                    </div>
                </div>
            </section>
            <NativeChatJumpToLatest visible={showJump} onJump={scrollToBottom} />
        </div>
    );
}
