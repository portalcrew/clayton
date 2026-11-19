import { useStore } from "zustand";
import { Button } from "../../components/ui/button.tsx";
import { DisclosureSummary } from "../../components/ui/disclosure-summary.tsx";
import { copyAnnouncement, type HomeStore } from "../../view-models/home/home-store.ts";

export function HomePage({ store }: { readonly store: HomeStore }) {
    const { prompt, instructionsUrl, returnHref, copyPhase, copy } = useStore(store);
    return (
        <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-8 px-5 py-12 text-text-2">
            <header className="flex items-center justify-between text-13">
                <span className="flex items-center gap-2 text-15 font-semibold text-foreground">
                    <img src="/favicon.svg" alt="" className="size-6 rounded-[7px]" />
                    Clayton
                </span>
                <a
                    href="https://github.com/portalcrew/clayton"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-text-3 transition-colors duration-150 hover:text-foreground"
                >
                    GitHub
                </a>
            </header>
            {returnHref === null ? null : (
                <a href={returnHref} className="text-13 font-medium text-primary hover:underline">
                    Back to your terminal
                </a>
            )}
            <section className="space-y-5">
                <h1 className="text-[32px] leading-10 font-semibold tracking-[-0.01em] text-foreground">
                    {returnHref === null ? "Step away. Keep your terminal working." : "Connect another computer"}
                </h1>
                <p className="text-16 text-text-3">
                    Check in and type from any browser. Your terminal keeps running on your computer.
                </p>
                <Button onClick={copy} disabled={copyPhase.kind === "copying"} className="min-h-11 w-full text-15">
                    {copyPhase.kind === "copying" ? "Copying…" : "Copy setup prompt"}
                </Button>
                <p role="status" aria-live="polite" className="min-h-6 text-13 text-text-2">
                    {copyAnnouncement(copyPhase)}
                </p>
                <p className="text-12 text-text-3">
                    Setup interrupts the agent's current task. It shares a new shell in the working directory; start
                    your program there afterwards. Keep that computer awake and online.
                </p>
            </section>
            <details
                open={copyPhase.kind === "failed"}
                className="rounded-md border-[1px] border-white bg-white px-5 py-4 text-13 shadow-module"
            >
                <DisclosureSummary className="text-foreground">Review what setup does</DisclosureSummary>
                <ul className="mt-3 list-disc space-y-2 pl-5 text-text-3 marker:text-text-4">
                    <li>
                        Runs <code>npx @portalcrew/clayton@latest</code> from npm without a global installation.
                    </li>
                    <li>
                        Starts a shell in a background host. Closing the window leaves it running;{" "}
                        <code>npx @portalcrew/clayton@latest attach</code> opens it again and{" "}
                        <code>npx @portalcrew/clayton@latest stop</code> ends it.
                    </li>
                    <li>Keeps this computer's identity in your user data folder.</li>
                    <li>
                        Returns a private link for one device, valid for 10 minutes. That device can type into your
                        terminal for one day. Ask the agent for 1 hour, 7 days or 30 days instead.
                    </li>
                    <li>
                        Ask the agent to revoke all Clayton access from this computer to end earlier links and device
                        access.
                    </li>
                </ul>
                <a
                    href={instructionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="my-3 inline-block font-medium text-primary hover:underline"
                >
                    Read setup.md
                </a>
                <label className="block text-12 text-text-3" htmlFor="setup-prompt">
                    Agent setup prompt
                </label>
                <textarea
                    id="setup-prompt"
                    readOnly
                    value={prompt}
                    rows={5}
                    className="mt-1 w-full resize-none rounded-sm border border-border bg-surface-subtle p-3 font-mono text-12 text-text-2"
                />
            </details>
            <footer className="space-y-3 text-12 text-text-3">
                <p>
                    Terminal contents are end-to-end encrypted between your computer and browser. Anyone with a sharing
                    link can operate the terminal as you.
                </p>
                <nav aria-label="About Clayton" className="flex flex-wrap gap-x-4 gap-y-2">
                    <a
                        href="https://github.com/portalcrew/clayton#your-data"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline decoration-text-4 underline-offset-2 hover:text-foreground"
                    >
                        Your data
                    </a>
                    <a
                        href="https://github.com/portalcrew/clayton/blob/main/SECURITY.md"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline decoration-text-4 underline-offset-2 hover:text-foreground"
                    >
                        Security
                    </a>
                    <a
                        href="https://github.com/portalcrew/clayton/issues/new"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline decoration-text-4 underline-offset-2 hover:text-foreground"
                    >
                        Report an issue
                    </a>
                    <a
                        href="/THIRD-PARTY-NOTICES.md"
                        className="underline decoration-text-4 underline-offset-2 hover:text-foreground"
                    >
                        Third-party licenses
                    </a>
                </nav>
            </footer>
        </main>
    );
}
