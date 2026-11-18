import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm-browser.wasm?url";
import type { OrcaSqliteDatabase } from "./orca-vault-runtime.ts";

let sqlite: Promise<SqlJsStatic> | undefined;

export async function openSqliteSnapshot(bytes: Uint8Array) {
    sqlite ??= initSqlJs({ locateFile: () => wasmUrl }).catch((cause: unknown) => {
        sqlite = undefined;
        throw cause;
    });
    const { Database } = await sqlite;
    const db = new Database(bytes);
    try {
        db.run("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
        return { connection: sqliteConnection(db), close: () => db.close() };
    } catch (cause) {
        db.close();
        throw cause;
    }
}

function sqliteConnection(db: Database): OrcaSqliteDatabase {
    function* rows(sql: string, params: SqlValue[]) {
        const statement = db.prepare(sql, params);
        try {
            while (statement.step()) {
                yield statement.getAsObject();
            }
        } finally {
            statement.free();
        }
    }
    return {
        // Orca closes each logical connection. The snapshot owner closes the shared backing database.
        close: () => undefined,
        prepare: (sql) => ({
            all: (...params) => [...rows(sql, params)],
            get: (...params) => {
                const iterator = rows(sql, params);
                try {
                    return iterator.next().value ?? undefined;
                } finally {
                    iterator.return(undefined);
                }
            },
            iterate: (...params) => rows(sql, params),
        }),
    };
}
