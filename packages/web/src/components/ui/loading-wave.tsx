/** Three dots rising in sequence: the loading mark. Decorative; the surrounding status text is announced instead. */
export function LoadingWave() {
    return (
        <span aria-hidden="true" className="inline-flex items-center gap-1.5">
            {[0, 1, 2].map((index) => (
                <span
                    key={index}
                    className="size-2 rounded-full bg-text-4 motion-safe:animate-loading-wave"
                    style={{ animationDelay: `${index * 120}ms` }}
                />
            ))}
        </span>
    );
}
