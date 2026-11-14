import type { AccessTerm } from "@clayton/client";
import { Check, Copy, TriangleAlert } from "lucide-react";
import { useStore } from "zustand";
import { QrCode } from "../../components/sharing/qr-code.tsx";
import { Button } from "../../components/ui/button.tsx";
import { ChoiceGroup } from "../../components/ui/choice-group.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { formatMoment } from "../../components/utils/time.ts";
import type { SharingLink, SharingRecipient, SharingStore } from "../../view-models/terminal/sharing-store.ts";

const TERMS: readonly { readonly value: AccessTerm; readonly label: string }[] = [
    { value: "1h", label: "1 hour" },
    { value: "1d", label: "1 day" },
    { value: "7d", label: "7 days" },
    { value: "30d", label: "30 days" },
];

const RECIPIENTS: readonly { readonly value: SharingRecipient; readonly label: string }[] = [
    { value: "person", label: "A person" },
    { value: "agent", label: "An AI agent" },
];

export function SharingDialog({ store, onClose }: { readonly store: SharingStore; readonly onClose: () => void }) {
    const recipient = useStore(store, (state) => state.recipient);
    const term = useStore(store, (state) => state.term);
    const link = useStore(store, (state) => state.link);
    const copy = useStore(store, (state) => state.copy);
    const { chooseRecipient, chooseTerm, retry, copyLink } = store.getState();
    return (
        <Dialog
            title="Share this terminal"
            description="Give a person on another device, or an AI agent, access to this terminal."
            onClose={onClose}
        >
            <div className="space-y-5">
                <p role="alert" className="flex gap-2 rounded-lg bg-amber-400/10 p-3 text-sm text-amber-200">
                    <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    Anyone who opens this link can see this terminal and type into it, as you.
                </p>
                <ChoiceGroup
                    legend="Share with"
                    name="sharing-recipient"
                    options={RECIPIENTS}
                    value={recipient}
                    onChange={chooseRecipient}
                />
                <ChoiceGroup
                    legend="Access lasts"
                    name="access-term"
                    options={TERMS}
                    value={term}
                    onChange={chooseTerm}
                />
                <LinkContent
                    recipient={recipient}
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
    recipient,
    link,
    copied,
    copyFailed,
    onCopy,
    onRetry,
}: {
    readonly recipient: SharingRecipient;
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
            if (recipient === "agent") {
                return (
                    <div className="space-y-3">
                        <label className="block space-y-1.5">
                            <span className="text-sm font-medium text-zinc-100">Instructions for the agent</span>
                            <span className="block text-sm text-zinc-400">
                                Paste these into your AI agent's chat. They tell it how to join and use this terminal.
                            </span>
                            <textarea
                                readOnly
                                rows={6}
                                value={link.agentInstructions}
                                onFocus={(event) => event.currentTarget.select()}
                                className="w-full resize-none rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-zinc-300"
                            />
                        </label>
                        <div className="flex justify-end">
                            <Button onClick={onCopy}>
                                {copied ? (
                                    <Check aria-hidden="true" className="size-4" />
                                ) : (
                                    <Copy aria-hidden="true" className="size-4" />
                                )}
                                {copied ? "Copied" : "Copy instructions"}
                            </Button>
                        </div>
                        {copyFailed ? (
                            <p className="text-sm text-red-300">
                                Could not copy the instructions. Copy them from the field above.
                            </p>
                        ) : null}
                        <p className="text-sm leading-6 text-zinc-400">{describeTiming(link)}</p>
                    </div>
                );
            }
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
