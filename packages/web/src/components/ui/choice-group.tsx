import { cn } from "../utils/class-names.ts";

/** A labelled set of mutually exclusive options, shown as segmented buttons over native radio inputs. */
export function ChoiceGroup<const T extends string>({
    legend,
    name,
    options,
    value,
    onChange,
}: {
    readonly legend: string;
    readonly name: string;
    readonly options: readonly { readonly value: T; readonly label: string }[];
    readonly value: T;
    readonly onChange: (value: T) => void;
}) {
    return (
        <fieldset>
            <legend className="mb-2 text-sm font-medium text-zinc-100">{legend}</legend>
            <div className="grid auto-cols-fr grid-flow-col gap-1.5">
                {options.map((option) => (
                    <label
                        key={option.value}
                        className={cn(
                            "cursor-pointer rounded-lg border px-2 py-1.5 text-center text-sm has-focus-visible:ring-2 has-focus-visible:ring-emerald-400",
                            option.value === value
                                ? "border-emerald-400 bg-emerald-400/10 text-emerald-200"
                                : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10",
                        )}
                    >
                        <input
                            type="radio"
                            name={name}
                            value={option.value}
                            checked={option.value === value}
                            onChange={() => onChange(option.value)}
                            className="sr-only"
                        />
                        {option.label}
                    </label>
                ))}
            </div>
        </fieldset>
    );
}
