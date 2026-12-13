import { join } from "node:path";

const USER_HOMES = [/^\/Users\/[^/]+$/, /^\/home\/[^/]+$/, /^[A-Za-z]:\\Users\\[^\\]+$/i];
const WINDOWS_ROOT = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/;

const homeOf = (dataDir: string) => /^(.+)[\\/]\.sagax$/.exec(dataDir)?.[1] ?? null;

/** Both data folders at the default place in a home folder of the same kind of computer, under another name.
 * The old home and the new one. A cloud home or a data folder set elsewhere gives null. */
export function movedHome(source: string, destination: string): [string, string] | null {
  const from = homeOf(source), to = homeOf(destination);
  if (!from || !to || !USER_HOMES.some((home) => home.test(from) && home.test(to))) return null;
  return from.toLowerCase() === to.toLowerCase() ? null : [from, to];
}

/** A home-folder suffix only has to stay inside that home. Archive name rules stay on the data folder. */
const sameKindRelative = (path: string) => !path.includes("\0") && path.split("/").every((part) => !!part && part !== "." && part !== "..");

function rebaseUnder(value: string, source: string, destination: string, validSuffix: (path: string) => boolean, ignoreCase: boolean): string | null {
  const normalized = value.replaceAll("\\", "/");
  const original = source.replaceAll("\\", "/").replace(/\/$/, "");
  const fold = (text: string) => ignoreCase ? text.toLowerCase() : text;
  if (fold(normalized.slice(0, original.length)) !== fold(original)) return null;
  if (normalized.length !== original.length && normalized[original.length] !== "/") return null;
  const suffix = normalized.slice(original.length).replace(/^\//, "");
  if (suffix && !validSuffix(suffix)) return null;
  return suffix ? join(destination, suffix) : destination;
}

/** Explicit old-root prefix, not a free-form text replacement. Data-folder paths move first.
 * A working folder in the old home moves only when both data folders are the default place in a home of the same kind. */
export function rebaseRestoredPath(value: string, source: string, destination: string, validRelative: (path: string) => boolean): string {
  const moved = rebaseUnder(value, source, destination, validRelative, false);
  if (moved !== null) return moved;
  const homes = movedHome(source, destination);
  if (!homes) return value;
  return rebaseUnder(value, homes[0], homes[1], sameKindRelative, WINDOWS_ROOT.test(homes[0])) ?? value;
}
