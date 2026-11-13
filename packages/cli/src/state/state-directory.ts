import { isAbsolute, join } from "node:path";
import { ClaytonError } from "@clayton/client";

/**
 * Clayton's local state lives in `$CLAYTON_STATE_DIRECTORY` when it is absolute, otherwise in
 * `$XDG_STATE_HOME/clayton/v1`, falling back to `~/.local/state/clayton/v1`.
 */
export function resolveStateDirectory(environment: NodeJS.ProcessEnv, home: string): string {
    const override = environment["CLAYTON_STATE_DIRECTORY"];
    if (override !== undefined && override.length > 0) {
        if (!isAbsolute(override)) {
            throw new ClaytonError("invalid_state_directory", "CLAYTON_STATE_DIRECTORY must be an absolute path");
        }
        return override;
    }
    const xdg = environment["XDG_STATE_HOME"];
    const base = xdg !== undefined && isAbsolute(xdg) ? xdg : join(home, ".local", "state");
    return join(base, "clayton", "v1");
}
