import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { type FileRequest, fileRequestSchema, type SqliteRows, type SqliteSelect } from "@clayton/client";
import { safeParse } from "valibot";

function select(request: Extract<FileRequest, { operation: "sqlite-select" }>): SqliteRows {
    const sqlite: typeof import("node:sqlite") = createRequire(import.meta.url)("node:sqlite");
    const database = new sqlite.DatabaseSync(request.path, { readOnly: true, allowExtension: false });
    try {
        database.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
        return readRows(database, request.query);
    } finally {
        database.close();
    }
}

function readRows(database: DatabaseSync, query: SqliteSelect): SqliteRows {
    const { table, columns, filters, order, offset, limit } = query;
    // The protocol validates each identifier; bind every value and select exclusively from ordinary tables.
    if (
        database.prepare("SELECT 1 FROM pragma_table_list(?) WHERE schema='main' AND type='table'").get(table) ===
        undefined
    ) {
        throw new Error("SQLite table is unavailable");
    }
    const quote = (identifier: string) => `"${identifier}"`;
    const terms = filters.map((filter) => {
        const column = quote(filter.column);
        if ("values" in filter) {
            return `${column} IN (${filter.values.map(() => "?").join(",")})`;
        }
        return column + (filter.compare === "before" ? " < ?" : " IS ?");
    });
    const where = terms.length === 0 ? "" : ` WHERE ${terms.join(" AND ")}`;
    const bindings = filters.flatMap((filter) => ("values" in filter ? filter.values : [filter.value]));
    const sort =
        order === undefined ? "" : ` ORDER BY ${quote(order.column)}${order.direction === "asc" ? " ASC" : " DESC"}`;
    const projection = columns.map((name) => {
        const column = quote(name);
        if (!query.omitLargeText?.includes(name)) {
            return column;
        }
        // Omit before transfer so an oversized cell cannot prevent the page from advancing.
        return `CASE WHEN length(CAST(${column} AS BLOB)) > 40960 THEN NULL ELSE ${column} END AS ${column}`;
    });
    const statement = database.prepare(
        `SELECT ${projection.join(",")} FROM main.${quote(table)}${where}${sort} LIMIT ? OFFSET ?`,
    );
    const rows: SqliteRows["rows"] = [];
    let bytes = 0;
    for (const result of statement.iterate(...bindings, limit + 1, offset)) {
        const row = columns.map((column) => {
            const value = result[column];
            if (value === null || typeof value === "number" || typeof value === "string") {
                return value;
            }
            throw new Error("Unsupported SQLite value");
        });
        bytes += Buffer.byteLength(JSON.stringify(row));
        if (rows.length >= limit || bytes > 96 * 1024) {
            if (rows.length === 0) {
                throw new Error("SQLite row exceeds the response size limit");
            }
            return { kind: "sqlite-rows", rows, hasMore: true };
        }
        rows.push(row);
    }
    return { kind: "sqlite-rows", rows, hasMore: false };
}

const request = safeParse(fileRequestSchema, workerData);
if (request.success && request.output.operation === "sqlite-select") {
    parentPort?.postMessage(select(request.output));
}
