import {
    connectViewer,
    importTerminalKey,
    type ManagementErrorCode,
    type ManagementReply,
    type ManagementRequest,
    type ManagementState,
    parseSharingGrant,
    type ViewerConnection,
} from "@clayton/client";
import { createStore } from "zustand/vanilla";
import type { DeviceAccess } from "../../services/device-access-storage.ts";
import type { ClaytonApplication } from "../clayton-application.ts";
import { type ComputerNavigationStore, createComputerNavigationStore } from "../terminal/computer-navigation-store.ts";
import { createFileExplorerStore, type FileExplorerStore } from "../terminal/file-explorer-store.ts";
import { createTerminalStore, type TerminalStore } from "../terminal/terminal-store.ts";

import { type AgentHistoryStore, createAgentHistoryStore } from "./agent-history-store.ts";
import { type HistoryAgentId, historyAgentOptions } from "./history-agents.ts";
import { createSharingStore, type SharingStore } from "./sharing-store.ts";
import { detectShellChoices, type ShellChoice } from "./shell-profiles.ts";

interface OpenTerminal {
    readonly id: string;
    readonly store: TerminalStore;
    readonly navigation: ComputerNavigationStore;
}

export type WorkspacePaneId = "first" | "second";
export type WorkspacePane =
    | { readonly kind: "terminals" }
    | { readonly kind: "files"; readonly store: FileExplorerStore }
    | { readonly kind: HistoryAgentId; readonly store: AgentHistoryStore };
export const workspacePaneOptions = [
    { id: "terminals", label: "Terminals" },
    { id: "files", label: "Files" },
    ...historyAgentOptions,
] as const;

const paneIds = ["first", "second"] as const;

type Phase =
    | { readonly kind: "connecting" }
    | { readonly kind: "failed"; readonly message: string }
    | {
          readonly kind: "ready";
          readonly list: ManagementState;
          readonly selected: Readonly<Record<WorkspacePaneId, OpenTerminal | null>>;
          readonly panes: Readonly<Record<WorkspacePaneId, WorkspacePane>>;
          readonly operation: ManagementRequest | null;
          readonly dialog:
              | { readonly kind: "list"; readonly pane: WorkspacePaneId }
              | { readonly kind: "detecting-shells" }
              | { readonly kind: "shell-probe-failed"; readonly pane: WorkspacePaneId }
              | { readonly kind: "shell-probe-unsupported" }
              | { readonly kind: "new"; readonly choices: readonly ShellChoice[] }
              | { readonly kind: "sharing"; readonly store: SharingStore }
              | { readonly kind: "close"; readonly id: string }
              | null;
          readonly problem: string | null;
      };

interface ComputerState {
    readonly phase: Phase;
    readonly open: () => void;
    readonly close: () => void;
    readonly showList: (pane: WorkspacePaneId) => void;
    readonly revealFile: (id: WorkspacePaneId, path: string) => void;
    readonly setPane: (pane: WorkspacePaneId, kind: WorkspacePane["kind"]) => void;
    readonly showSharing: () => void;
    readonly showProfiles: (pane: WorkspacePaneId) => void;
    readonly confirmClose: (id: string) => void;
    readonly dismissDialog: () => void;
    readonly run: (request: ManagementRequest, pane?: WorkspacePaneId) => void;
}

const messages: Readonly<Record<ManagementErrorCode, string>> = {
    profile_unavailable: "This shell is no longer available. Open New terminal to check again.",
    terminal_missing: "This terminal has already ended.",
    terminal_limit: "Close a terminal before opening another.",
    operation_failed: "Clayton could not complete this action. Try again.",
};

const CONNECTION_TIMEOUT = 20_000;
const OPERATION_TIMEOUT = 65_000;

export type TerminalManagementStore = ReturnType<typeof createTerminalManagementStore>;

