declare module "virtual:clayton-orca-sqlite" {
    interface SQLiteDatabase {
        readonly scope: "database";
    }
    interface HermesSchema {
        readonly scope: "schema";
    }
    interface HermesConversation {
        readonly scope: "conversation";
    }
    interface HermesMessageIdentity {
        readonly id: number;
    }
    interface HermesMessageRow {
        readonly id: number;
    }
    export const HERMES_PROFILE_NAME: RegExp;
    export function getHermesHome(): string;
    export function hermesProfileRoot(home: string): string;
    export function listHermesSqliteSessions(args: {
        readonly dbPaths: readonly string[];
        readonly limit: number;
        readonly issues: unknown[];
    }): readonly { readonly file: { readonly path: string; readonly mtimeMs: number } }[];
    export function parseHermesSqliteSession(args: {
        readonly dbPath: string;
        readonly sessionId: string;
        readonly platform: NodeJS.Platform;
    }): { readonly title: string; readonly cwd: string | null } | null;
    export function readOpenCodeDatabase<Result>(args: {
        readonly dbPath: string;
        readonly read: (db: SQLiteDatabase) => Result;
    }): Result;
    export function readHermesSchema(db: SQLiteDatabase, path: string): HermesSchema | null;
    export function readHermesConversation(
        db: SQLiteDatabase,
        schema: HermesSchema,
        id: string,
    ): HermesConversation | null;
    export function readMessageIdentities(
        db: SQLiteDatabase,
        schema: HermesSchema,
        conversation: HermesConversation,
    ): readonly HermesMessageIdentity[];
    export function displayedMessages(rows: readonly HermesMessageIdentity[]): readonly HermesMessageIdentity[];
    export function readMessageBodies(
        db: SQLiteDatabase,
        schema: HermesSchema,
        rows: readonly HermesMessageIdentity[],
        options: {
            readonly full: true;
            readonly tools: true;
            readonly textChars: number;
        },
    ): Iterable<HermesMessageRow>;
    export function hermesChatMessages(row: HermesMessageRow): readonly unknown[];
    export function listOpenCodeSqliteSessions(args: {
        readonly dbPaths: readonly string[];
        readonly limit: number;
        readonly issues: unknown[];
        readonly agent: "zcode";
    }): Promise<readonly { readonly file: { readonly path: string; readonly mtimeMs: number } }[]>;
    export function splitOpenCodeSqliteCandidate(
        path: string,
        provider: "zcode" | "hermes",
    ): { readonly dbPath: string; readonly sessionId: string } | null;
    export function readOpenCodeTranscriptPage(args: {
        readonly dbPath: string;
        readonly sessionId: string;
        readonly limit: number;
        readonly beforeMessageRowId?: number;
        readonly agent: "zcode";
    }): {
        readonly items: readonly { readonly message: unknown }[];
        readonly hasMore: boolean;
        readonly beforeMessageRowId: number | null;
    } | null;
}
