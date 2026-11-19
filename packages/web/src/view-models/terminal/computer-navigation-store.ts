import { ClaytonError } from "@clayton/client";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { RememberedComputer } from "../../services/device-access-storage.ts";
import type { ClaytonApplication } from "../clayton-application.ts";

interface NavigationState {
    readonly computerId: string;
    readonly computers: readonly RememberedComputer[];
    readonly phase: { readonly kind: "browsing" } | { readonly kind: "renaming"; readonly problem: string | null };
    readonly refresh: () => void;
    readonly startRename: () => void;
    readonly cancelRename: () => void;
    readonly saveName: (name: string) => void;
}
export type ComputerNavigationStore = StoreApi<NavigationState>;

/** Browser-local names help identify computers. They never change access or the Computer's identity. */
export function createComputerNavigationStore(
    application: ClaytonApplication,
    computerId: string,
    listComputers = application.deviceAccess.computers,
): ComputerNavigationStore {
    return createStore<NavigationState>()((set, get) => ({
        computerId,
        computers: [],
        phase: { kind: "browsing" },
        refresh: () => {
            const computers = listComputers(Date.now());
            set({ computers });
        },
        startRename: () => set({ phase: { kind: "renaming", problem: null } }),
        cancelRename: () => set({ phase: { kind: "browsing" } }),
        saveName: (name) => {
            if (get().phase.kind !== "renaming") {
                return;
            }
            try {
                application.deviceAccess.rename(computerId, name);
                get().refresh();
                set({ phase: { kind: "browsing" } });
            } catch (error) {
                set({
                    phase: {
                        kind: "renaming",
                        problem:
                            error instanceof ClaytonError && error.code === "invalid_computer_name"
                                ? error.message
                                : "This browser could not save the name. Try again.",
                    },
                });
            }
        },
    }));
}

/** Derives the selected label from the same list the menu renders. */
export function currentComputerName(state: Pick<NavigationState, "computerId" | "computers">): string {
    return (
        state.computers.find((computer) => computer.computerId === state.computerId)?.name ??
        `Computer ${state.computerId.slice(0, 6)}`
    );
}
