import { isAbsolute, join } from "node:path";
import { ClaytonError } from "@clayton/client";

/**
 * Clayton's local state lives in `$CLAYTON_STATE_DIRECTORY` when it is absolute. Otherwise it follows the platform's
 * per-user convention: `%LOCALAPPDATA%\Clayton\v1` on Windows, `~/Library/Application Support/Clayton/v1` on macOS, and `$XDG_STATE_HOME/clayton/v1` (falling back to
 * `~/.local/state/clayton/v1`) on Linux.
 */
export function resolveStateDirectory(environment: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform): string {
    const override = environment["CLAYTON_STATE_DIRECTORY"];
    if (override !== undefined && override.length > 0) {
        if (!isAbsolute(override)) {
            throw new ClaytonError("invalid_state_directory", "CLAYTON_STATE_DIRECTORY must be an absolute path");
        }
        return override;
    }
    if (platform === "win32") {
        const localAppData = environment["LOCALAPPDATA"];
        const base =
            localAppData !== undefined && isAbsolute(localAppData) ? localAppData : join(home, "AppData", "Local");
        return join(base, "Clayton", "v1");
    }
    if (platform === "darwin") {
        return join(home, "Library", "Application Support", "Clayton", "v1");
    }
    const xdg = environment["XDG_STATE_HOME"];
    const base = xdg !== undefined && isAbsolute(xdg) ? xdg : join(home, ".local", "state");
    return join(base, "clayton", "v1");
}
