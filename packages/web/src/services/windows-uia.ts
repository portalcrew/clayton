import { ClaytonError, type FileClient } from "@clayton/client";
import * as v from "valibot";
import script from "./windows-uia.ps1?raw";

const fraction = v.pipe(v.number(), v.minValue(0), v.maxValue(1));
const finite = v.pipe(v.number(), v.finite());
const properties = {
    runtimeId: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
    name: v.pipe(v.string(), v.maxLength(160)),
    left: fraction,
    top: fraction,
    width: fraction,
    height: fraction,
};
const elementSchema = v.variant("pattern", [
    v.object({ ...properties, pattern: v.literal("Invoke") }),
    v.object({ ...properties, pattern: v.literal("SelectionItem"), selected: v.boolean() }),
    v.object({ ...properties, pattern: v.literal("ExpandCollapse"), expanded: v.boolean() }),
    v.object({ ...properties, pattern: v.literal("Value"), value: v.pipe(v.string(), v.maxLength(512)) }),
    v.object({ ...properties, pattern: v.literal("Toggle"), checked: v.boolean() }),
    v.object({ ...properties, pattern: v.literal("RangeValue"), value: finite, minimum: finite, maximum: finite }),
]);
const windowsUiaSnapshotSchema = v.object({
    width: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(32768)),
    height: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(32768)),
    windowHandle: v.pipe(v.string(), v.regex(/^\d+$/u), v.maxLength(20)),
    elements: v.pipe(v.array(elementSchema), v.maxLength(80)),
});
export type WindowsUiaSnapshot = v.InferOutput<typeof windowsUiaSnapshotSchema>;
export type WindowsUiaElement = WindowsUiaSnapshot["elements"][number];

export async function readWindowsUia(files: FileClient, signal: AbortSignal): Promise<WindowsUiaSnapshot> {
    const output = await files.runJsonScript(script, null, signal).catch((cause: unknown) => {
        signal.throwIfAborted();
        if (cause instanceof ClaytonError && cause.code === "script_failed") {
            throw new ClaytonError(
                "windows_uia_unavailable",
                "Screen controls need an active window on one Windows display.",
                { cause },
            );
        }
        throw cause;
    });
    const result = v.safeParse(windowsUiaSnapshotSchema, output);
    if (!result.success) {
        throw new ClaytonError("windows_uia_invalid", "Windows returned invalid screen controls.");
    }
    return result.output;
}

type WindowsUiaTarget = {
    readonly windowHandle: string;
    readonly runtimeId: string;
    readonly name: string;
};

type WindowsUiaControlAction = WindowsUiaTarget &
    (
        | { readonly pattern: "Invoke" | "SelectionItem" | "ExpandCollapse" }
        | { readonly pattern: "Value"; readonly value: string }
        | { readonly pattern: "RangeValue"; readonly value: number }
        | { readonly pattern: "Toggle"; readonly value: boolean }
    );

type ScreenPoint = { readonly windowHandle: string; readonly x: number; readonly y: number };

export type WindowsUiaAction =
    | WindowsUiaControlAction
    | (ScreenPoint & { readonly pattern: "Tap" })
    | (ScreenPoint & { readonly pattern: "Scroll"; readonly axis: "x" | "y"; readonly forward: boolean });

export async function applyWindowsUia(files: FileClient, action: WindowsUiaAction, signal: AbortSignal) {
    const result = v.safeParse(v.object({ applied: v.boolean() }), await files.runJsonScript(script, action, signal));
    if (!result.success || (!result.output.applied && "runtimeId" in action)) {
        throw new ClaytonError("windows_uia_target_changed", "The control changed on the host. Try again.");
    }
    return result.output.applied;
}
