import type { DeviceSummary } from "@clayton/client";
import { useStore } from "zustand";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { formatMoment } from "../../components/utils/time.ts";
import {
    type DeviceList,
    type DevicesStore,
    type Disconnection,
    deviceName,
} from "../../view-models/terminal/devices-store.ts";

export function DevicesDialog({ store, onClose }: { readonly store: DevicesStore; readonly onClose: () => void }) {
    const scope = useStore(store, (state) => state.scope);
    const target = scope === "computer" ? "computer workspace" : "terminal";
    const list = useStore(store, (state) => state.list);
    const disconnection = useStore(store, (state) => state.disconnection);
    const notice = useStore(store, (state) => state.notice);
    const { load, askToDisconnect, cancelDisconnection, disconnect } = store.getState();
    return (
        <Dialog
            title="Devices with access"
            description={`Who can access this ${target}, and until when.`}
            onClose={onClose}
        >
            <div className="space-y-4">
                {notice === null ? null : (
                    <p role="status" className="rounded-lg bg-emerald-400/10 p-3 text-sm text-emerald-200">
                        {notice}
                    </p>
                )}
                {disconnection.kind === "idle" ? (
                    <DeviceRows list={list} onRetry={load} onDisconnect={askToDisconnect} />
                ) : (
                    <Confirmation
                        scope={scope}
                        disconnection={disconnection}
                        onCancel={cancelDisconnection}
                        onConfirm={disconnect}
                    />
                )}
                <details className="text-sm text-zinc-400">
                    <summary className="cursor-pointer text-zinc-300">How access works</summary>
                    <ul className="mt-2 list-disc space-y-1 pl-5">
                        <li>A link works once, on one device, within 10 minutes.</li>
                        <li>A device keeps access for the time chosen when sharing, never longer than its sharer.</li>
                        <li>
                            Any device here can disconnect any other. To end all access at once, run{" "}
                            <code className="font-mono text-zinc-300">clayton revoke-all-access</code> on the computer.
                        </li>
                        <li>Clayton records the approximate city a device joined from, never its IP address.</li>
                        <li>
                            Terminal contents are end-to-end encrypted between the computer and devices with access.
                        </li>
                    </ul>
                </details>
            </div>
        </Dialog>
    );
}

function DeviceRows({
    list,
    onRetry,
    onDisconnect,
}: {
    readonly list: DeviceList;
    readonly onRetry: () => void;
    readonly onDisconnect: (device: DeviceSummary) => void;
}) {
    switch (list.kind) {
        case "loading":
            return <p className="text-sm text-zinc-400">Checking which devices have access…</p>;
        case "failed":
            return (
                <div className="space-y-3 text-sm">
                    <p className="text-red-300">Clayton couldn't load the devices.</p>
                    <Button variant="secondary" onClick={onRetry}>
                        Try again
                    </Button>
                </div>
            );
        case "ready":
            return (
                <ul aria-label="Devices" className="divide-y divide-white/10 rounded-lg border border-white/10">
                    {list.devices.map((device) => (
                        <li
                            key={device.id}
                            aria-label={deviceName(device)}
                            className="flex items-start justify-between gap-3 p-3"
                        >
                            <div className="min-w-0 space-y-0.5 text-sm">
                                <p className="flex items-center gap-2 font-medium text-zinc-100">
                                    <span className="truncate">{deviceName(device)}</span>
                                    {device.current ? (
                                        <span className="shrink-0 rounded bg-emerald-400/15 px-1.5 py-0.5 text-xs text-emerald-200">
                                            This device
                                        </span>
                                    ) : null}
                                </p>
                                <p className="text-zinc-400">
                                    {device.addedBy.kind === "computer"
                                        ? "Added from the computer"
                                        : `Added by ${device.addedBy.label ?? "another device"}`}
                                </p>
                                <p className="text-zinc-500">
                                    {device.location === null
                                        ? ""
                                        : `${[device.location.city, device.location.country].filter(Boolean).join(", ")}, `}
                                    joined {formatMoment(device.joinedAt)}
                                </p>
                                <p className="text-zinc-500">Access until {formatMoment(device.accessExpiresAt)}</p>
                            </div>
                            <Button
                                variant="secondary"
                                className="shrink-0 px-2.5 py-1.5"
                                onClick={() => onDisconnect(device)}
                            >
                                {device.current ? "Leave" : "Disconnect"}
                            </Button>
                        </li>
                    ))}
                </ul>
            );
        default:
            return list satisfies never;
    }
}

function Confirmation({
    scope,
    disconnection,
    onCancel,
    onConfirm,
}: {
    readonly scope: "terminal" | "computer";
    readonly disconnection: Exclude<Disconnection, { readonly kind: "idle" }>;
    readonly onCancel: () => void;
    readonly onConfirm: () => void;
}) {
    const { device } = disconnection;
    const target = scope === "computer" ? "computer workspace" : "terminal";
    const busy = disconnection.kind === "disconnecting";
    return (
        <section aria-label="Confirm disconnection" className="space-y-3 rounded-lg border border-white/10 p-4">
            <p className="font-medium text-zinc-100">
                {device.current ? `Stop using this ${target} on this device?` : `Disconnect ${deviceName(device)}?`}
            </p>
            <p className="text-sm text-zinc-400">
                {device.current
                    ? "This device loses access right away. To come back, you need a new link."
                    : "It loses access right away, and links it shared that no one opened stop working."}
            </p>
            {scope === "computer" ? (
                <p className="text-sm text-zinc-400">Access issued separately for a terminal keeps its own expiry.</p>
            ) : null}
            {disconnection.kind === "failed" ? (
                <p className="text-sm text-red-300">Clayton couldn't confirm the disconnection. Try again.</p>
            ) : null}
            <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={onCancel} disabled={busy}>
                    Cancel
                </Button>
                <Button variant="danger" onClick={onConfirm} disabled={busy}>
                    {busy ? "Disconnecting…" : device.current ? "Leave" : "Disconnect"}
                </Button>
            </div>
        </section>
    );
}
