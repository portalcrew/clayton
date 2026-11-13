import { drizzle } from "drizzle-orm/durable-sqlite";
import * as schema from "../schema/terminal-relay-do/index.ts";
import { migrateTerminalRelayStorage } from "./migrations.ts";

export type RelayDatabase = ReturnType<typeof openRelayDatabase>;

/** Native SQLite for the owning Computer, migrated to the committed schema before first use. */
export function openRelayDatabase(storage: DurableObjectStorage) {
    migrateTerminalRelayStorage(storage);
    return drizzle(storage, { schema });
}
