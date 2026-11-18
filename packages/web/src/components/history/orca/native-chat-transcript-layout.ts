// Orca native-chat-appearance-style.ts, 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
// One fixed bottom gap: the last row never hangs its controls; rail padding covers its 34px macOS overlay.
export function nativeChatTranscriptOuterClass(railVisible: boolean): string {
    return railVisible ? "px-9 pt-10 pb-5" : "px-3 pt-10 pb-5 sm:px-4";
}
export const NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS =
    "mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5 px-[5px]";
