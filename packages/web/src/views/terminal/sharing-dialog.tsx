import type { AccessTerm } from "@clayton/client";
import { Check, Copy, TriangleAlert } from "lucide-react";
import { useStore } from "zustand";
import { QrCode } from "../../components/sharing/qr-code.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { cn } from "../../components/utils/class-names.ts";
import { formatMoment } from "../../components/utils/time.ts";
import type { SharingLink, SharingStore } from "../../view-models/terminal/sharing-store.ts";

const TERMS: readonly { readonly term: AccessTerm; readonly label: string }[] = [
    { term: "1h", label: "1 hour" },
    { term: "1d", label: "1 day" },
    { term: "7d", label: "7 days" },
    { term: "30d", label: "30 days" },
];

export function SharingDialog({ store, onClose }: { readonly store: SharingStore; readonly onClose: () => void }) {
    const term = useStore(store, (state) => state.term);
    const link = useStore(store, (state) => state.link);
    const copy = useStore(store, (state) => state.copy);
    const { chooseTerm, retry, copyLink } = store.getState();
    return (
        <Dialog
            title="Share this terminal"
            description="Give another person access to this terminal on their own device."
            onClose={onClose}
        >
            <div className="space-y-5">
                <p role="alert" className="flex gap-2 rounded-lg bg-amber-400/10 p-3 text-sm text-amber-200">
                    <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    Anyone who opens this link can see this terminal and type into it, as you.
                </p>
                <fieldset>
                    <legend className="mb-2 text-sm font-medium text-zinc-100">Access lasts</legend>
                    <div className="grid grid-cols-4 gap-1.5">
                        {TERMS.map((option) => (
                            <label
                                key={option.term}
                                className={cn(
                                    "cursor-pointer rounded-lg border px-2 py-1.5 text-center text-sm has-focus-visible:ring-2 has-focus-visible:ring-emerald-400",
                                    option.term === term
                                        ? "border-emerald-400 bg-emerald-400/10 text-emerald-200"
                                        : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10",
                                )}
                            >
                                <input
                                    type="radio"
                                    name="access-term"
                                    value={option.term}
                                    checked={option.term === term}
                                    onChange={() => chooseTerm(option.term)}
                                    className="sr-only"
                                />
                                {option.label}
                            </label>
                        ))}
                    </div>
                </fieldset>
                <LinkContent
                    link={link}
                    copied={copy.kind === "copied"}
                    copyFailed={copy.kind === "failed"}
                    onCopy={copyLink}
                    onRetry={retry}
                />
            </div>
        </Dialog>
    );
}

function LinkContent({
    link,
    copied,
    copyFailed,
    onCopy,
    onRetry,
}: {
    readonly link: SharingLink;
    readonly copied: boolean;
    readonly copyFailed: boolean;
    readonly onCopy: () => void;
    readonly onRetry: () => void;
}) {
    switch (link.kind) {
        case "creating":
            return <p className="text-sm text-zinc-400">Creating a link…</p>;
        case "failed":
            return (
                <div className="space-y-3 text-sm">
                    <p className="text-red-300">{link.message}</p>
                    <Button variant="secondary" onClick={onRetry}>
                        Try again
                    </Button>
                </div>
            );
        case "ready":
            return (
                <div className="space-y-4">
                    <div className="flex justify-center">
                        <QrCode value={link.url} label="QR code for the sharing link" />
                    </div>
                    <div className="flex gap-2">
                        <input
                            readOnly
                            aria-label="Sharing link"
                            value={link.url}
                            onFocus={(event) => event.currentTarget.select()}
                            className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-zinc-300"
                        />
                        <Button onClick={onCopy}>
                            {copied ? (
                                <Check aria-hidden="true" className="size-4" />
                            ) : (
                                <Copy aria-hidden="true" className="size-4" />
                            )}
                            {copied ? "Copied" : "Copy link"}
                        </Button>
                    </div>
                    {copyFailed ? (
                        <p className="text-sm text-red-300">Could not copy the link. Copy it from the field above.</p>
                    ) : null}
                    <p className="text-sm leading-6 text-zinc-400">{describeTiming(link)}</p>
                </div>
            );
        default:
            return link satisfies never;
    }
}

function describeTiming(link: Extract<SharingLink, { readonly kind: "ready" }>): string {
    const parts = [`Works for one device until ${formatMoment(link.expiresAt)}.`];
    if (link.accessExpiresAt !== null) {
        parts.push(`That device keeps access until ${formatMoment(link.accessExpiresAt)}.`);
    }
    if (link.limitedBySharer) {
        parts.push("Your own access ends then, so it cannot last longer.");
    }
    if (link.replacedPrevious) {
        parts.push("The previous link no longer works.");
    }
    return parts.join(" ");
}
