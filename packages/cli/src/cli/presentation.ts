import type { TerminalStatus } from "../daemon/control-protocol.ts";
import type { Detachment } from "../daemon/host-client.ts";

// What commands tell a person in their terminal.

/** The exit code a command that showed the terminal ends with: the program's, once it exited. */
export function report(detachment: Detachment): number {
    switch (detachment.kind) {
        case "detached":
            process.stdout.write(
                "[clayton] The terminal keeps running in the background; clayton attach opens it again.\n",
            );
            return 0;
        case "exited":
            return detachment.exitCode;
        case "lost":
            process.stdout.write("[clayton] Lost the connection to the Clayton host. See clayton logs.\n");
            return 1;
        default:
            return detachment satisfies never;
    }
}

export function describeCommand(terminal: TerminalStatus): string {
    return [terminal.command, ...terminal.args].join(" ");
}

export function describeTerminal(terminal: TerminalStatus): string {
    const sharing = (() => {
        switch (terminal.sharing.kind) {
            case "connecting":
                return "connecting to Clayton";
            case "connected":
                return "shared";
            case "reconnecting":
                return "reconnecting to Clayton";
            case "ended":
                return `no longer shared (${terminal.sharing.reason})`;
            default:
                return terminal.sharing satisfies never;
        }
    })();
    return (
        `Running ${describeCommand(terminal)} in ${terminal.cwd} since ${new Date(terminal.startedAt).toLocaleString()}.\n` +
        `Through ${terminal.relayOrigin}: ${sharing}; ${terminal.viewers} device(s) open, ${terminal.attached} local window(s).\n`
    );
}