export function createTerminalManagementStore(application: ClaytonApplication, computerId: string) {
    let lifetime: AbortController | null = null;
    let shellProbe: AbortController | null = null;
    let connection: ViewerConnection | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let expiration: ReturnType<typeof setTimeout> | null = null;
    let targetPane: WorkspacePaneId = "first";
    const childrenByPane: Record<WorkspacePaneId, OpenTerminal | null> = { first: null, second: null };
    // Terminal devices created through this view are kept only while the computer page is open.
    const children = new Map<string, DeviceAccess>();
    const terminalApplication: ClaytonApplication = {
        ...application,
        location: { takeFragment: () => "" },
        deviceAccess: {
            ...application.deviceAccess,
            read: (id) => children.get(id) ?? null,
            write: (id, access) => children.set(id, access),
            visit: () => undefined,
            remove: (id) => children.delete(id),
        },
    };
    return createStore<ComputerState>()((set, get) => {
        const clearTimer = () => {
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
        };
        const closeDialog = () => {
            const phase = get().phase;
            if (phase.kind === "ready" && phase.dialog?.kind === "sharing") {
                phase.dialog.store.getState().close();
            }
        };
        const closePane = (pane: WorkspacePane) => {
            if (pane.kind !== "terminals") {
                pane.store.getState().close();
            }
        };
        const createFiles = () => createFileExplorerStore(() => connection?.files ?? null, application.clipboard);
        const setPane = (id: WorkspacePaneId, kind: WorkspacePane["kind"]) => {
            const phase = get().phase;
            if (phase.kind !== "ready" || connection === null || phase.panes[id].kind === kind) {
                return;
            }
            closePane(phase.panes[id]);
            const pane: WorkspacePane =
                kind === "terminals"
                    ? { kind }
                    : kind === "files"
                      ? { kind, store: createFiles() }
                      : {
                            kind,
                            store: createAgentHistoryStore(connection.files, kind, application.clipboard.writeText),
                        };
            set({ phase: { ...phase, panes: { ...phase.panes, [id]: pane } } });
            if (pane.kind !== "terminals") {
                pane.store.getState().open();
            }
        };
        const close = () => {
            shellProbe?.abort();
            shellProbe = null;
            closeDialog();
            lifetime?.abort();
            lifetime = null;
            connection?.close();
            connection = null;
            const phase = get().phase;
            for (const id of paneIds) {
                if (phase.kind === "ready") {
                    closePane(phase.panes[id]);
                }
                childrenByPane[id]?.store.getState().close();
                childrenByPane[id] = null;
            }
            children.clear();
            clearTimer();
            if (expiration !== null) {
                clearTimeout(expiration);
                expiration = null;
            }
        };
        const fail = (message: string) => {
            close();
            set({ phase: { kind: "failed", message } });
        };
        const activate = (id: string) => {
            const phase = get().phase;
            if (phase.kind !== "ready" || !phase.list.terminals.some((terminal) => terminal.id === id)) {
                return;
            }
            childrenByPane[targetPane]?.store.getState().close();
            const store = createTerminalStore(terminalApplication, id);
            childrenByPane[targetPane] = {
                id,
                store,
                navigation: createComputerNavigationStore(terminalApplication, id),
            };
            store.getState().open();
            clearTimer();
            set({ phase: { ...phase, selected: { ...childrenByPane }, operation: null, dialog: null } });
        };
        const receive = async (message: ManagementReply, signal: AbortSignal) => {
            if (signal.aborted) {
                return;
            }
            const phase = get().phase;
            switch (message.kind) {
                case "management.state": {
                    if (phase.kind === "connecting") {
                        application.deviceAccess.visitManagement(computerId);
                        clearTimer();
                        const files = createFiles();
                        set({
                            phase: {
                                kind: "ready",
                                list: message.state,
                                selected: { ...childrenByPane },
                                panes: { first: { kind: "terminals" }, second: { kind: "files", store: files } },
                                operation: null,
                                dialog: null,
                                problem: null,
                            },
                        });
                        if (connection !== null) {
                            files.getState().open();
                        }
                        return;
                    }
                    if (phase.kind !== "ready") {
                        return;
                    }
                    const exists = (id: string) => message.state.terminals.some((terminal) => terminal.id === id);
                    for (const id of children.keys()) {
                        if (!exists(id)) {
                            children.delete(id);
                        }
                    }
                    for (const pane of paneIds) {
                        const child = childrenByPane[pane];
                        if (child !== null && !exists(child.id)) {
                            child.store.getState().close();
                            childrenByPane[pane] = null;
                        }
                    }
                    const finished = phase.operation?.action === "close" && !exists(phase.operation.terminalId);
                    if (finished) {
                        clearTimer();
                    }
                    set({
                        phase: {
                            ...phase,
                            list: message.state,
                            selected: { ...childrenByPane },
                            operation: finished ? null : phase.operation,
                        },
                    });
                    return;
                }
                case "management.opened": {
                    if (phase.kind !== "ready" || phase.operation === null || phase.operation.action === "close") {
                        return;
                    }
                    const device = await application.api.joinDevice(
                        message.terminalId,
                        {
                            ticket: message.ticket,
                            label: application.deviceLabel,
                        },
                        signal,
                    );
                    if (!signal.aborted) {
                        children.set(message.terminalId, { ...device, encryptionSecret: message.encryptionSecret });
                        activate(message.terminalId);
                    }
                    return;
                }
                case "management.error":
                    clearTimer();
                    if (phase.kind === "ready") {
                        set({ phase: { ...phase, operation: null, problem: messages[message.code] } });
                    }
                    return;
                default:
                    return message satisfies never;
            }
        };
        const open = async (signal: AbortSignal) => {
            const grant = parseSharingGrant(application.location.takeFragment());
            let access = application.deviceAccess.readManagement(computerId);
            if (grant !== null) {
                const joined = await application.api.joinDevice(
                    computerId,
                    { ticket: grant.ticket, label: application.deviceLabel },
                    signal,
                );
                signal.throwIfAborted();
                access = { ...joined, encryptionSecret: grant.encryptionSecret };
                application.deviceAccess.writeManagement(computerId, access);
            }
            if (access === null || access.accessExpiresAt <= Date.now()) {
                fail("Open a new computer link from Clayton on the host.");
                return;
            }
            const scheduleExpiration = (at: number) => {
                const remaining = at - Date.now();
                if (remaining <= 0) {
                    fail("Computer access has expired. Open a new link from the host.");
                    return;
                }
                expiration = setTimeout(() => scheduleExpiration(at), Math.min(remaining, 2_147_483_647));
            };
            scheduleExpiration(access.accessExpiresAt);
            const key = await importTerminalKey(access.encryptionSecret, computerId);
            signal.throwIfAborted();
            const connected = await connectViewer({
                api: application.api,
                origin: application.origin,
                computerId,
                deviceCredential: access.deviceCredential,
                key,
                size: { cols: 80, rows: 24 },
                passive: true,
                followProgramStatus: false,
                fileExplorer: true,
                signal,
                onManagement: (message) => {
                    void receive(message, signal).catch(() => {
                        const current = get().phase;
                        if (!signal.aborted && current.kind === "ready") {
                            clearTimer();
                            set({
                                phase: {
                                    ...current,
                                    operation: null,
                                    problem: "Could not open this terminal. Try again.",
                                },
                            });
                        }
                    });
                },
                events: {
                    onHostOffline: () => undefined,
                    onClosed: () => {
                        if (!signal.aborted) {
                            fail("Clayton lost the computer connection. Try again.");
                        }
                    },
                    onSnapshot: () => undefined,
                    onOutput: () => undefined,
                    onResized: () => undefined,
                    onExited: () => undefined,
                    onProgramStatus: () => undefined,
                },
            });
            if (signal.aborted) {
                connected.close();
            } else {
                connection = connected;
                const phase = get().phase;
                if (phase.kind === "ready" && phase.panes.second.kind === "files") {
                    phase.panes.second.store.getState().open();
                }
            }
        };

        const showDialog = (dialog: Extract<Phase, { kind: "ready" }>["dialog"]) => {
            shellProbe?.abort();
            shellProbe = null;
            const phase = get().phase;
            if (phase.kind === "ready") {
                closeDialog();
                set({ phase: { ...phase, dialog } });
            }
        };

        return {
            phase: { kind: "connecting" },
            open: () => {
                close();
                const controller = new AbortController();
                lifetime = controller;
                set({ phase: { kind: "connecting" } });
                timer = setTimeout(() => fail("Clayton could not reach this computer. Try again."), CONNECTION_TIMEOUT);
                void open(controller.signal).catch(() => {
                    if (!controller.signal.aborted) {
                        fail("Could not open the computer. Try again or request a new link.");
                    }
                });
            },
            close,
            showList: (pane) => showDialog({ kind: "list", pane }),
            setPane,
            revealFile: (id, path) => {
                const target = id === "first" ? "second" : "first";
                setPane(target, "files");
                const phase = get().phase;
                if (phase.kind === "ready") {
                    const pane = phase.panes[target];
                    if (pane.kind === "files") {
                        pane.store.getState().reveal(path);
                    }
                }
            },
            showSharing: () => {
                if (get().phase.kind !== "ready") {
                    return;
                }
                const store = createSharingStore(application, computerId, () =>
                    fail("Computer access has ended. Open a new link from the host."),
                );
                showDialog({ kind: "sharing", store });
                store.getState().start();
            },
            showProfiles: (pane) => {
                const phase = get().phase;
                if (phase.kind !== "ready" || connection === null || phase.operation !== null) {
                    return;
                }
                targetPane = pane;
                const platform = phase.list.executableProbe;
                if (platform === undefined) {
                    showDialog({ kind: "shell-probe-unsupported" });
                    return;
                }
                showDialog({ kind: "detecting-shells" });
                const controller = new AbortController();
                shellProbe = controller;
                void detectShellChoices(platform, phase.list.profiles, connection.files, controller.signal).then(
                    (choices) => {
                        if (!controller.signal.aborted) {
                            showDialog({ kind: "new", choices });
                        }
                    },
                    () => {
                        if (!controller.signal.aborted) {
                            showDialog({ kind: "shell-probe-failed", pane });
                        }
                    },
                );
            },
            confirmClose: (id) => showDialog({ kind: "close", id }),
            dismissDialog: () => showDialog(null),
            run: (request, pane) => {
                const phase = get().phase;
                if (phase.kind !== "ready" || phase.operation !== null || connection === null) {
                    return;
                }
                if (pane !== undefined) {
                    targetPane = pane;
                }
                if (request.action === "open") {
                    const access = children.get(request.terminalId);
                    if (access !== undefined && access.accessExpiresAt > Date.now()) {
                        activate(request.terminalId);
                        return;
                    }
                }
                closeDialog();
                set({ phase: { ...phase, operation: request, dialog: null, problem: null } });
                timer = setTimeout(
                    () => fail("Clayton did not respond. Reconnect to check your terminals."),
                    OPERATION_TIMEOUT,
                );
                connection.manage(request);
            },
        };
    });
}
