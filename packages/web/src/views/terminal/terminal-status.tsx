import type { ProgramStatus } from "@clayton/client";
import { cn } from "../../components/utils/class-names.ts";
import type { TerminalPhase } from "../../view-models/terminal/terminal-store.ts";

/** The connection, and once the program reports its status, what it is doing, such as waiting for permission. */
export function StatusBadge({ phase }: { readonly phase: TerminalPhase }) {
    const live = phase.kind === "live" && phase.exitCode === null;
    const program = live && phase.programStatus.state !== "none" ? programStatusLook(phase.programStatus) : null;
    return (
        <span
            role="status"
            title={program === null || !live ? undefined : phase.programStatus.message}
            className="flex items-center gap-1.5 text-xs text-zinc-400"
        >
            <span
                aria-hidden="true"
                className={cn(
                    "size-2 rounded-full",
                    live ? (program?.dot ?? "bg-emerald-400") : "bg-zinc-600",
                    program?.pulse === true ? "animate-pulse" : undefined,
                )}
            />
            {live ? (program?.label ?? "Live") : connectionLabel(phase)}
        </span>
    );
}

/** A strip above the input that says what the program waits for, so a person on a phone sees it without scrolling. */
export function ProgramWaiting({ status }: { readonly status: ProgramStatus }) {
    return (
        <section
            aria-label="The program is waiting for you"
            className="flex items-baseline gap-2 border-t border-amber-400/30 bg-amber-400/10 px-3 py-2 text-sm text-amber-100"
        >
            <span className="shrink-0 font-medium">{programStatusLook(status).label}</span>
            {status.message === undefined ? null : <span className="min-w-0 break-words">{status.message}</span>}
        </section>
    );
}

function programStatusLook(status: ProgramStatus): {
    readonly label: string;
    readonly dot: string;
    readonly pulse: boolean;
} {
    switch (status.state) {
        case "none":
        case "idle":
            return { label: "Ready", dot: "bg-emerald-400", pulse: false };
        case "working":
            return {
                label: status.progress === undefined ? "Working" : `Working ${status.progress}%`,
                dot: "bg-sky-400",
                pulse: true,
            };
        case "done":
            return { label: "Done", dot: "bg-emerald-400", pulse: false };
        case "blocked":
            return { label: blockedLabel(status.kind), dot: "bg-amber-400", pulse: true };
        case "error":
            return { label: "Error", dot: "bg-red-400", pulse: false };
        default:
            return status.state satisfies never;
    }
}

function blockedLabel(kind: ProgramStatus["kind"]): string {
    switch (kind) {
        case "permission":
            return "Needs permission";
        case "question":
            return "Has a question";
        case "auth":
            return "Needs sign-in";
        case undefined:
            return "Needs you";
        default:
            return kind satisfies never;
    }
}

function connectionLabel(phase: TerminalPhase): string {
    switch (phase.kind) {
        case "opening":
        case "connecting":
            return "Connecting";
        case "reconnecting":
            return "Reconnecting";
        case "host-offline":
            return "Offline";
        case "live":
            return "Program ended";
        case "no-access":
            return "No access";
        case "link-invalid":
            return "Invalid link";
        case "access-ended":
            return "Access ended";
        case "failed":
            return "Connection failed";
        default:
            return phase satisfies never;
    }
}
