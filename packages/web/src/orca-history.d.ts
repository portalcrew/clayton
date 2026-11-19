declare module "virtual:clayton-orca-history" {
    export type DecodedSessionBlock =
        | { readonly kind: "text" | "reasoning"; readonly text: string }
        | { readonly kind: "tool_call"; readonly name: string | null; readonly argument: string | null }
        | { readonly kind: "tool_result"; readonly textParts: Iterable<string> };

    export function decodeSessionMessage(
        role: "user" | "assistant",
        content: unknown,
        timestamp: string | null,
        options?: { readonly includeTools?: boolean },
    ): { readonly role: "user" | "assistant"; readonly blocks: readonly DecodedSessionBlock[] };

    type NativeChatMessage = import("./view-models/computer/orca/transcript-record.ts").NativeChatMessage;
    export interface OpenCodePartRow {
        readonly message_id: string;
        readonly time_updated: number;
        readonly data: string | null;
    }

    export function opencodeMessages(
        message: Pick<NativeChatMessage, "id" | "role" | "timestamp">,
        parts: readonly OpenCodePartRow[],
    ): readonly NativeChatMessage[];

    export function decodeOpenCode2TranscriptRow(
        row: {
            readonly id: string;
            readonly cursor: number;
            readonly type: string;
            readonly time_created: number;
            readonly time_updated: number;
            readonly data: string | null;
        },
        record: Record<string, unknown> | null,
    ): readonly { readonly message: NativeChatMessage }[];

    export function decodeGrokTranscriptLine(line: string, id: string): NativeChatMessage | null;
    export function decodeClaudeTranscriptLine(line: string, id: string): NativeChatMessage | null;
    export function decodeCodexTranscriptLine(
        line: string,
        id: string,
        options?: { readonly historyImport: true },
    ): NativeChatMessage | null;
    export function decodeOmpTranscriptLine(line: string, id: string): NativeChatMessage | null;

    export interface OmpTranscriptTitle {
        readonly title: string;
        readonly source: "user" | "auto";
        readonly updatedAt: number | null;
    }
    export function foldOmpTranscriptTitle(
        current: OmpTranscriptTitle | null,
        record: Record<string, unknown>,
    ): OmpTranscriptTitle | null;
    export function nativeChatRowTurnKeys<Row extends { readonly id: string; readonly role: string }>(
        messages: readonly Row[],
        turnKeysByItemId: ReadonlyMap<string, string> | null,
        opensTurn: (message: Row) => boolean,
    ): (string | undefined)[];
    export function routeNativeChatHref(href: string | undefined):
        | { readonly kind: "web"; readonly url: string }
        | {
              readonly kind: "file";
              readonly pathText: string;
              readonly line: number | null;
              readonly pathKind?: "literal";
          }
        | { readonly kind: "none" };
}

declare module "virtual:clayton-orca-vault" {
    export type OrcaFileAgent =
        | "antigravity"
        | "cline"
        | "copilot"
        | "devin"
        | "gemini"
        | "jcode"
        | "kimi"
        | "kiro"
        | "muse"
        | "rovo";

    export interface OrcaDiscoverySource {
        readonly extensions: readonly string[];
        readonly rootDirs: (
            options: {
                readonly claudeProfileProjectsDirs: readonly string[];
                readonly claudeProjectsDir?: string | undefined;
            },
            wslHomes: readonly string[],
        ) => readonly string[];
    }

    export interface OrcaVaultSession {
        readonly sessionId: string;
        readonly filePath: string;
        readonly title: string;
        readonly cwd: string | null;
    }

    interface OrcaFileTimestamp {
        readonly path: string;
        readonly mtimeMs: number;
        readonly modifiedAt: string;
    }
    export interface OrcaMessageSink {
        readonly active: boolean;
        readonly push: (event: { readonly role: "user" | "assistant" | "tool"; readonly text: string }) => void;
        readonly reset: () => void;
    }

    type SQLiteDatabase = import("./services/orca-vault-runtime.ts").OrcaSqliteDatabase;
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

