/** Splits text into chunks of at most `limit` UTF-16 code units without separating a surrogate pair. */
export function chunkText(text: string, limit: number): string[] {
    const chunks: string[] = [];
    let start = 0;
    while (start < text.length) {
        let end = Math.min(start + limit, text.length);
        const last = text.charCodeAt(end - 1);
        if (end < text.length && last >= 0xd800 && last <= 0xdbff) {
            end -= 1;
        }
        chunks.push(text.slice(start, end));
        start = end;
    }
    return chunks;
}
