import {
    type HostMessage,
    MAX_OUTPUT_CHUNK_LENGTH,
    MAX_SNAPSHOT_CHUNK_LENGTH,
    MAX_TERMINAL_COLUMNS,
    MAX_TERMINAL_ROWS,
    type ProgramStatus,
    type TerminalSize,
} from "@clayton/client";
import * as pty from "@lydell/node-pty";
import xtermSerialize from "@xterm/addon-serialize";
import xtermHeadless from "@xterm/headless";
import { PROGRAM_STATUS_OSC, PROGRAM_STATUS_REPLY, readProgramStatusSignal } from "./program-status.ts";
import { chunkText } from "./text-chunks.ts";

// Both xterm packages are CommonJS without statically detectable named exports; the default import is the module.
const { Terminal } = xtermHeadless;
const { SerializeAddon } = xtermSerialize;

const SCROLLBACK_LINES = 1000;
const LOCAL = "local";

/** The terminal of the person who ran `clayton share`, when it is interactive. */
export interface LocalTerminal {
    readonly input: NodeJS.ReadStream;
    readonly output: NodeJS.WriteStream;
}

export interface TerminalSessionOptions {
    readonly command: string;
    readonly args: readonly string[];
    readonly cwd: string;
    readonly env: NodeJS.ProcessEnv;
    readonly size: TerminalSize;
    readonly local: LocalTerminal | null;
    /** Delivers a message to one viewer channel. */
    readonly send: (channel: string, message: HostMessage) => void;
}

export interface TerminalSession {
    /** Sends the viewer a snapshot of the screen, then streams every later change to it. */
    readonly attachViewer: (channel: string, viewer: Viewer) => void;
    readonly detachViewer: (channel: string) => void;
    readonly detachAllViewers: () => void;
    readonly inputFromViewer: (channel: string, data: string) => void;
    readonly resizeFromViewer: (channel: string, size: TerminalSize) => void;
    readonly exited: Promise<number>;
    readonly terminate: () => void;
}

/**
 * A participant's screen size competes for the terminal's size; an observer, such as an AI agent, reads and types at
 * whatever size the participants chose.
 */
type Participation = { readonly kind: "participant"; readonly size: TerminalSize } | { readonly kind: "observer" };

/** How a viewer takes part, and whether it understands the program's status reports. */
export interface Viewer {
    readonly participation: Participation;
    readonly followsProgramStatus: boolean;
}

/** A viewer waits for its snapshot while later output is held back for it, then follows the terminal live. */
type ViewerState = Viewer &
    (
        | { readonly kind: "catching-up"; readonly attachment: number; readonly pending: readonly string[] }
        | { readonly kind: "live" }
    );

/**
 * Runs one command in a pseudo-terminal and shares it. The local terminal, when present, mirrors the PTY directly.
 * A headless terminal mirrors the screen so a viewer that joins later starts from a faithful snapshot. The PTY size
 * follows whichever client was active most recently, like tmux's `window-size latest`.
 */
