import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { type AccessTerm, accessTermSchema, ClaytonError } from "@clayton/client";
import { InvalidArgumentError } from "commander";
import * as v from "valibot";

// Parsing of command-line arguments into the values commands work with, with errors a person can act on.

export function parseTerm(value: string): AccessTerm {
    const parsed = v.safeParse(accessTermSchema, value);
    if (!parsed.success) {
        throw new InvalidArgumentError("Use 1h, 1d, 7d or 30d.");
    }
    return parsed.output;
}

export function parseOrigin(value: string | undefined): string {
    if (value === undefined) {
        throw new ClaytonError("relay_required", "Pass --relay <origin> or set CLAYTON_RELAY.");
    }
    try {
        const url = new URL(value);
        if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.hostname))) {
            throw new ClaytonError("insecure_relay", "The relay must use https:// (http:// only on this machine).");
        }
        return url.origin;
    } catch (cause) {
        if (cause instanceof ClaytonError) {
            throw cause;
        }
        throw new ClaytonError("invalid_relay", `${value} is not a valid URL`, { cause });
    }
}

export async function parseDirectory(value: string): Promise<string> {
    if (!isAbsolute(value)) {
        throw new ClaytonError("invalid_cwd", `--cwd must be an absolute path, not ${value}`);
    }
    const metadata = await stat(value).catch(() => null);
    if (metadata?.isDirectory() !== true) {
        throw new ClaytonError("invalid_cwd", `${value} is not a directory`);
    }
    return value;
}

function isLoopback(hostname: string): boolean {
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}
