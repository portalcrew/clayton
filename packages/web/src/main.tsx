import "./styles.css";
import { createClipboard } from "./services/clipboard.ts";
import { createDeviceAccessStorage } from "./services/device-access-storage.ts";
import { describeBrowser } from "./services/device-label.ts";
import { createPageLocation } from "./services/page-location.ts";
import { createClaytonApplication } from "./view-models/clayton-application.ts";
import { mountClayton } from "./views/bootstrap.tsx";

const element = document.getElementById("root");
if (element === null) {
    throw new Error("The page has no #root element");
}
const unmount = mountClayton(
    element,
    createClaytonApplication({
        origin: window.location.origin,
        fetch: (request) => fetch(request),
        deviceAccess: createDeviceAccessStorage(window.localStorage),
        location: createPageLocation(window),
        clipboard: createClipboard(window.navigator),
        deviceLabel: describeBrowser(window.navigator.userAgent),
        prefersComposer: window.matchMedia("(pointer: coarse)").matches,
    }),
);
window.addEventListener("pagehide", (event) => {
    if (!event.persisted) {
        unmount();
    }
});
