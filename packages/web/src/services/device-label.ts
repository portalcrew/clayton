/**
 * Describes this browser for the device list, such as "Mac · Chrome". Only a hint for people recognizing their own
 * devices: any browser can claim any label.
 */
export function describeBrowser(userAgent: string): string {
    return `${platformOf(userAgent)} · ${browserOf(userAgent)}`;
}

function platformOf(userAgent: string): string {
    if (/iPhone/u.test(userAgent)) {
        return "iPhone";
    }
    if (/iPad/u.test(userAgent)) {
        return "iPad";
    }
    if (/Android/u.test(userAgent)) {
        return "Android";
    }
    if (/CrOS/u.test(userAgent)) {
        return "ChromeOS";
    }
    if (/Windows/u.test(userAgent)) {
        return "Windows";
    }
    if (/Macintosh|Mac OS X/u.test(userAgent)) {
        return "Mac";
    }
    if (/Linux/u.test(userAgent)) {
        return "Linux";
    }
    return "Unknown device";
}

function browserOf(userAgent: string): string {
    if (/MicroMessenger/u.test(userAgent)) {
        return "WeChat";
    }
    if (/Edg\//u.test(userAgent)) {
        return "Edge";
    }
    if (/OPR\//u.test(userAgent)) {
        return "Opera";
    }
    if (/Firefox\/|FxiOS/u.test(userAgent)) {
        return "Firefox";
    }
    if (/Chrome\/|CriOS/u.test(userAgent)) {
        return "Chrome";
    }
    if (/Safari\//u.test(userAgent)) {
        return "Safari";
    }
    return "Browser";
}
