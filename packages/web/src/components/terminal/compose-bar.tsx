import { ArrowUp, TextCursorInput } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { cn } from "../utils/class-names.ts";
import { usePress } from "../utils/use-press.ts";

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
    const field = useRef<HTMLTextAreaElement>(null);

    // The box opens when the person asks to write, so it takes the focus that brings up their keyboard.
    useEffect(() => {
        field.current?.focus();
    }, []);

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

    const sendWithoutEnter = usePress(() => send(false));
    const sendWithEnter = usePress(() => send(true));

    return (
        <div className={cn("px-2 pt-1.5 max-sm:px-1 max-sm:pt-1", className)}>
            <div className="flex items-end gap-1 rounded-[24px] border-[1px] border-white bg-white p-1.5 shadow-module max-sm:p-1 transition-shadow duration-150 has-[textarea:focus-visible]:shadow-[var(--focus-ring-shadow),0_6px_56px_rgba(0,0,0,0.06)]">
                <textarea
                    ref={field}
                    aria-label="Message to the terminal"
                    placeholder="Type a message…"
                    rows={Math.min(Math.max(text.split("\n").length, 1), 6)}
                    value={text}
                    onChange={(event) => {
                        recalled.current = null;
                        setText(event.target.value);
                    }}
                    onKeyDown={onKeyDown}
                    data-focus-surface=""
                    className="min-h-9 min-w-0 flex-1 resize-none bg-transparent px-3 py-[7px] text-base text-foreground outline-none sm:text-14"
                />
                <button
                    type="button"
                    aria-label="Send without Enter"
                    title="Send without Enter"
                    {...sendWithoutEnter}
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-text-2 transition-colors duration-150 hover:bg-accent hover:text-foreground active:bg-fill-4 pointer-coarse:size-11"
                >
                    <TextCursorInput aria-hidden="true" className="size-4" />
                </button>
                <button
                    type="button"
                    aria-label="Send"
                    title="Send and press Enter"
                    {...sendWithEnter}
                    disabled={text.length === 0}
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-colors duration-150 hover:bg-foreground/85 active:bg-foreground/75 disabled:bg-fill-3 disabled:text-text-4 pointer-coarse:size-11"
                >
                    <ArrowUp aria-hidden="true" className="size-[18px]" />
                </button>
            </div>
        </div>
    );
}
