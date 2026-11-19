import type { AccessTerm } from "@clayton/client";
import { useStore } from "zustand";
import { QrCode } from "../../components/sharing/qr-code.tsx";
import { Alert } from "../../components/ui/alert.tsx";
import { Button } from "../../components/ui/button.tsx";
import { ChoiceGroup } from "../../components/ui/choice-group.tsx";
import { CopyButton } from "../../components/ui/copy-button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { formatMoment } from "../../components/utils/time.ts";
import type { SharingLink, SharingRecipient, SharingStore } from "../../view-models/computer/sharing-store.ts";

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

export function SharingDialog({
    store,
    onClose,
    sharesHistory,
}: {
    readonly store: SharingStore;
    readonly onClose: () => void;
    readonly sharesHistory: boolean;
}) {
    const recipient = useStore(store, (state) => state.recipient);
    const term = useStore(store, (state) => state.term);
    const link = useStore(store, (state) => state.link);
    const copy = useStore(store, (state) => state.copy);
    const { chooseRecipient, chooseTerm, retry, copyLink } = store.getState();
    return (
        <Dialog
            title="Share computer"
            description="Let a person or AI agent use the terminals on this computer."
            onClose={onClose}
        >
            <div className="space-y-5">
                <Alert tone="warning" role="alert">
                    Anyone who opens this link can open, create, and close terminals and run commands as you.
                    {sharesHistory && " They can also browse files and saved agent history on this computer."}
                </Alert>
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
            return <p className="text-13 text-text-3 motion-safe:animate-delayed-reveal">Creating a link…</p>;
        case "failed":
            return (
                <div className="space-y-3 text-13">
                    <p className="text-destructive">{link.message}</p>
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
                            <span className="text-13 font-medium text-foreground">Instructions for the agent</span>
                            <span className="block text-13 text-text-3">
                                Paste these into your AI agent's chat. They tell it how to join your computer and use
                                its terminals.
                            </span>
                            <textarea
                                readOnly
                                rows={6}
                                value={link.agentInstructions}
                                onFocus={(event) => event.currentTarget.select()}
                                className="w-full resize-none rounded-sm border border-border bg-surface-subtle px-3 py-2 font-mono text-12 text-text-2"
                            />
                        </label>
                        <div className="flex justify-end">
                            <CopyButton label="Copy instructions" copied={copied} onCopy={onCopy} />
                        </div>
                        {copyFailed ? (
                            <p className="text-13 text-destructive">
                                Could not copy the instructions. Copy them from the field above.
                            </p>
                        ) : null}
                        <p className="text-12 text-text-3">{describeTiming(link)}</p>
                    </div>
                );
            }
            return (
                <div className="space-y-4">
                    <div className="flex justify-center rounded-md bg-white py-4 shadow-module">
                        <QrCode value={link.url} label="QR code for the sharing link" />
                    </div>
                    <div className="flex gap-2">
                        <input
                            readOnly
                            aria-label="Sharing link"
                            value={link.url}
                            onFocus={(event) => event.currentTarget.select()}
                            className="min-h-9 min-w-0 flex-1 rounded-full border border-border bg-surface-subtle px-4 font-mono text-12 text-text-2 pointer-coarse:min-h-11"
                        />
                        <CopyButton label="Copy link" copied={copied} onCopy={onCopy} />
                    </div>
                    {copyFailed ? (
                        <p className="text-13 text-destructive">
                            Could not copy the link. Copy it from the field above.
                        </p>
                    ) : null}
                    <p className="text-12 text-text-3">{describeTiming(link)}</p>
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
