/** Versi Pralite — satu sumber: field "version" di package.json (SemVer). */
import pkg from "../package.json" with { type: "json" };

export const VERSION: string = pkg.version;
export const USER_AGENT = `pralite/${VERSION}`;