    export function createOrcaVault(host: import("./services/orca-vault-runtime.ts").OrcaFileHost): Promise<{
        readonly HERMES_PROFILE_NAME: RegExp;
        readonly listHermesSqliteSessions: (args: {
            readonly dbPaths: readonly string[];
            readonly limit: number;
            readonly issues: unknown[];
        }) => readonly { readonly file: { readonly path: string; readonly mtimeMs: number } }[];
        readonly parseHermesSqliteSession: (args: {
            readonly dbPath: string;
            readonly sessionId: string;
            readonly platform: import("./services/orca-vault-runtime.ts").OrcaFileHost["platform"];
        }) => { readonly title: string; readonly cwd: string | null } | null;
        readonly readHermesSchema: (db: SQLiteDatabase, path: string) => HermesSchema | null;
        readonly readHermesConversation: (
            db: SQLiteDatabase,
            schema: HermesSchema,
            id: string,
        ) => HermesConversation | null;
        readonly readMessageIdentities: (
            db: SQLiteDatabase,
            schema: HermesSchema,
            conversation: HermesConversation,
        ) => readonly HermesMessageIdentity[];
        readonly displayedMessages: (rows: readonly HermesMessageIdentity[]) => readonly HermesMessageIdentity[];
        readonly readMessageBodies: (
            db: SQLiteDatabase,
            schema: HermesSchema,
            rows: readonly HermesMessageIdentity[],
            options: {
                readonly full: true;
                readonly tools: true;
                readonly textChars: number;
            },
        ) => Iterable<HermesMessageRow>;
        readonly hermesChatMessages: (row: HermesMessageRow) => readonly unknown[];
        readonly listOpenCodeSqliteSessions: (args: {
            readonly dbPaths: readonly string[];
            readonly limit: number;
            readonly issues: unknown[];
            readonly agent: "zcode";
        }) => Promise<readonly { readonly file: { readonly path: string; readonly mtimeMs: number } }[]>;
        readonly splitOpenCodeSqliteCandidate: (
            path: string,
            provider: "zcode" | "hermes",
        ) => { readonly dbPath: string; readonly sessionId: string } | null;
        readonly readOpenCodeTranscriptPage: (args: {
            readonly dbPath: string;
            readonly sessionId: string;
            readonly limit: number;
            readonly beforeMessageRowId?: number;
            readonly agent: "zcode";
        }) => {
            readonly items: readonly { readonly message: unknown }[];
            readonly hasMore: boolean;
            readonly beforeMessageRowId: number | null;
        } | null;
        readonly AI_VAULT_AGENT_SOURCES: Readonly<Record<string, OrcaDiscoverySource | undefined>>;
        readonly isDiscoverableSessionFile: (source: OrcaDiscoverySource, root: string, file: string) => boolean;
        readonly aiVaultSessionLogFilePath: (session: {
            readonly agent: OrcaFileAgent;
            readonly filePath: string;
        }) => string | null;
        readonly ANTIGRAVITY_ACP_HOME: string;
        readonly ANTIGRAVITY_HISTORY_ROOTS: readonly string[];
        readonly ANTIGRAVITY_INDEX_MAX_BYTES: number;
        readonly antigravityHistoryPathForBrainDir: (path: string) => string;
        readonly isAntigravityTranscriptPath: (path: string) => boolean;
        readonly streamSessionLines: (path: string, signal: AbortSignal) => AsyncIterable<string>;
        readonly createAntigravitySessionResumeState: (
            file: OrcaFileTimestamp,
            messages: OrcaMessageSink,
        ) => {
            readonly consumeLine: (line: string) => void;
            readonly finalize: (
                platform: import("./services/orca-vault-runtime.ts").OrcaFileHost["platform"],
            ) => OrcaVaultSession | null;
        };
        readonly createAntigravityWorkspaceResolver: (read: (path: string) => Promise<string | null>) => {
            readonly enrich: (session: OrcaVaultSession, path: string) => Promise<OrcaVaultSession>;
        };
        readonly devinSessionsDbPath: (transcriptPath: string) => string;
        readonly dedupeScannedSessions: (sessions: readonly OrcaVaultSession[]) => readonly OrcaVaultSession[];
        readonly sessionSortTime: (session: OrcaVaultSession) => number;
        readonly mergeCursorChatMeta: (
            session: OrcaVaultSession,
            metadata: {
                readonly title: string | null;
                readonly cwd: string | null;
                readonly createdAt: string | null;
                readonly updatedAt: string | null;
            },
            platform: import("./services/orca-vault-runtime.ts").OrcaFileHost["platform"],
        ) => OrcaVaultSession;
        readonly clearKimiSessionIndexCache: () => void;
        readonly kimiSessionIndexPathFromStatePath: (path: string) => string;
        readonly parseJsonObject: (content: string) => Record<string, unknown> | null;
        readonly listedKiroMetadata: (content: string) => Record<string, unknown> | null;
        readonly parseAgentSessionFile: (
            candidate: {
                readonly agent: OrcaFileAgent;
                readonly file: OrcaFileTimestamp;
                readonly codexHome: null;
            },
            platform: import("./services/orca-vault-runtime.ts").OrcaFileHost["platform"],
            messages: OrcaMessageSink,
            signal: AbortSignal,
        ) => Promise<OrcaVaultSession | null>;
    }>;
}

declare module "virtual:clayton-orca-markdown" {
    import type { Context, JSX, ReactNode } from "react";
    import type { Components, Options } from "react-markdown";
    import type { Processor } from "unified";

