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
            className="space-y-4"
        >
            <label className="block space-y-2 text-sm">
                <span>{label}</span>
                <input
                    value={draft}
                    onChange={(event) => setDraft(event.currentTarget.value)}
                    maxLength={60}
                    aria-invalid={problem !== null}
                    aria-describedby={problem === null ? undefined : errorId}
                    className="block min-h-11 w-full rounded-lg border border-white/15 bg-zinc-950 px-3 outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                />
            </label>
            {problem === null ? null : (
                <p id={errorId} role="alert" className="text-sm text-red-300">
                    {problem}
                </p>
            )}
            <div className="flex justify-end gap-2">
                <Button variant="secondary" className="min-h-11" onClick={onCancel}>
                    Cancel
                </Button>
                <Button className="min-h-11" onClick={() => onSave(draft)}>
                    Save name
                </Button>
            </div>
        </form>
    );
}
