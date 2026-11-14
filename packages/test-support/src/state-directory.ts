import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A private, empty Clayton state directory that `await using` removes when the scenario ends. */
export interface StateDirectory extends AsyncDisposable {
    readonly path: string;
}

export async function temporaryStateDirectory(): Promise<StateDirectory> {
    const path = await mkdtemp(join(tmpdir(), "clayton-state-"));
    return { path, [Symbol.asyncDispose]: () => rm(path, { recursive: true, force: true }) };
}
