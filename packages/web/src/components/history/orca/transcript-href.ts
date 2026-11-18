// File and web routing adapted from stablyai/orca's native-chat-href-routing.ts at
// 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
type TranscriptHref =
    | { readonly kind: "web"; readonly url: string }
    | { readonly kind: "file"; readonly path: string }
    | { readonly kind: "none" };

const windowsAbsolute = /^[A-Za-z]:[/\\]/u;
const absolute = (path: string) => path.startsWith("/") || windowsAbsolute.test(path);
function decodedPath(path: string): string {
    try {
        return decodeURIComponent(path);
    } catch {
        return path;
    }
}

export function transcriptHref(href: string | undefined, project: string | null): TranscriptHref {
    const value = href?.trim();
    if (!value || value.startsWith("#") || /^[\\/]{2}/u.test(value)) {
        return { kind: "none" };
    }
    if (/^https?:\/\//iu.test(value)) {
        return { kind: "web", url: value };
    }
    let path: string;
    if (/^file:/iu.test(value)) {
        try {
            const url = new URL(value);
            if (url.hostname !== "" && url.hostname !== "localhost") {
                return { kind: "none" };
            }
            path = /^\/[A-Za-z]:\//u.test(url.pathname) ? url.pathname.slice(1) : url.pathname;
        } catch {
            return { kind: "none" };
        }
    } else {
        const location = value.replace(/:\d+(?::\d+)?(?=$|[?#])/u, "");
        if (!windowsAbsolute.test(location) && /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(location)) {
            return { kind: "none" };
        }
        path = location.split(/[?#]/u)[0] ?? "";
    }
    path = decodedPath(path).replaceAll("\\", "/");
    if (path === "" || path.includes("\0") || path.startsWith("//")) {
        return { kind: "none" };
    }
    if (absolute(path)) {
        return { kind: "file", path };
    }
    return project !== null && absolute(project) && !/^[\\/]{2}/u.test(project)
        ? { kind: "file", path: `${project.replaceAll("\\", "/").replace(/\/+$/u, "")}/${path}` }
        : { kind: "none" };
}
