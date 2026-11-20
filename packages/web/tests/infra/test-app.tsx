import { configure, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { type Clipboard, createClipboard } from "../../src/services/clipboard.ts";
import { createDeviceAccessStorage } from "../../src/services/device-access-storage.ts";
import { describeBrowser } from "../../src/services/device-label.ts";
import { createPageLocation } from "../../src/services/page-location.ts";
import { createClaytonApplication } from "../../src/view-models/clayton-application.ts";
import { assembleClayton } from "../../src/views/bootstrap.tsx";

// The page waits for a real host and relay to connect before showing its workspace.
configure({ asyncUtilTimeout: 5_000 });

/**
 * Renders the complete application at a URL, with production services against a real relay. Node's fetch carries
 * API requests, as a same-origin browser request would.
 */
export function renderApplication(url: string, options: { readonly clipboard?: Clipboard } = {}) {
    visit(url);
    const application = createClaytonApplication({
        origin: new URL(url).origin,
        fetch: (request) => fetch(request),
        deviceAccess: createDeviceAccessStorage(window.localStorage),
        location: createPageLocation(window),
        clipboard: options.clipboard ?? createClipboard(window.navigator),
        deviceLabel: describeBrowser(window.navigator.userAgent),
    });
    const rendered = render(<StrictMode>{assembleClayton(application)}</StrictMode>);
    return { ...rendered, user: userEvent.setup() };
}

/** Points the page at a URL, so its requests are same-origin with the relay as in production. */
export function visit(url: string): void {
    const happyDOM = Reflect.get(window, "happyDOM");
    if (typeof happyDOM !== "object" || happyDOM === null || typeof Reflect.get(happyDOM, "setURL") !== "function") {
        throw new Error("The scenario requires the happy-dom environment");
    }
    Reflect.apply(Reflect.get(happyDOM, "setURL"), happyDOM, [url]);
}