export function startTerminalSession(options: TerminalSessionOptions): TerminalSession {
    const { local, send } = options;
    const viewers = new Map<string, ViewerState>();
    let attachments = 0;
    let size = clampSize(local === null ? options.size : localSize(local, options.size));
    let active = local === null ? null : LOCAL;
    let title = "";
    let programStatus: ProgramStatus = { state: "none" };

    const child = pty.spawn(options.command, [...options.args], {
        name: "xterm-256color",
        cols: size.cols,
        rows: size.rows,
        cwd: options.cwd,
        env: { ...options.env, CLAYTON: "1" },
    });
    const screen = new Terminal({
        cols: size.cols,
        rows: size.rows,
        scrollback: SCROLLBACK_LINES,
        allowProposedApi: true,
    });
    const serializer = new SerializeAddon();
    screen.loadAddon(serializer);
    screen.onTitleChange((next) => {
        title = next.slice(0, 256);
    });
    // The headless terminal parses output in order, so a report reaches viewers after the output that preceded it.
    screen.parser.registerOscHandler(PROGRAM_STATUS_OSC, (payload) => {
        const signal = readProgramStatusSignal(payload);
        switch (signal.kind) {
            case "query":
                child.write(PROGRAM_STATUS_REPLY);
                break;
            case "report":
                programStatus = signal.status;
                for (const [channel, viewer] of viewers) {
                    if (viewer.kind === "live" && viewer.followsProgramStatus) {
                        send(channel, { kind: "status", status: programStatus });
                    }
                }
                break;
            case "ignored":
                break;
            default:
                return signal satisfies never;
        }
        return true;
    });

    const resize = (next: TerminalSize) => {
        const clamped = clampSize(next);
        if (clamped.cols === size.cols && clamped.rows === size.rows) {
            return;
        }
        size = clamped;
        child.resize(size.cols, size.rows);
        screen.resize(size.cols, size.rows);
        for (const [channel, viewer] of viewers) {
            if (viewer.kind === "live") {
                send(channel, { kind: "resized", size });
            }
        }
    };

    const activate = (client: string, clientSize: TerminalSize) => {
        active = client;
        resize(clientSize);
    };

    child.onData((data) => {
        local?.output.write(data);
        screen.write(data);
        for (const [channel, viewer] of viewers) {
            if (viewer.kind === "catching-up") {
                viewers.set(channel, { ...viewer, pending: [...viewer.pending, data] });
            } else {
                for (const chunk of chunkText(data, MAX_OUTPUT_CHUNK_LENGTH)) {
                    send(channel, { kind: "output", data: chunk });
                }
            }
        }
    });

    const exited = new Promise<number>((resolve) => {
        child.onExit(({ exitCode }) => {
            for (const [channel, viewer] of viewers) {
                if (viewer.kind === "live") {
                    send(channel, { kind: "exited", exitCode });
                }
            }
            viewers.clear();
            detachLocal();
            screen.dispose();
            resolve(exitCode);
        });
    });

    const onLocalInput = (data: Buffer) => {
        if (local !== null && active !== LOCAL) {
            activate(LOCAL, localSize(local, size));
        }
        child.write(data.toString("utf8"));
    };
    const onLocalResize = () => {
        if (local !== null && active === LOCAL) {
            resize(localSize(local, size));
        }
    };
    const detachLocal = () => {
        if (local === null) {
            return;
        }
        local.input.off("data", onLocalInput);
        local.output.off("resize", onLocalResize);
        if (local.input.isTTY) {
            local.input.setRawMode(false);
        }
        local.input.pause();
    };
    if (local !== null) {
        if (local.input.isTTY) {
            local.input.setRawMode(true);
        }
        local.input.on("data", onLocalInput);
        local.output.on("resize", onLocalResize);
        local.input.resume();
    }

    const fallBackFrom = (channel: string) => {
        if (active === channel) {
            active = local === null ? null : LOCAL;
            if (local !== null) {
                resize(localSize(local, size));
            }
        }
    };

    return {
        attachViewer: (channel, viewer) => {
            attachments += 1;
            const attachment = attachments;
            viewers.set(channel, { ...viewer, kind: "catching-up", attachment, pending: [] });
            if (viewer.participation.kind === "participant") {
                activate(channel, viewer.participation.size);
            }
            // Earlier output is already queued in the headless terminal; the snapshot is taken after it is parsed,
            // and output that arrives meanwhile is held back for this viewer until the snapshot is sent.
            screen.write("", () => {
                const state = viewers.get(channel);
                if (state?.kind !== "catching-up" || state.attachment !== attachment) {
                    return;
                }
                const [first = "", ...rest] = chunkText(serializer.serialize(), MAX_SNAPSHOT_CHUNK_LENGTH);
                send(channel, { kind: "snapshot", size, title, data: first });
                if (state.followsProgramStatus) {
                    send(channel, { kind: "status", status: programStatus });
                }
                for (const chunk of [
                    ...rest,
                    ...state.pending.flatMap((data) => chunkText(data, MAX_OUTPUT_CHUNK_LENGTH)),
                ]) {
                    send(channel, { kind: "output", data: chunk });
                }
                viewers.set(channel, {
                    kind: "live",
                    participation: state.participation,
                    followsProgramStatus: state.followsProgramStatus,
                });
            });
        },
        detachViewer: (channel) => {
            viewers.delete(channel);
            fallBackFrom(channel);
        },
        detachAllViewers: () => {
            for (const channel of [...viewers.keys()]) {
                viewers.delete(channel);
                fallBackFrom(channel);
            }
        },
        inputFromViewer: (channel, data) => {
            const viewer = viewers.get(channel);
            if (viewer === undefined) {
                return;
            }
            if (viewer.participation.kind === "participant" && active !== channel) {
                activate(channel, viewer.participation.size);
            }
            child.write(data);
        },
        resizeFromViewer: (channel, viewerSize) => {
            const viewer = viewers.get(channel);
            if (viewer === undefined || viewer.participation.kind === "observer") {
                return;
            }
            viewers.set(channel, { ...viewer, participation: { kind: "participant", size: viewerSize } });
            if (active === channel) {
                resize(viewerSize);
            }
        },
        exited,
        terminate: () => child.kill(),
    };
}

function localSize(local: LocalTerminal, fallback: TerminalSize): TerminalSize {
    const { columns, rows } = local.output;
    return columns > 0 && rows > 0 ? { cols: columns, rows } : fallback;
}

function clampSize(size: TerminalSize): TerminalSize {
    return {
        cols: Math.min(Math.max(size.cols, 2), MAX_TERMINAL_COLUMNS),
        rows: Math.min(Math.max(size.rows, 1), MAX_TERMINAL_ROWS),
    };
}
