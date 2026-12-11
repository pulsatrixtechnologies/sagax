// The one rule that decides whether a word is an absolute path to a file on
// the machine that runs Sagax (#5393). The chat's file links (src/lib/thread-file-links.ts)
// and the plain-path scanner (shared/markdown-plain-paths.ts) both ask this,
// so the path that becomes a link on screen is the path the server agrees to
// serve. A UNC share root counts as a real place, like a home folder: a folder
// alone is a path there too.
export function normalizeLocalPath(value: string): string {
  let path = value.trim();
  if (/^file:\/\//i.test(path)) {
    try { path = decodeURIComponent(new URL(path).pathname); } catch { /* keep */ }
  }
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** A path the desktop app's own file calls take (electron/save-file.mjs
 * localTarget): absolute, or under the home folder (`~/…`, which it expands).
 * A UNC share or a relative name is refused there. */
export function desktopOpensPath(path: string): boolean {
  return /^(?:\/(?!\/)|~[\\/]|[a-zA-Z]:[\\/])/.test(path);
}

/** Home or drive root on this computer (not an API path like `/api/bots`). */
function looksLikeHomeOrDrivePath(path: string): boolean {
  return /^(?:~[\\/]|\/(?:Users|home)(?:[\\/]|$)|[a-zA-Z]:[\\/])/i.test(path);
}

/** A UNC share as written on Windows: `\\server\share`, one folder past the
 * server at least. Checked on the raw spelling, before separators normalize. */
const isUncPath = (value: string): boolean => /^\\\\[^\\/]+[\\/][^\\/]/.test(value);

/** Absolute path on this computer (#5393): home/drive prefix, a UNC share, or
 * another absolute path with a file extension. Spaces are allowed. */
export function looksLikeAbsoluteLocalPath(text: string): boolean {
  const value = text.trim();
  if (!value || value.length > 1024) return false;
  if (/[<>|*?"`$]/.test(value)) return false;
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value) && !/^file:\/\//i.test(value)) return false;
  if (isUncPath(value)) return true;
  if (!/^(?:\/(?!\/)|~[\\/]|[a-zA-Z]:[\\/]|file:\/\/)/i.test(value)) return false;
  const path = normalizeLocalPath(value);
  const hasSlash = /[\\/]/.test(path.slice(1));
  const hasExt = /\.[A-Za-z0-9]{1,8}$/.test(path);
  if (looksLikeHomeOrDrivePath(path)) return hasSlash || hasExt;
  return hasSlash && hasExt;
}