    type ViewportRef = import("react").RefObject<HTMLElement | null>;
    type ViewportScroll = import("react").UIEventHandler<HTMLElement>;
    type ReaderGesture =
        | { readonly kind: "wheel"; readonly deltaY: number; readonly zoom: boolean }
        | { readonly kind: "touch-drag" | "scrollbar-press" | "content-press" }
        | { readonly kind: "key"; readonly key: string; readonly shift?: boolean };
    export function useNativeChatTranscriptScroll(options: {
        readonly scrollRef: ViewportRef;
        readonly contentRef: ViewportRef;
        readonly itemCount: number;
        readonly isWorking: boolean;
        readonly showsTailRow: boolean;
        readonly isVisible: boolean;
        readonly alignToViewportTop: (target: HTMLElement) => void;
        readonly isAlignPending: () => boolean;
        readonly scrollToEnd: () => void;
        readonly restoreScrollOffset: (offset: number) => void;
        readonly consumeProgrammaticScroll: (event: Event) => boolean;
        readonly reconcileReaderScroll: (takingOver: boolean) => void;
    }): {
        readonly showJump: boolean;
        readonly onScroll: ViewportScroll;
        readonly scrollToBottom: () => void;
        readonly recordReaderScroll: () => void;
        readonly scrollMessageToTop: (target: HTMLElement) => void;
        readonly readerLeavesEnd: () => void;
        readonly forwardedGesture: (gesture: ReaderGesture) => void;
    };
    export function useNativeChatReaderScrollInput(
        scrollRef: ViewportRef,
        options: {
            readonly onReaderScroll: () => void;
            readonly onTakeScroll: () => void;
            readonly onLeaveEnd: () => void;
            readonly onScrollGesture: (gesture: ReaderGesture) => void;
            readonly onReaderAct: () => void;
        },
    ): {
        readonly scrollerProps: Pick<
            import("react").HTMLAttributes<HTMLElement>,
            "onWheel" | "onTouchMove" | "onKeyDown" | "onPointerDown" | "tabIndex" | "role"
        >;
    };
    export function useNativeChatTranscriptWindow(options: {
        readonly scrollRef: ViewportRef;
        readonly slots: readonly {
            readonly kind: "message";
            readonly message: { readonly id: string };
            readonly estimatedHeight: number;
        }[];
        readonly isVisible: boolean;
        readonly revealIndex: number;
    }): Pick<
        Parameters<typeof useNativeChatTranscriptScroll>[0],
        | "alignToViewportTop"
        | "isAlignPending"
        | "scrollToEnd"
        | "restoreScrollOffset"
        | "consumeProgrammaticScroll"
        | "reconcileReaderScroll"
    > & {
        readonly cancelAlign: () => void;
        readonly releaseEndPin: () => void;
        readonly virtualItems: readonly import("@tanstack/react-virtual").VirtualItem[];
        readonly totalSize: number;
        readonly scrollMargin: number;
        readonly sizerRef: (node: HTMLDivElement | null) => void;
        readonly measureRow: (node: HTMLElement | null) => void;
    };
    export type NativeChatOlderPageResult = "applied" | "exhausted" | "unchanged" | "failed" | "superseded";

    interface NativeChatOlderHistoryAutoload {
        readonly sentinelRef: (node: HTMLElement | null) => void;
        readonly isAutoLoadEnabled: boolean;
        readonly loadEarlierManually: () => void;
    }

    export function useNativeChatOlderHistoryAutoload(options: {
        readonly scrollRef: ViewportRef;
        readonly historyKey: string;
        readonly autoLoad?: boolean;
        readonly isVisible: boolean;
        readonly hasMore: boolean;
        readonly loadingEarlier: boolean;
        readonly loadEarlier: () => Promise<NativeChatOlderPageResult>;
        readonly onManualLoad?: () => void;
    }): NativeChatOlderHistoryAutoload;

    export function NativeChatOlderHistoryRow(props: {
        readonly olderHistory: NativeChatOlderHistoryAutoload;
        readonly loadingEarlier: boolean;
    }): JSX.Element;

    export function NativeChatJumpToLatest(props: {
        readonly visible: boolean;
        readonly onJump: () => void;
    }): JSX.Element;

    export function CommentMarkdown(props: {
        readonly content: string;
        readonly math?: boolean;
        readonly className?: string;
        readonly variant?: "document" | "compact";
        readonly keepMermaidSourceWhilePending?: boolean;
        readonly renderCodeBlock?: (props: {
            readonly children?: ReactNode;
            readonly language?: string;
        }) => JSX.Element;
        readonly unknownHtmlAsText?: boolean;
        readonly singleTildeStrikethrough?: boolean;
        readonly extension?: {
            readonly remarkPlugins: NonNullable<Options["remarkPlugins"]>;
            readonly components: Components;
            readonly sanitizeAttributes: Record<string, readonly string[]>;
        };
    }): JSX.Element;

