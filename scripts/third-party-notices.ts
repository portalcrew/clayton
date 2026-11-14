import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";

/**
 * Packages whose npm tarball omits the license text their upstream repository carries, keyed by exact name and version
 * so an update has to be checked again. Each maps to that upstream license, kept in scripts/licenses.
 */
const UPSTREAM_LICENSES: Readonly<Record<string, string>> = {
    // xterm.js publishes its MIT license only in the repository root: https://github.com/xtermjs/xterm.js
    "@xterm/addon-serialize@0.14.0": "xterm.js-LICENSE.txt",
    "@xterm/headless@6.0.0": "xterm.js-LICENSE.txt",
    // https://github.com/theKashey/react-remove-scroll-bar
    "react-remove-scroll-bar@2.3.8": "react-remove-scroll-bar-LICENSE.txt",
};

/**
 * Completes the license file Vite writes for a web bundle, which lists a package without text when its tarball has
 * none: such a section gets the pinned upstream license, and a package with neither stops the build.
 */
export function completeBundleLicenses(markdown: string): string {
    const [preamble = "", ...sections] = markdown.split(/^(?=## )/mu);
    return (
        preamble +
        sections
            .map((section) => {
                const [heading = "", ...body] = section.split("\n");
                if (body.join("\n").trim().length > 0) {
                    return section;
                }
                const match = /^## (\S+) - (\S+) \(/u.exec(heading);
                const upstream = match === null ? undefined : UPSTREAM_LICENSES[`${match[1]}@${match[2]}`];
                if (upstream === undefined) {
                    throw new Error(`${heading.slice(3)} is bundled into Clayton Web but ships no license text`);
                }
                return `${heading}\n\n${readFileSync(join(import.meta.dirname, "licenses", upstream), "utf8").trim()}\n\n`;
            })
            .join("")
    );
}

/**
 * Collects the license texts of every third-party package an esbuild bundle contains, for a THIRD-PARTY-NOTICES file
 * shipped beside it. A bundled package without license text stops the build: Clayton never distributes code whose
 * terms it cannot reproduce.
 */
export function thirdPartyNotices(subject: string, bundledFiles: readonly string[]): string {
    const packages = new Map<string, { readonly name: string; readonly version: string; readonly directory: string }>();
    for (const file of bundledFiles) {
        const directory = packageDirectory(realpathSync(file));
        if (directory === null) {
            continue;
        }
        const manifest: unknown = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
        const name = typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, "name") : undefined;
        const version =
            typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, "version") : undefined;
        if (typeof name !== "string" || typeof version !== "string") {
            throw new Error(`${directory}/package.json names no package and version`);
        }
        if (!name.startsWith("@clayton/")) {
            packages.set(`${name}@${version}`, { name, version, directory });
        }
    }
    const sections = [...packages.values()]
        .toSorted((left, right) => left.name.localeCompare(right.name))
        .map(({ name, version, directory }) => {
            const upstream = UPSTREAM_LICENSES[`${name}@${version}`];
            const texts =
                upstream === undefined
                    ? readdirSync(directory)
                          .filter((entry) => /^(licen[cs]e|copying|notice)(\..*)?$/iu.test(entry))
                          .toSorted()
                          .map((entry) => readFileSync(join(directory, entry), "utf8").trim())
                    : [readFileSync(join(import.meta.dirname, "licenses", upstream), "utf8").trim()];
            if (texts.length === 0) {
                throw new Error(`${name}@${version} is bundled into ${subject} but ships no license text`);
            }
            return [`${name}@${version}`, "-".repeat(`${name}@${version}`.length), ...texts].join("\n\n");
        });
    return [
        `${subject} includes the following third-party software. Each is distributed under its own license, reproduced here.`,
        ...sections,
    ]
        .join(`\n\n${"=".repeat(80)}\n\n`)
        .concat("\n");
}

/** The directory of the installed package a bundled file belongs to, or null for the workspace's own sources. */
function packageDirectory(file: string): string | null {
    const marker = `${sep}node_modules${sep}`;
    const at = file.lastIndexOf(marker);
    if (at === -1) {
        return null;
    }
    const rest = file.slice(at + marker.length).split(sep);
    const depth = rest[0]?.startsWith("@") === true ? 2 : 1;
    return join(file.slice(0, at + marker.length), ...rest.slice(0, depth));
}
