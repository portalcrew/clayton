// Orca src/shared/native-chat/transcript/turns/native-chat-turn-grouping.ts
// 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT). Standalone turn-key export.
type NativeChatTurnRow = { readonly id: string; readonly role: "user" | "assistant" | "system" };

/** Which rows can open a turn by themselves: in a conversation, its user rows. */
type NativeChatOpensTurn = (message: NativeChatTurnRow) => boolean;

const nativeChatUserRowOpensTurn: NativeChatOpensTurn = (message) => message.role === "user";

/** Host turn attribution wins over mid-turn send position. Unmapped rows use preceding-user grouping;
 * opensTurn restricts which unmapped rows can anchor turns in interleaved streams. */
export function nativeChatRowTurnKeys<Row extends NativeChatTurnRow>(
    messages: readonly Row[],
    turnKeysByItemId?: ReadonlyMap<string, string> | null,
    opensTurn: (message: Row) => boolean = nativeChatUserRowOpensTurn,
): (string | undefined)[] {
    let currentTurnKey: string | undefined;
    return messages.map((message) => {
        const owned = turnKeysByItemId?.get(message.id);
        if (owned !== undefined) {
            currentTurnKey = owned;
            return owned;
        }
        if (opensTurn(message)) {
            currentTurnKey = message.id;
        }
        return currentTurnKey;
    });
}
