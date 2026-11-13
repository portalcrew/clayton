/** The page URL fragment carries a sharing grant. It is read once and removed so it does not linger in history. */
export interface PageLocation {
    readonly takeFragment: () => string;
}

export function createPageLocation(window: Window): PageLocation {
    return {
        takeFragment: () => {
            const fragment = window.location.hash;
            if (fragment.length > 0) {
                window.history.replaceState(
                    window.history.state,
                    "",
                    window.location.pathname + window.location.search,
                );
            }
            return fragment;
        },
    };
}
