import { ClaytonError, type FileClient } from "@clayton/client";

const maxPreviewBytes = 4 * 1024 * 1024;
function imageType(bytes: Uint8Array): string | undefined {
    const startsWith = (...values: number[]) => values.every((value, index) => bytes[index] === value);
    if (startsWith(137, 80, 78, 71, 13, 10, 26, 10)) {
        return "image/png";
    }
    if (startsWith(255, 216, 255)) {
        return "image/jpeg";
    }
    if (startsWith(71, 73, 70, 56)) {
        return "image/gif";
    }
    if (startsWith(82, 73, 70, 70) && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80) {
        return "image/webp";
    }
    return undefined;
}

export async function readHistoryImage(files: FileClient, path: string, life: AbortSignal): Promise<Blob> {
    const signal = AbortSignal.any([life, AbortSignal.timeout(30_000)]);
    const first = await files.readRange(path, 0, signal);
    const type = imageType(first.bytes);
    if (first.size > maxPreviewBytes || type === undefined || first.offset !== 0 || first.bytes.length > first.size) {
        throw new ClaytonError("invalid_file_preview", "Image previews support PNG, JPEG, GIF and WebP up to 4 MiB.");
    }
    const buffer = new Uint8Array(first.size);
    buffer.set(first.bytes);
    let offset = first.bytes.length;
    while (offset < first.size) {
        const page = await files.readRange(path, offset, signal);
        if (
            page.identity !== first.identity ||
            page.modified !== first.modified ||
            page.size !== first.size ||
            page.offset !== offset ||
            page.bytes.length === 0 ||
            page.bytes.length > first.size - offset
        ) {
            throw new ClaytonError("file_preview_changed", "This image changed while it was loading.");
        }
        buffer.set(page.bytes, offset);
        offset += page.bytes.length;
    }
    signal.throwIfAborted();
    return new Blob([buffer], { type });
}
