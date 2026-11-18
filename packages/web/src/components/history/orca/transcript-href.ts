import { routeNativeChatHref } from "virtual:clayton-orca-history";

type TranscriptHref =
    | { readonly kind: "web"; readonly url: string }
    | { readonly kind: "file"; readonly path: string }
    | { readonly kind: "none" };

const windowsAbsolute = /^[A-Za-z]:[/\\]/u;
const absolute = (path: string) => path.startsWith("/") || windowsAbsolute.test(path);
export function transcriptHref(href: string | undefined, project: string | null): TranscriptHref {
    const route = routeNativeChatHref(href);
    if (route.kind === "web") {
        return /^https?:\/\//iu.test(route.url) ? route : { kind: "none" };
    }
    if (route.kind === "none") {
        return route;
    }
    const literal = route.pathKind === "literal" ? route.pathText : route.pathText.replace(/:\d+(?::\d+)?$/u, "");
    const path = literal.replaceAll("\\", "/");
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
