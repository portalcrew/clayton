import type { DeviceSummary } from "@clayton/client";
import { useStore } from "zustand";
import { Alert } from "../../components/ui/alert.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { DisclosureSummary } from "../../components/ui/disclosure-summary.tsx";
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
                    <Alert tone="success" role="status">
                        {notice}
                    </Alert>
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
                <details className="rounded-md bg-surface-subtle px-4 py-3 text-13 text-text-3">
                    <DisclosureSummary className="text-text-2">How access works</DisclosureSummary>
                    <ul className="mt-2 list-disc space-y-1 pl-5 marker:text-text-4">
                        <li>A link works once, on one device, within 10 minutes.</li>
                        <li>A device keeps access for the time chosen when sharing, never longer than its sharer.</li>
                        <li>
                            Any device here can disconnect any other. To end all access at once, run{" "}
                            <code className="font-mono text-12 text-foreground">clayton revoke-all-access</code> on the
                            computer.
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
            return <p className="text-13 text-text-3">Checking which devices have access…</p>;
        case "failed":
            return (
                <div className="space-y-3 text-13">
                    <p className="text-destructive">Clayton couldn't load the devices.</p>
                    <Button variant="secondary" onClick={onRetry}>
                        Try again
                    </Button>
                </div>
            );
        case "ready":
            return (
                <ul
                    aria-label="Devices"
                    className="divide-y divide-black/[0.06] overflow-hidden rounded-md bg-white shadow-module"
                >
                    {list.devices.map((device) => (
                        <li
                            key={device.id}
                            aria-label={deviceName(device)}
                            className="flex items-start justify-between gap-3 px-4 py-3"
                        >
                            <div className="min-w-0 space-y-0.5 text-12">
                                <p className="flex items-center gap-2 text-14 font-medium text-foreground">
                                    <span className="truncate">{deviceName(device)}</span>
                                    {device.current ? (
                                        <span className="shrink-0 rounded-full bg-primary-subtle px-2 py-0.5 text-11 font-medium text-primary">
                                            This device
                                        </span>
                                    ) : null}
                                </p>
                                <p className="text-text-2">
                                    {device.addedBy.kind === "computer"
                                        ? "Added from the computer"
                                        : `Added by ${device.addedBy.label ?? "another device"}`}
                                </p>
                                <p className="text-text-3">
                                    {device.location === null
                                        ? ""
                                        : `${[device.location.city, device.location.country].filter(Boolean).join(", ")}, `}
                                    joined {formatMoment(device.joinedAt)}
                                </p>
                                <p className="text-text-3">Access until {formatMoment(device.accessExpiresAt)}</p>
                            </div>
                            <Button
                                variant="secondary"
                                className="min-h-8 shrink-0 px-3 text-12"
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
        <section aria-label="Confirm disconnection" className="space-y-3 rounded-md bg-white p-4 shadow-module">
            <p className="text-14 font-medium text-foreground">
                {device.current ? `Stop using this ${target} on this device?` : `Disconnect ${deviceName(device)}?`}
            </p>
            <p className="text-13 text-text-3">
                {device.current
                    ? "This device loses access right away. To come back, you need a new link."
                    : "It loses access right away, and links it shared that no one opened stop working."}
            </p>
            {scope === "computer" ? (
                <p className="text-13 text-text-3">Access issued separately for a terminal keeps its own expiry.</p>
            ) : null}
            {disconnection.kind === "failed" ? (
                <p className="text-13 text-destructive">Clayton couldn't confirm the disconnection. Try again.</p>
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
