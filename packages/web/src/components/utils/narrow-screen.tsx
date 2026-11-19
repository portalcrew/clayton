import { type ReactNode, useSyncExternalStore } from "react";

const query = "(max-width: 639.98px)";

function subscribe(onChange: () => void) {
    const media = matchMedia(query);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
}

const narrow = () => matchMedia(query).matches;

/**
 * Lets a view lay itself out differently on a phone-width screen. Rows that only matter on a wide screen are left out
 * of the document rather than hidden with CSS, so each control exists once.
 */
export function NarrowScreen({ children }: { readonly children: (narrow: boolean) => ReactNode }) {
    return children(useSyncExternalStore(subscribe, narrow, () => false));
}
