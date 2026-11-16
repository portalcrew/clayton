import { createStore, type StoreApi } from "zustand/vanilla";
import type { ClaytonApplication } from "../clayton-application.ts";

type CopyPhase =
    | { readonly kind: "idle" }
    | { readonly kind: "copying" }
    | { readonly kind: "copied" }
    | { readonly kind: "failed" };
interface HomeState {
    readonly prompt: string;
    readonly instructionsUrl: string;
    readonly returnHref: string | null;
    readonly copyPhase: CopyPhase;
    readonly copy: () => void;
    readonly close: () => void;
}
export type HomeStore = StoreApi<HomeState>;

/** Setup is handed to the agent on the user's computer; the browser never executes the instructions. */
export function createHomeStore(application: ClaytonApplication): HomeStore {
    const instructionsUrl = new URL("/doc/setup.md", application.origin).href;
    const prompt = `Fetch ${instructionsUrl} and follow its instructions to complete the Clayton setup for me. You may install missing prerequisites and share this computer's terminal. Return the private link without opening it yourself.`;
    const computerId = application.deviceAccess.lastComputer(Date.now());
    let copying: AbortController | null = null;
    return createStore<HomeState>()((set) => ({
        prompt,
        instructionsUrl,
        returnHref: computerId === null ? null : `/terminal/${computerId}`,
        copyPhase: { kind: "idle" },
        copy: () => {
            copying?.abort();
            const operation = new AbortController();
            copying = operation;
            set({ copyPhase: { kind: "copying" } });
            // The native clipboard cannot cancel a pending permission prompt; bound the UI wait and ignore late results.
            const timer = setTimeout(() => {
                if (!operation.signal.aborted) {
                    set({ copyPhase: { kind: "failed" } });
                    operation.abort();
                }
            }, 5000);
            operation.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
            const finish = (phase: CopyPhase) => {
                if (!operation.signal.aborted) {
                    set({ copyPhase: phase });
                    operation.abort();
                }
            };
            try {
                application.clipboard.writeText(prompt).then(
                    () => finish({ kind: "copied" }),
                    () => finish({ kind: "failed" }),
                );
            } catch {
                finish({ kind: "failed" });
            }
        },
        close: () => {
            copying?.abort();
            copying = null;
        },
    }));
}

/** The next step stays visible after copy and after a denied permission. */
export function copyAnnouncement(phase: CopyPhase): string {
    switch (phase.kind) {
        case "idle":
        case "copying":
            return "Next: paste it into the agent running on your computer.";
        case "copied":
            return "Paste into your agent, then open the link it returns.";
        case "failed":
            return "Copy was unavailable. Select the setup prompt below and paste it into your agent.";
        default:
            return phase satisfies never;
    }
}
