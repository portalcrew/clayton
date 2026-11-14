import QRCode from "qrcode";

/** Draws a QR code as SVG from its module matrix, so it needs neither canvas nor an image request. */
export function QrCode({ value, label }: { readonly value: string; readonly label: string }) {
    const { modules } = QRCode.create(value, { errorCorrectionLevel: "M" });
    const quiet = 2;
    const size = modules.size + quiet * 2;
    let path = "";
    for (let row = 0; row < modules.size; row += 1) {
        for (let column = 0; column < modules.size; column += 1) {
            if (modules.get(row, column)) {
                path += `M${column + quiet} ${row + quiet}h1v1h-1z`;
            }
        }
    }
    return (
        <svg
            role="img"
            aria-label={label}
            viewBox={`0 0 ${size} ${size}`}
            className="size-48 rounded-lg bg-white"
            shapeRendering="crispEdges"
        >
            <path d={path} fill="#0b0d10" />
        </svg>
    );
}
