import { useStore } from "zustand";
import { NameForm } from "../../components/terminal/name-form.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import {
    type ComputerNavigationStore,
    currentComputerName,
} from "../../view-models/terminal/computer-navigation-store.ts";

export function RenameComputerDialog({ navigation }: { readonly navigation: ComputerNavigationStore }) {
    const computer = useStore(navigation);
    if (computer.phase.kind !== "renaming") {
        return null;
    }
    return (
        <Dialog
            title="Name this computer"
            description="This name is saved only in this browser. It does not change access to the computer."
            onClose={computer.cancelRename}
        >
            <NameForm
                label="Computer name"
                name={currentComputerName(computer)}
                problem={computer.phase.problem}
                onSave={computer.saveName}
                onCancel={computer.cancelRename}
            />
        </Dialog>
    );
}
