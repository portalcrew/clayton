import { useCallback, useEffect, useRef, useState } from "react";

type Preview =
    | { readonly kind: "idle" }
    | { readonly kind: "loading" }
    | { readonly kind: "failed" }
    | { readonly kind: "ready"; readonly url: string };

export function useBlobPreview() {
    const [preview, set] = useState<Preview>({ kind: "idle" });
    const active = useRef<{ readonly controller: AbortController; url: string | null } | null>(null);
    const dispose = useCallback(() => {
        const current = active.current;
        active.current = null;
        current?.controller.abort();
        if (current?.url != null) {
            URL.revokeObjectURL(current.url);
        }
    }, []);
    useEffect(() => dispose, [dispose]);

    const open = (load: (signal: AbortSignal) => Promise<Blob>) => {
        dispose();
        const controller = new AbortController();
        const current = { controller, url: null };
        active.current = current;
        const { signal } = controller;
        set({ kind: "loading" });
        void Promise.resolve()
            .then(() => {
                signal.throwIfAborted();
                return load(signal);
            })
            .then((blob) => {
                if (!signal.aborted && active.current === current) {
                    const url = URL.createObjectURL(blob);
                    active.current.url = url;
                    set({ kind: "ready", url });
                }
            })
            .catch(() => {
                if (!signal.aborted) {
                    set({ kind: "failed" });
                }
            });
    };
    return { preview, open };
}
