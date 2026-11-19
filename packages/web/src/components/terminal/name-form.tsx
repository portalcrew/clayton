import { useId, useState } from "react";
import { Button } from "../ui/button.tsx";

export function NameForm({
    label,
    name,
    problem,
    onSave,
    onCancel,
}: {
    readonly label: string;
    readonly name: string;
    readonly problem: string | null;
    readonly onSave: (name: string) => void;
    readonly onCancel: () => void;
}) {
    const errorId = useId();
    const [draft, setDraft] = useState(name);
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                onSave(draft);
            }}
            className="space-y-5"
        >
            <label className="block space-y-2">
                <span className="text-13 font-medium text-foreground">{label}</span>
                <input
                    value={draft}
                    onChange={(event) => setDraft(event.currentTarget.value)}
                    maxLength={60}
                    aria-invalid={problem !== null}
                    aria-describedby={problem === null ? undefined : errorId}
                    className="block min-h-10 w-full rounded-sm border border-border bg-white px-3 text-base text-foreground outline-none transition-colors duration-150 hover:border-text-4 aria-invalid:border-destructive sm:text-14 pointer-coarse:min-h-11"
                />
            </label>
            {problem === null ? null : (
                <p id={errorId} role="alert" className="text-13 text-destructive">
                    {problem}
                </p>
            )}
            <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={onCancel}>
                    Cancel
                </Button>
                <Button onClick={() => onSave(draft)}>Save name</Button>
            </div>
        </form>
    );
}
