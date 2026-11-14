/** A moment in the reader's locale, such as "Nov 14, 3:05 PM". */
export function formatMoment(timestamp: number): string {
    return new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    }).format(timestamp);
}
