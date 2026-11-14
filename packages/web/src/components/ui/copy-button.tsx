import { Check, Copy } from "lucide-react";
import { Button } from "./button.tsx";

/** Copies something to the clipboard and says so once it has. */
export function CopyButton({
    label,
    copied,
    onCopy,
}: {
    readonly label: string;
    readonly copied: boolean;
    readonly onCopy: () => void;
}) {
    return (
        <Button onClick={onCopy}>
            {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
            {copied ? "Copied" : label}
        </Button>
    );
}
