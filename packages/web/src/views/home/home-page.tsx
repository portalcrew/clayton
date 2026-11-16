import { useStore } from "zustand";
import { Button } from "../../components/ui/button.tsx";
import { copyAnnouncement, type HomeStore } from "../../view-models/home/home-store.ts";

export function HomePage({ store }: { readonly store: HomeStore }) {
    const { prompt, instructionsUrl, returnHref, copyPhase, copy } = useStore(store);
    return (
        <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-8 px-6 py-12 text-zinc-300">
            <header className="flex items-center justify-between text-sm">
                <span className="font-semibold text-zinc-100">Clayton</span>
                <a
                    href="https://github.com/portalcrew/clayton"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-zinc-100"
                >
                    GitHub
                </a>
            </header>
            {returnHref === null ? null : (
                <a href={returnHref} className="text-sm underline hover:text-zinc-100">
                    Back to your terminal
                </a>
            )}
            <section className="space-y-5">
                <h1 className="text-3xl font-semibold leading-tight text-zinc-50">
                    {returnHref === null ? "Step away. Keep your terminal working." : "Connect another computer"}
                </h1>
                <p className="text-lg leading-7 text-zinc-400">
                    Check in and type from any browser. Your terminal keeps running on your computer.
                </p>
                <Button onClick={copy} disabled={copyPhase.kind === "copying"} className="min-h-12 w-full text-base">
                    {copyPhase.kind === "copying" ? "Copying…" : "Copy setup prompt"}
                </Button>
                <p role="status" aria-live="polite" className="min-h-6 text-sm text-zinc-300">
                    {copyAnnouncement(copyPhase)}
                </p>
                <p className="text-xs leading-5 text-zinc-500">
                    Setup interrupts the agent's current task. It shares a new shell in the working directory; start
                    your program there afterwards. Keep that computer awake and online.
                </p>
            </section>
            <details
                open={copyPhase.kind === "failed"}
                className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm leading-6"
            >
                <summary className="cursor-pointer font-medium text-zinc-200">Review what setup does</summary>
                <ul className="mt-3 list-disc space-y-2 pl-5 text-zinc-400">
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
                    className="my-3 inline-block underline hover:text-zinc-100"
                >
                    Read setup.md
                </a>
                <label className="block text-xs text-zinc-400" htmlFor="setup-prompt">
                    Agent setup prompt
                </label>
                <textarea
                    id="setup-prompt"
                    readOnly
                    value={prompt}
                    rows={5}
                    className="mt-1 w-full rounded-lg bg-zinc-950 p-3 text-sm leading-6 text-zinc-200"
                />
            </details>
            <footer className="space-y-3 text-xs leading-5 text-zinc-500">
                <p>
                    Terminal contents are end-to-end encrypted between your computer and browser. Anyone with a sharing
                    link can operate the terminal as you.
                </p>
                <nav aria-label="About Clayton" className="flex flex-wrap gap-x-4 gap-y-2">
                    <a
                        href="https://github.com/portalcrew/clayton#your-data"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                    >
                        Your data
                    </a>
                    <a
                        href="https://github.com/portalcrew/clayton/blob/main/SECURITY.md"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                    >
                        Security
                    </a>
                    <a
                        href="https://github.com/portalcrew/clayton/issues/new"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                    >
                        Report an issue
                    </a>
                    <a href="/THIRD-PARTY-NOTICES.md" className="underline">
                        Third-party licenses
                    </a>
                </nav>
            </footer>
        </main>
    );
}
