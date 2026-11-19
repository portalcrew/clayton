import { Link } from "@tanstack/react-router";
import { Check, ChevronDown, Monitor, MonitorSmartphone, Pencil, Plus } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { ReactNode } from "react";
import type { RememberedComputer } from "../../services/device-access-storage.ts";

const item =
    "flex min-h-9 cursor-default items-center gap-2 rounded-[12px] px-3 py-2 text-13 font-medium text-text-2 outline-none transition-colors duration-150 data-highlighted:bg-fill-2 data-highlighted:text-foreground data-disabled:text-text-3 pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0";

/** The current computer, remembered destinations and secondary connection actions share one keyboard-accessible menu. */
export function ComputerMenu({
    computerId,
    name,
    computers,
    status,
    terminalTitle,
    destination = "/terminal/$computerId",
    compact = false,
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
    readonly compact?: boolean;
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
                className={
                    compact
                        ? "flex size-11 shrink-0 items-center justify-center rounded-full outline-none transition-colors duration-150 hover:bg-fill-2 data-[state=open]:bg-fill-2"
                        : "flex min-h-11 min-w-0 max-w-full items-center gap-2.5 rounded-[16px] py-1 pr-2.5 pl-2 text-left outline-none transition-colors duration-150 hover:bg-fill-2 data-[state=open]:bg-fill-2"
                }
            >
                <span
                    className={
                        compact
                            ? "flex size-8 shrink-0 items-center justify-center text-text-2 [&_svg]:size-4"
                            : "flex size-8 shrink-0 items-center justify-center rounded-full border-[1px] border-white bg-white text-text-2 shadow-[0_1px_3px_rgba(23,30,36,0.08)] [&_svg]:size-4"
                    }
                >
                    <Monitor aria-hidden="true" />
                </span>
                {compact ? null : (
                    <>
                        <span className="min-w-0 flex-1">
                            <span className="block truncate text-14 font-semibold text-foreground">{name}</span>
                            <span className="flex min-w-0 items-center gap-3">
                                {status}
                                {terminalTitle === null ? null : (
                                    <span
                                        title={terminalTitle}
                                        className="hidden min-w-0 truncate text-12 text-text-3 md:block"
                                    >
                                        {terminalTitle}
                                    </span>
                                )}
                            </span>
                        </span>
                        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-text-3" />
                    </>
                )}
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
                <DropdownMenu.Content
                    align={compact ? "end" : "start"}
                    sideOffset={6}
                    className="z-50 max-h-[70dvh] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-overlay border-[1px] border-white bg-background p-1.5 text-foreground shadow-floating motion-safe:animate-fade-in"
                >
                    <DropdownMenu.Label className="px-3 pt-2 pb-1 text-12 text-text-3">
                        Your computers
                    </DropdownMenu.Label>
                    {computers.map((computer) =>
                        computer.computerId === computerId ? (
                            <DropdownMenu.Item key={computer.computerId} disabled className={item}>
                                <Check aria-hidden="true" />
                                <span className="min-w-0 truncate">{computer.name}</span>
                                <span className="ml-auto text-12 font-normal">Current</span>
                            </DropdownMenu.Item>
                        ) : (
                            <DropdownMenu.Item asChild key={computer.computerId} className={item}>
                                <Link to={destination} params={{ computerId: computer.computerId }}>
                                    <Monitor aria-hidden="true" />
                                    <span className="truncate">{computer.name}</span>
                                </Link>
                            </DropdownMenu.Item>
                        ),
                    )}
                    {computers.some((computer) => computer.computerId === computerId) ? (
                        <>
                            <DropdownMenu.Separator className="mx-3 my-1 h-[0.5px] bg-black/[0.06]" />
                            <DropdownMenu.Item onSelect={onRename} className={item}>
                                <Pencil aria-hidden="true" />
                                Rename this computer
                            </DropdownMenu.Item>
                        </>
                    ) : null}
                    {onDevices === null ? null : (
                        <DropdownMenu.Item onSelect={onDevices} className={item}>
                            <MonitorSmartphone aria-hidden="true" />
                            Devices with access
                        </DropdownMenu.Item>
                    )}
                    <DropdownMenu.Separator className="mx-3 my-1 h-[0.5px] bg-black/[0.06]" />
                    <DropdownMenu.Item asChild className={item}>
                        <Link to="/setup">
                            <Plus aria-hidden="true" />
                            Connect another computer
                        </Link>
                    </DropdownMenu.Item>
                </DropdownMenu.Content>
            </DropdownMenu.Portal>
        </DropdownMenu.Root>
    );
}
