import { Component, type ReactNode, type RefObject } from "react";

const entrySelector = "[data-transcript-entry]";

interface Props {
    readonly children: ReactNode;
    readonly scroller: RefObject<HTMLElement | null>;
    readonly firstEntry: string | undefined;
    readonly restoreOffset: (offset: number) => void;
}

interface Anchor {
    readonly id: string;
    readonly inset: number;
}

// Orca anchors virtual rows. Clayton puts a full turn in each row, so a prepend can
// change its height or turn key. Keep the visible message's position across that commit.
export class TranscriptPrependAnchor extends Component<Props> {
    private frame: number | undefined;

    override getSnapshotBeforeUpdate(previous: Readonly<Props>): Anchor | null {
        const scroller = this.props.scroller.current;
        if (previous.firstEntry === undefined || previous.firstEntry === this.props.firstEntry || scroller === null) {
            return null;
        }
        const { top, bottom } = scroller.getBoundingClientRect();
        for (const entry of scroller.querySelectorAll<HTMLElement>(entrySelector)) {
            const rect = entry.getBoundingClientRect();
            const id = entry.dataset["transcriptEntry"];
            if (id !== undefined && rect.bottom > top && rect.top < bottom) {
                return { id, inset: rect.top - top };
            }
        }
        return null;
    }

    override componentDidUpdate(_previous: Readonly<Props>, _state: unknown, anchor: Anchor | null) {
        const scroller = this.props.scroller.current;
        if (anchor === null || scroller === null) {
            return;
        }
        this.cancelCorrection();
        // The virtualizer commits its own estimated offset in a parent layout effect.
        this.frame = requestAnimationFrame(() => {
            this.frame = undefined;
            const entry = scroller.querySelector<HTMLElement>(`[data-transcript-entry="${CSS.escape(anchor.id)}"]`);
            if (entry !== null) {
                const inset = entry.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
                if (Math.abs(inset - anchor.inset) >= 1) {
                    this.props.restoreOffset(scroller.scrollTop + inset - anchor.inset);
                }
            }
        });
    }

    override componentWillUnmount() {
        this.cancelCorrection();
    }

    private cancelCorrection() {
        if (this.frame !== undefined) {
            cancelAnimationFrame(this.frame);
            this.frame = undefined;
        }
    }

    override render() {
        return <ol aria-label="Saved conversation">{this.props.children}</ol>;
    }
}
