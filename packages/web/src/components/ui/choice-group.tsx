import { cn } from "../utils/class-names.ts";

/** A labelled set of mutually exclusive options, shown as a segmented control over native radio inputs. */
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
            <legend className="mb-2 text-13 font-medium text-foreground">{legend}</legend>
            <div className="grid auto-cols-fr grid-flow-col gap-0.5 rounded-full bg-fill-2 p-0.5">
                {options.map((option) => (
                    <label
                        key={option.value}
                        className={cn(
                            "flex min-h-8 cursor-pointer items-center justify-center rounded-full px-2 text-center text-13 font-medium transition-colors duration-150 pointer-coarse:min-h-10 has-focus-visible:shadow-[var(--focus-ring-shadow)]",
                            option.value === value
                                ? "bg-white text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                                : "text-text-3 hover:text-foreground",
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
