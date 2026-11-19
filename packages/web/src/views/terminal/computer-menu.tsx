import { Link } from "@tanstack/react-router";
import { Check, ChevronDown, Monitor, MonitorSmartphone, Pencil, Plus } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { ReactNode } from "react";
import type { RememberedComputer } from "../../services/device-access-storage.ts";

const item =
    "flex min-h-11 cursor-default items-center gap-2 rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-white/10 data-disabled:text-zinc-400";

/** The current computer, remembered destinations and secondary connection actions share one keyboard-accessible menu. */
export function ComputerMenu({
    computerId,
    name,
    computers,
    status,
    terminalTitle,
    destination = "/terminal/$computerId",
    onRefresh,
    onRename,
    onDevices,
}: {
    readonly computerId: string;
    readonly name: string;
    readonly computers: readonly RememberedComputer[];
    readonly status: ReactNode;
    readonly destination?: "/terminal/$computerId" | "/computer/$computerId";
    readonly terminalTitle: string | null;
    readonly onRefresh: () => void;
    readonly onRename: () => void;
    readonly onDevices: (() => void) | null;
}) {
    return (
        <DropdownMenu.Root
            onOpenChange={(open) => {
                if (open) {
                    onRefresh();
                }
            }}
        >
            <DropdownMenu.Trigger
                aria-label={`Switch computer, ${name}`}
                className="flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-lg px-2 text-left outline-none hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
                <Monitor aria-hidden="true" className="size-4 shrink-0 text-zinc-400" />
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-zinc-100">{name}</span>
                    <span className="flex min-w-0 items-center gap-3">
                        {status}
                        {terminalTitle === null ? null : (
                            <span
                                title={terminalTitle}
                                className="hidden min-w-0 truncate text-xs text-zinc-500 md:block"
                            >
                                {terminalTitle}
                            </span>
                        )}
                    </span>
                </span>
                <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-zinc-400" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
                <DropdownMenu.Content
                    align="start"
                    sideOffset={6}
                    className="z-50 max-h-[70dvh] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-white/10 bg-zinc-900 p-1.5 text-zinc-200 shadow-xl"
                >
                    <DropdownMenu.Label className="px-3 py-2 text-xs text-zinc-500">Your computers</DropdownMenu.Label>
                    {computers.map((computer) =>
                        computer.computerId === computerId ? (
                            <DropdownMenu.Item key={computer.computerId} disabled className={item}>
                                <Check aria-hidden="true" className="size-4 shrink-0" />
                                <span className="min-w-0 truncate">{computer.name}</span>
                                <span className="ml-auto text-xs">Current</span>
                            </DropdownMenu.Item>
                        ) : (
                            <DropdownMenu.Item asChild key={computer.computerId} className={item}>
                                <Link to={destination} params={{ computerId: computer.computerId }}>
                                    <Monitor aria-hidden="true" className="size-4 shrink-0" />
                                    <span className="truncate">{computer.name}</span>
                                </Link>
                            </DropdownMenu.Item>
                        ),
                    )}
                    {computers.some((computer) => computer.computerId === computerId) ? (
                        <>
                            <DropdownMenu.Separator className="my-1 h-px bg-white/10" />
                            <DropdownMenu.Item onSelect={onRename} className={item}>
                                <Pencil aria-hidden="true" className="size-4" />
                                Rename this computer
                            </DropdownMenu.Item>
                        </>
                    ) : null}
                    {onDevices === null ? null : (
                        <DropdownMenu.Item onSelect={onDevices} className={item}>
                            <MonitorSmartphone aria-hidden="true" className="size-4" />
                            Devices with access
                        </DropdownMenu.Item>
                    )}
                    <DropdownMenu.Separator className="my-1 h-px bg-white/10" />
                    <DropdownMenu.Item asChild className={item}>
                        <Link to="/setup">
                            <Plus aria-hidden="true" className="size-4" />
                            Connect another computer
                        </Link>
                    </DropdownMenu.Item>
                </DropdownMenu.Content>
            </DropdownMenu.Portal>
        </DropdownMenu.Root>
    );
}
