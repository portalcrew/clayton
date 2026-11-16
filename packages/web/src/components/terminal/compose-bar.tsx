import { CornerDownLeft, TextCursorInput } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { cn } from "../utils/class-names.ts";

const MAX_HISTORY = 50;

/**
 * A native text box for writing what goes into the terminal. Typing, input methods, autocorrect and voice work as in
 * any text field, with no round trip per keystroke. Enter sends the text and presses Enter; Shift+Enter adds a line;
 * the other button sends without Enter. Up in an empty box recalls what was sent before.
 */
export function ComposeBar({
    onSend,
    className,
}: {
    /** Returns whether the text was sent; the box clears only then. */
    readonly onSend: (text: string, submit: boolean) => boolean;
    readonly className?: string;
}) {
    const [text, setText] = useState("");
    const history = useRef<string[]>([]);
    const recalled = useRef<number | null>(null);

    const send = (submit: boolean) => {
        if (text.length === 0 || !onSend(text, submit)) {
            return;
        }
        history.current = [...history.current.filter((entry) => entry !== text), text].slice(-MAX_HISTORY);
        recalled.current = null;
        setText("");
    };

    const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        // An input method's Enter confirms its candidate; it is not ours to act on.
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
            return;
        }
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            send(true);
            return;
        }
        if (event.key === "ArrowUp" && (text.length === 0 || recalled.current !== null)) {
            const previous = (recalled.current ?? history.current.length) - 1;
            const entry = history.current[previous];
            if (entry !== undefined) {
                event.preventDefault();
                recalled.current = previous;
                setText(entry);
            }
        }
    };

    return (
        <div className={cn("flex items-end gap-2 px-2 py-2", className)}>
            <textarea
                aria-label="Message to the terminal"
                placeholder="Type a message…"
                rows={Math.min(Math.max(text.split("\n").length, 1), 6)}
                value={text}
                onChange={(event) => {
                    recalled.current = null;
                    setText(event.target.value);
                }}
                onKeyDown={onKeyDown}
                className="min-h-11 min-w-0 flex-1 resize-none rounded-lg border border-white/15 bg-black/40 px-3 py-2 font-mono text-base text-zinc-100 sm:text-sm placeholder:text-zinc-500 focus:border-emerald-400/70 focus:outline-none"
            />
            <button
                type="button"
                aria-label="Send without Enter"
                title="Send without Enter"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => send(false)}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-white/15 bg-white/5 p-2.5 text-zinc-300 hover:bg-white/10"
            >
                <TextCursorInput aria-hidden="true" className="size-4" />
            </button>
            <button
                type="button"
                aria-label="Send"
                title="Send and press Enter"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => send(true)}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg bg-emerald-400/90 p-2.5 text-zinc-950 hover:bg-emerald-300"
            >
                <CornerDownLeft aria-hidden="true" className="size-4" />
            </button>
        </div>
    );
}
