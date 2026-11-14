export function HomePage() {
    return (
        <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-8 px-6 py-16 text-zinc-300">
            <div className="space-y-3">
                <h1 className="text-3xl font-semibold text-zinc-50">Clayton</h1>
                <p className="text-lg text-zinc-400">
                    Keep your terminal within reach. Open a Claude Code session, or any terminal program, from your
                    phone or another computer.
                </p>
            </div>
            <ol className="space-y-4 text-sm leading-6">
                <li>
                    <span className="font-medium text-zinc-100">
                        1. Share a terminal on your Linux or Windows machine.
                    </span>
                    <pre className="mt-2 overflow-x-auto rounded-lg bg-white/5 p-3 font-mono text-zinc-200">
                        clayton share --relay {window.location.origin} -- claude
                    </pre>
                </li>
                <li>
                    <span className="font-medium text-zinc-100">2. Open the link it prints, or scan its QR code.</span>{" "}
                    A link works once, on one device, within 10 minutes.
                </li>
                <li>
                    <span className="font-medium text-zinc-100">3. Keep working from either screen.</span> The terminal
                    follows the size of whichever screen you used last.
                </li>
            </ol>
            <p className="text-xs text-zinc-500">
                Terminal contents are end-to-end encrypted between your machine and your browser. The relay forwards
                ciphertext only.
            </p>
            <p className="text-xs text-zinc-600">
                <a href="/THIRD-PARTY-NOTICES.md" className="underline hover:text-zinc-400">
                    Third-party licenses
                </a>
            </p>
        </main>
    );
}