    type NativeChatBlock = import("./view-models/computer/orca/transcript-record.ts").NativeChatBlock;
    type NativeChatMessage = import("./view-models/computer/orca/transcript-record.ts").NativeChatMessage;
    export interface NativeChatSavedSlot {
        readonly kind: "message";
        readonly message: NativeChatMessage;
        readonly workRun?: readonly NativeChatMessage[];
        readonly endsResponse?: boolean | undefined;
        readonly actionsHang?: boolean;
        readonly turnDiff: NativeChatTurnDiff | undefined;
        readonly drawsMessage: boolean;
    }

    export function buildNativeChatTranscriptSlots(input: {
        readonly messages: readonly NativeChatMessage[];
        readonly turnKeys: readonly (string | undefined)[];
        readonly liveTurnKey: undefined;
        readonly receipts: ReadonlyMap<never, never>;
        readonly turnStatuses: { readonly active: null; readonly completedByTurn: Readonly<Record<string, never>> };
        readonly turnDiffs: ReadonlyMap<string, NativeChatTurnDiff>;
        readonly expandedTurnKeys: ReadonlySet<never>;
        readonly isWorking: false;
        readonly lifecycleWorking: false;
    }): readonly (NativeChatSavedSlot | { readonly kind: "subagent" })[];
    export function NativeChatToolRun(props: {
        readonly blocks: readonly NativeChatBlock[];
        readonly asides?:
            | {
                  readonly before: ReadonlyMap<NativeChatBlock, readonly JSX.Element[]>;
                  readonly after: readonly JSX.Element[];
              }
            | undefined;
        readonly disclosureId: string;
        readonly followsProse: boolean;
        readonly activeTurnIsWorking: false;
        readonly expandSignal: false;
    }): JSX.Element | null;
    type ToolResult = Extract<NativeChatBlock, { readonly type: "tool-result" }>;
    export function pairNativeChatToolResults(blocks: readonly NativeChatBlock[]): {
        readonly resultByCall: ReadonlyMap<
            import("./view-models/computer/orca/transcript-record.ts").NativeChatToolCallBlock,
            ToolResult
        >;
        readonly pairedResults: ReadonlySet<NativeChatBlock>;
    };
    export function NativeChatToolLine(props: {
        readonly block: NativeChatBlock;
        readonly result?: ToolResult | undefined;
        readonly disclosureKey?: string | undefined;
    }): JSX.Element | null;

    export interface NativeChatSavedRowContext {
        readonly agentName: string;
        readonly expandSignal: false;
        readonly revealedDiff: null;
        readonly taskListPredecessors: ReadonlyMap<never, never>;
        readonly expandedTurnIds: ReadonlySet<never>;
        readonly onScrollMessageToTop: (element: HTMLElement) => void;
    }

    export function NativeChatTranscriptRow(props: {
        readonly slot: NativeChatSavedSlot;
        readonly context: NativeChatSavedRowContext;
    }): JSX.Element | null;

    interface NativeChatDisclosureStore {
        readonly read: (key: string) => boolean | undefined;
        readonly write: (key: string, open: boolean) => void;
    }
    export const NativeChatDisclosureContext: Context<NativeChatDisclosureStore | null>;
    export function useNativeChatDisclosures(): NativeChatDisclosureStore;
    export function useNativeChatDisclosure(
        key: string,
        initialOpen: boolean,
    ): {
        readonly open: boolean;
        readonly setOpen: (open: boolean) => void;
    };
    export function formatToolInput(input: unknown): string;
    export function normalizeToolInput(input: unknown): unknown;
    export interface NativeChatDiffLine {
        readonly kind: "add" | "del" | "context" | "meta";
        readonly text: string;
    }

    export interface NativeChatEditFile {
        readonly path: string;
        readonly lines: readonly {
            readonly kind: "add" | "del" | "context" | "gap";
            readonly text: string;
        }[];
        readonly added: number;
        readonly removed: number;
    }

    export function diffFromText(text: string): readonly NativeChatDiffLine[] | null;
    interface NativeChatTurnDiff {
        readonly files: readonly unknown[];
        readonly added: number;
        readonly removed: number;
        readonly truncated: boolean;
    }

    export function nativeChatTurnDiffs(
        messages: readonly import("./view-models/computer/orca/transcript-record.ts").NativeChatMessage[],
        turnKeys: readonly string[],
    ): ReadonlyMap<string, NativeChatTurnDiff>;

    export function NativeChatDiffView(props: { readonly lines: readonly NativeChatDiffLine[] }): JSX.Element;
    export function remarkNativeChatFileDestinations(this: Processor): (tree: unknown) => void;
}
