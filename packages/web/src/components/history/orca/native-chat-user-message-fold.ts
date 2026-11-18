// From stablyai/orca at 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
const NATIVE_CHAT_USER_MESSAGE_MAX_UNFOLDED_LINES = 8;
const MAX_UNFOLDED_LENGTH = 600;
// Decided from the text alone, so the row's first layout is already its folded one.
export function nativeChatUserMessageFolds(text: string): boolean {
    return text.length > MAX_UNFOLDED_LENGTH || text.split("\n").length > NATIVE_CHAT_USER_MESSAGE_MAX_UNFOLDED_LINES;
}
