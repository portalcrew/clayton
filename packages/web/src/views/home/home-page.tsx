import { ArrowLeft, ArrowUpRight, Check, ChevronDown, Copy } from "lucide-react";
import { useStore } from "zustand";
import { Button } from "../../components/ui/button.tsx";
import { copyAnnouncement, type HomeStore } from "../../view-models/home/home-store.ts";

const repository = "https://github.com/portalcrew/clayton";

const resources = [
    ["Your data", `${repository}#your-data`],
    ["Security", `${repository}/blob/main/SECURITY.md`],
    ["Report an issue", `${repository}/issues/new`],
] as const;

export function HomePage({ store }: { readonly store: HomeStore }) {
    const { prompt, instructionsUrl, returnHref, copyPhase, copy } = useStore(store);
    return (
        <div className="flex min-h-dvh flex-col bg-background text-text-2">
            <header className="flex items-center justify-between px-4 py-3 sm:px-6">
                <span className="flex items-center gap-2 text-15 font-semibold text-foreground">
                    <img src="/favicon.svg" alt="" className="size-6 rounded-[7px]" />
                    Clayton
                </span>
                <a
                    href={repository}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-13 font-medium text-text-2 transition-colors duration-150 hover:bg-accent hover:text-foreground"
                >
                    GitHub
                    <ArrowUpRight aria-hidden="true" className="size-3.5" />
                    <span className="sr-only">(opens in a new tab)</span>
                </a>
            </header>
            <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-10 text-center">
                {returnHref === null ? null : (
                    <a
                        href={returnHref}
                        className="mx-auto mb-6 inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-13 font-medium text-text-2 transition-colors duration-150 hover:bg-accent hover:text-foreground"
                    >
                        <ArrowLeft aria-hidden="true" className="size-4" />
                        Back to your terminal
                    </a>
                )}
                <h1 className="text-balance text-[28px] leading-9 font-semibold tracking-[-0.01em] text-foreground">
                    {returnHref === null ? (
                        <>
                            Step away. <span className="inline-block">Keep your agent working.</span>
                        </>
                    ) : (
                        "Connect another computer"
                    )}
                </h1>
                <p className="mt-3 text-pretty text-15 text-text-3">
                    {returnHref === null
                        ? "Check in and reply from any browser. Your agent keeps running in its terminal on your computer."
                        : "Run one setup prompt on the computer you want to add."}
                </p>
                <Button onClick={copy} disabled={copyPhase.kind === "copying"} className="mt-7 min-h-11 w-full text-15">
                    {copyPhase.kind === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                    {copyPhase.kind === "copying" ? "Copying…" : "Copy setup prompt"}
                </Button>
                <p role="status" aria-live="polite" className="mt-3 min-h-10 text-13 text-text-2">
                    {copyAnnouncement(copyPhase)}
                </p>
                <ul className="mt-3 list-disc space-y-1 rounded-md bg-fill-2/60 py-3 pr-3 pl-7 text-left text-12 text-text-3 marker:text-text-4">
                    <li>
                        Setup interrupts the agent's current task. Start your program in the shared shell afterwards.
                    </li>
                    <li>Keep that computer awake and online.</li>
                </ul>
                <details open={copyPhase.kind === "failed"} className="group mt-5 text-12 text-text-3">
                    <summary className="mx-auto flex h-7 w-fit cursor-pointer list-none items-center gap-1.5 rounded-full px-3 transition-colors duration-150 hover:text-text-2 [&::-webkit-details-marker]:hidden">
                        Review what setup does
                        <ChevronDown
                            aria-hidden="true"
                            className="size-3.5 transition-transform duration-300 ease-out group-open:rotate-180"
                        />
                    </summary>
                    <div className="mt-2 space-y-3 rounded-md bg-white p-4 text-left shadow-module">
                        <ul className="list-disc space-y-1.5 pl-4 marker:text-text-4 [&_code]:font-mono [&_code]:whitespace-nowrap [&_code]:text-11 [&_code]:text-text-2">
                            <li>
                                Runs <code>npx @portalcrew/clayton@latest</code> from npm. Nothing is installed
                                globally.
                            </li>
                            <li>
                                Shares a new shell from a background host that keeps running when you close the window.
                            </li>
                            <li>
                                Returns a private link for one device, valid for 10 minutes. That device keeps access
                                for a day unless you ask the agent for another term.
                            </li>
                            <li>To end all access later, ask the agent to revoke it.</li>
                        </ul>
                        <a
                            href={instructionsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-block font-medium text-primary hover:underline"
                        >
                            Read setup.md
                        </a>
                        <textarea
                            aria-label="Agent setup prompt"
                            readOnly
                            value={prompt}
                            rows={4}
                            onFocus={(event) => event.currentTarget.select()}
                            className="block w-full resize-none rounded-sm bg-surface-subtle p-3 font-mono text-11 text-text-2 [field-sizing:content]"
                        />
                    </div>
                </details>
                {returnHref === null ? (
                    <p className="mt-8 text-12 text-text-2">
                        <span className="whitespace-nowrap">Runs on your computer</span>
                        {" · "}
                        <span className="whitespace-nowrap">End-to-end encrypted</span>
                        {" · "}
                        <a
                            href={repository}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-2 hover:text-foreground"
                        >
                            Open source
                        </a>
                    </p>
                ) : null}
            </main>
            <footer className="px-6 pb-6">
                <nav aria-label="About Clayton">
                    <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-12 text-text-3">
                        {resources.map(([label, href]) => (
                            <li key={label}>
                                <a
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="transition-colors duration-150 hover:text-text-2"
                                >
                                    {label}
                                </a>
                            </li>
                        ))}
                        <li>
                            <a
                                href="/THIRD-PARTY-NOTICES.md"
                                className="transition-colors duration-150 hover:text-text-2"
                            >
                                Third-party licenses
                            </a>
                        </li>
                    </ul>
                </nav>
            </footer>
        </div>
    );
}
