import { useNativeChatDisclosure } from "virtual:clayton-orca-markdown";
import type { ReactNode } from "react";

export function TranscriptDisclosure({
    disclosureKey,
    className,
    children,
    expandedContent,
}: {
    readonly disclosureKey: string;
    readonly className: string;
    readonly children: ReactNode;
    readonly expandedContent?: ReactNode;
}) {
    const { open, setOpen } = useNativeChatDisclosure(disclosureKey, false);
    return (
        <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className={className}>
            {children}
            {open ? expandedContent : null}
        </details>
    );
}
