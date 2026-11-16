import { ClaytonError, MAX_FILE_BYTES } from "@clayton/client";

export async function readBrowserFile(file: File, signal: AbortSignal): Promise<Uint8Array> {
    signal.throwIfAborted();
    if (file.size > MAX_FILE_BYTES) {
        throw new ClaytonError("file_too_large", "Files must be 32 MiB or smaller.");
    }
    return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        const cleanup = () => {
            signal.removeEventListener("abort", abort);
            reader.onload = null;
            reader.onerror = null;
            reader.onabort = null;
        };
        const abort = () => reader.abort();
        reader.onload = () => {
            const result = reader.result;
            cleanup();
            if (result instanceof ArrayBuffer) {
                resolve(new Uint8Array(result));
            } else {
                reject(new ClaytonError("file_read_failed", "The browser could not read this file."));
            }
        };
        reader.onerror = () => {
            const cause = reader.error;
            cleanup();
            reject(new ClaytonError("file_read_failed", "The browser could not read this file.", { cause }));
        };
        reader.onabort = () => {
            cleanup();
            reject(signal.reason);
        };
        signal.addEventListener("abort", abort, { once: true });
        reader.readAsArrayBuffer(file);
    });
}

/** Download bytes as a file, never as executable same-origin content. */
export function saveBrowserFile(file: { readonly name: string; readonly bytes: Uint8Array }): void {
    const url = URL.createObjectURL(new Blob([file.bytes.slice().buffer], { type: "application/octet-stream" }));
    try {
        const anchor = document.createElement("a");
        anchor.download = file.name.split(/[\\/]/u).at(-1) || "download";
        anchor.href = url;
        document.body.append(anchor);
        try {
            anchor.click();
        } finally {
            anchor.remove();
        }
    } finally {
        URL.revokeObjectURL(url);
    }
}
