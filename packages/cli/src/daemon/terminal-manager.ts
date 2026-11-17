import {
    type AccessTerm,
    ClaytonError,
    createClaytonApi,
    generateEncryptionSecret,
    generateSecret,
    MAX_MANAGED_TERMINALS,
    type ManagementErrorCode,
    type ManagementReply,
    type ManagementRequest,
    managementLink,
} from "@clayton/client";
import { type Sharing, startSharing } from "../host/sharing.ts";
import { detectShellProfiles, type ShellProfile } from "../host/shell-profiles.ts";
import { ensureIdentity, revokeAccessAcross, revokeAllAccess, rotateCredential } from "../state/computer-identity.ts";
import type { ComputerIdentity, IdentityStore } from "../state/identity-store.ts";
import { type HostedTerminal, startHostedTerminal } from "./hosted-terminal.ts";

interface ManagedTerminal {
    readonly identity: ComputerIdentity;
    readonly terminal: HostedTerminal;
    readonly label: string;
}

export function createTerminalManager(options: {
    readonly identities: IdentityStore;
    readonly log: (line: string) => void;
    readonly signal: AbortSignal;
    readonly serially: <T>(operation: () => Promise<T>) => Promise<T>;
}) {
    const { identities, signal, serially, log } = options;
    const terminals = new Map<string, ManagedTerminal>();
    let current: {
        readonly sharing: Sharing;
        readonly identity: ComputerIdentity;
        readonly cwd: string;
        readonly env: Readonly<Record<string, string>>;
        readonly profiles: readonly ShellProfile[];
    } | null = null;

    const state = (): ManagementReply => ({
        kind: "management.state",
        state: {
            profiles: current?.profiles.map(({ id, label }) => ({ id, label })) ?? [],
            terminals: [...terminals.values()].map(({ identity, label }) => ({ id: identity.computerId, label })),
        },
    });

    const failure = (code: ManagementErrorCode): ManagementReply => ({ kind: "management.error", code });

    const open = async ({ identity, terminal }: ManagedTerminal, operation: AbortSignal): Promise<ManagementReply> => {
        const { ticket, encryptionSecret } = await terminal.share(identity, "1h", operation);
        return {
            kind: "management.opened",
            terminalId: identity.computerId,
            ticket,
            encryptionSecret,
        };
    };

    const handle = async (request: ManagementRequest, operation: AbortSignal): Promise<ManagementReply> => {
        operation.throwIfAborted();
        if (request.action !== "create") {
            const target = terminals.get(request.terminalId);
            if (target === undefined) {
                return failure("terminal_missing");
            }
            if (request.action === "open") {
                return await open(target, operation);
            }
            target.terminal.terminate();
            await target.terminal.exited;
            return state();
        }

        const profile = current?.profiles.find((shell) => shell.id === request.profileId);
        if (profile === undefined || current === null) {
            return failure("profile_unavailable");
        }
        if (terminals.size >= MAX_MANAGED_TERMINALS) {
            return failure("terminal_limit");
        }
        const { cwd, env } = current;
        const { relayOrigin } = current.identity;
        const created = await createClaytonApi(relayOrigin, fetch).createComputer(operation);
        operation.throwIfAborted();
        const identity: ComputerIdentity = {
            ...created,
            version: 1,
            relayOrigin,
            encryptionSecret: generateEncryptionSecret(),
        };
        const existing = new Set([...terminals.values()].map(({ label }) => label));
        let label = profile.label;
        for (let suffix = 2; existing.has(label); suffix += 1) {
            label = `${profile.label} (${suffix})`;
        }
        const terminal = startHostedTerminal({
            command: profile.command,
            args: profile.args,
            relayOrigin,
            cwd,
            env,
            log,
        });
        const entry = { identity, terminal, label };
        terminals.set(identity.computerId, entry);
        void terminal.exited.then(() => {
            terminals.delete(identity.computerId);
            current?.sharing.publishManagement();
        });
        try {
            const opened = await open(entry, operation);
            current?.sharing.publishManagement();
            return opened;
        } catch (error) {
            terminal.terminate();
            await terminal.exited;
            throw error;
        }
    };

    const stopTerminals = async () => {
        const running = [...terminals.values()];
        for (const { terminal } of running) {
            terminal.terminate();
        }
        await Promise.all(running.map(({ terminal }) => terminal.exited));
        return running;
    };

    return {
        active: () => current !== null,
        share: async (request: {
            readonly relayOrigin: string;
            readonly cwd: string;
            readonly env: Readonly<Record<string, string>>;
            readonly term: AccessTerm;
        }) => {
            const { relayOrigin, cwd, env, term } = request;
            if (current !== null && current.identity.relayOrigin !== relayOrigin) {
                throw new ClaytonError(
                    "management_on_another_relay",
                    "Stop Clayton before changing the computer's relay.",
                );
            }
            if (current === null || current.sharing.status().kind === "ended") {
                const profiles = await detectShellProfiles(process.platform, env, signal);
                const saved = await ensureIdentity(identities, relayOrigin, signal);
                const identity = await rotateCredential(identities, saved, signal);
                const sharing = await startSharing({
                    identity,
                    endpoint: {
                        kind: "management",
                        management: {
                            state,
                            request: (request, viewer) => {
                                const operation = AbortSignal.any([viewer, signal]);
                                return serially(() => handle(request, operation)).catch(() =>
                                    operation.aborted ? null : failure("operation_failed"),
                                );
                            },
                        },
                    },
                    onStatus: (status) => log(`Computer connection: ${status.kind}.`),
                });
                current = { sharing, identity, cwd, env, profiles };
            }
            const { identity } = current;
            const grant = await createClaytonApi(relayOrigin, fetch).createSharingLink(
                identity.computerId,
                identity.computerCredential,
                { term },
                signal,
            );
            return managementLink(relayOrigin, identity.computerId, {
                ticket: grant.ticket,
                encryptionSecret: identity.encryptionSecret,
            });
        },
        rotate: async () => {
            if (current !== null && current.sharing.status().kind !== "ended") {
                const saved = await ensureIdentity(identities, current.identity.relayOrigin, signal);
                const identity = await rotateCredential(identities, saved, signal);
                current.sharing.presentCredential(identity.computerCredential);
                current = { ...current, identity };
            }
        },
        stop: async () => {
            const active = current;
            current = null;
            await Promise.all([active?.sharing.stop(), stopTerminals()]);
        },
        revoke: async () => {
            const active = current;
            current = null;
            const [, running] = await Promise.all([active?.sharing.stop(), stopTerminals()]);
            return await revokeAccessAcross(
                () => revokeAllAccess(identities, signal),
                ...running.map(({ identity }) => async () => {
                    await createClaytonApi(identity.relayOrigin, fetch).revokeAllAccess(
                        identity.computerId,
                        identity.computerCredential,
                        { successor: generateSecret("computerCredential") },
                        signal,
                    );
                    return 0;
                }),
            );
        },
    };
}
