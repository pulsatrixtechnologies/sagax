// #1996: the paths a routine's instructions cite that cannot be found.
// run_routine action check reports them as warnings only: a missing path
// never blocks a run (it may be created by the run itself, or live on
// another machine).
// #7933: the check looks where the routine will run. A place it cannot
// read is said as such (`path_unchecked`), never as a missing path.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface CitedPathWarning {
  /** `path_unchecked`: nobody looked, because the place could not be read. */
  code: "path_missing" | "path_unchecked";
  path: string;
  /** 1-based line of the instructions that cites it. */
  line: number;
  message: string;
}

const CITED_MAX = 20;
// An absolute path (/Users/..., /opt/...) or a home path (~/...), at the
// start of a word, quoted or in backticks. A URL's path is never one.
const PATH = /(?<![\w:/.~-])(~\/[^\s`'"<>()[\]{},;]+|\/(?:[\w.@+-]+\/)*[\w.@+-]+\/?)/g;
const TRAILING = /[.,:;!?)\]}]+$/;

/** The absolute and ~/ paths an instructions text cites, once each, in order. */
export function citedPaths(text: string): Array<{ path: string; line: number }> {
  const out: Array<{ path: string; line: number }> = [];
  const seen = new Set<string>();
  const lines = text.split("\n");
  for (let index = 0; index < lines.length && out.length < CITED_MAX; index++) {
    for (const match of lines[index]!.matchAll(PATH)) {
      const path = match[1]!.replace(TRAILING, "");
      // an absolute path needs two parts: a lone "/api" or "/s" is prose
      if (path.length < 3 || path.startsWith("/") && !path.slice(1).replace(/\/$/, "").includes("/")) continue;
      if (seen.has(path)) continue;
      seen.add(path);
      out.push({ path, line: index + 1 });
      if (out.length >= CITED_MAX) break;
    }
  }
  return out;
}

/** The cited paths that do not exist where the check runs. */
export function missingCitedPaths(text: string, exists: (path: string) => boolean = existsSync, home: string = homedir()): CitedPathWarning[] {
  const warnings: CitedPathWarning[] = [];
  for (const { path, line } of citedPaths(text)) {
    const resolved = path.startsWith("~/") ? join(home, path.slice(2)) : path;
    let found = false;
    try { found = exists(resolved); } catch { found = false; }
    if (!found) warnings.push({ code: "path_missing", path, line, message: `Line ${line} cites ${path}, which cannot be found. The run still starts.` });
  }
  return warnings;
}

/** Where a routine's cited paths are looked for: the place it will run. */
export type CitedPathsLook =
  /** This machine's own disk. */
  | { kind: "here" }
  /** Another place this server can ask. `where` ends "cannot be found ...". */
  | {
    kind: "remote";
    where: string;
    /** Up right now, read without starting it. The check asks before it
     * looks and does not look at a place that is down; a place that stops
     * between this answer and `exists` may be started by that command. */
    awake(): Promise<boolean>;
    /** One answer per path, in order. */
    exists(paths: readonly string[]): Promise<boolean[]>;
    /** Why nobody looked, when it is not up or does not answer. */
    asleep: string;
    silent: string;
  }
  /** A place this check does not read. `why` follows "It was not checked: ". */
  | { kind: "unreachable"; why: string };

function unchecked(text: string, why: string): CitedPathWarning[] {
  return citedPaths(text).map(({ path, line }) => ({
    code: "path_unchecked", path, line, message: `Line ${line} cites ${path}. It was not checked: ${why}. The run still starts.`,
  }));
}

/** The warnings of one check, looked for where the routine will run. */
export async function citedPathWarnings(text: string, look: CitedPathsLook): Promise<CitedPathWarning[]> {
  if (look.kind === "here") return missingCitedPaths(text);
  if (look.kind === "unreachable") return unchecked(text, look.why);
  const cited = citedPaths(text);
  if (!cited.length) return [];
  let found: boolean[];
  try {
    if (!await look.awake()) return unchecked(text, look.asleep);
    found = await look.exists(cited.map((entry) => entry.path));
  } catch {
    return unchecked(text, look.silent);
  }
  if (found.length !== cited.length) return unchecked(text, look.silent);
  return cited.flatMap(({ path, line }, index) => found[index] ? [] : [{
    code: "path_missing" as const, path, line, message: `Line ${line} cites ${path}, which cannot be found ${look.where}. The run still starts.`,
  }]);
}
