// #6173, family "paths with quotes and shell characters": property tests
// for shQuote. A generated path, full of quotes, dollar signs, backticks,
// separators and newlines, goes into a real /bin/sh command line, and the
// shell has to give back exactly the text that went in: every character of
// the quote survives, nothing of what followed leaks into a command, and a
// command placed inside the text never runs.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { shQuote } from "./scripts.ts";

/** The POSIX shell the round trip runs through. Everywhere but Windows it is
 * /bin/sh. A Windows CI runner has no /bin, and spawning it there fails with
 * ENOENT before the first case (#8132, #8133, #8134), so on win32 the test
 * takes the sh.exe that ships with Git, a real POSIX shell: first on PATH,
 * then beside Git's own exec path. The property is checked against a real
 * shell on every platform, never skipped. */
const testShell = (() => {
  if (process.platform !== "win32") return "/bin/sh";
  const pathEntry = Object.entries(process.env).find(([key]) => key.toLowerCase() === "path")?.[1] ?? "";
  for (const directory of pathEntry.split(";")) {
    const candidate = directory && path.win32.isAbsolute(directory) ? path.win32.join(directory, "sh.exe") : "";
    if (candidate && existsSync(candidate)) return candidate;
  }
  const execPath = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
  const besideGit = path.win32.resolve(execPath, "..", "..", "bin", "sh.exe");
  if (existsSync(besideGit)) return besideGit;
  throw new Error("no POSIX shell for the shQuote round trip: Git's sh.exe is not installed");
})();

/** Characters that carry meaning in a shell: quotes, expansions, separators
 * and whitespace, plus a few neutral ones so plain text rides along. The
 * NUL byte is carried by its own test: no shell can print it back, so its
 * rule is checked on the quote itself. */
const SHELL_CHARACTERS = [
  "'", '"', "`", "$", "\\", "\n", " ", "\t", ";", "&", "|", "<", ">", "(", ")", "{", "}",
  "[", "*", "?", "#", "~", "=", "%", "!", "^", "-", "_", ".", "/", "a", "B", "9",
];

/** A generated path: 0 to 24 shell characters, or real-looking paths that mix
 * directories, spaces and quotes ("/tmp/ab 'c\"d/e$f.txt"). */
const shellPaths = fc.oneof(
  fc.array(fc.constantFrom(...SHELL_CHARACTERS), { minLength: 0, maxLength: 24 }).map((parts) => parts.join("")),
  fc.array(
    fc.constantFrom("tmp", "ab", "a b", "a'b", 'a"b', "a$b", "a`b", "a;b", "a&b", "a|b", "..", "-", "é", "日本"),
    { minLength: 1, maxLength: 5 },
  ).map((parts) => parts.join("/")),
);

/** Reads what a real /bin/sh prints for a command line, as the resource
 * sampler builds it: `printf %s <quoted>`, optionally followed by more
 * command-line text. The script goes in on stdin (`sh -s`), never as the
 * `-c` argument: on Windows the spawn quoting between Node and Git's sh.exe
 * is lossy for backslash runs (a `\\` in the text arrives as `\`, #8295),
 * while stdin carries the bytes through untouched on every platform. */
function shPrints(quoted: string, suffix = ""): string {
  return execFileSync(testShell, ["-s"], { input: `printf %s ${quoted}${suffix}\n`, encoding: "utf8", timeout: 5000 });
}

describe("shQuote round-trips a generated path through a real shell (#6173)", () => {
  it("prints exactly the text that went in, whatever the shell characters", () => {
    fc.assert(fc.property(shellPaths, (text) => {
      const quoted = shQuote(text);
      expect(shPrints(quoted), quoted).toBe(text);
    }), { seed: 6173, numRuns: 300 });
  });

  // The NUL byte is the one character Node cannot hand to a child at all:
  // argv strings are NUL-terminated, so execFile refuses any argument that
  // carries one, and no shell can print it back. The rule shQuote still has
  // to hold is that the NUL only ever sits inside the quoted text: the text
  // comes back out of the quote unchanged, the quote is closed at the end,
  // and every apostrophe inside stands as the four-character escape the
  // shell reads ('\').
  it("keeps a NUL byte inside the text: the quote gives the text back unchanged", () => {
    fc.assert(fc.property(fc.array(fc.constantFrom(...SHELL_CHARACTERS, "\0"), { minLength: 0, maxLength: 24 })
      .map((parts) => parts.join("")), (text) => {
      const quoted = shQuote(text);
      expect(quoted.startsWith("'"), JSON.stringify(text)).toBe(true);
      expect(quoted.endsWith("'"), JSON.stringify(text)).toBe(true);
      // Read the quote back the way the shell reads it: the text between
      // the outer quotes is a run of plain characters (the NUL included,
      // it sits inside a run like any other) broken only by the four-
      // character escape of each apostrophe. Concatenating the runs must
      // give the original text back, apostrophes as escapes.
      const inner = quoted.slice(1, -1);
      let out = "";
      let at = 0;
      while (at < inner.length) {
        if (inner[at] === "'") {
          expect(inner.slice(at, at + 4), JSON.stringify(text)).toBe("'\\''");
          out += "'";
          at += 4;
          continue;
        }
        out += inner[at];
        at += 1;
      }
      expect(out, JSON.stringify(text)).toBe(text);
    }), { seed: 6173, numRuns: 100 });
  });

  it("never ends the quoted text early: a command inside the text is printed, not run", () => {
    // A `touch` and an `rm` of a marker file inside the text must appear in
    // the output as text: nothing was executed, so the marker file is never
    // created and never removed by the shell.
    fc.assert(fc.property(
      fc.array(fc.constantFrom(...SHELL_CHARACTERS, " "), { minLength: 0, maxLength: 20 }).map((parts) => parts.join("")),
      fc.array(fc.constantFrom(...SHELL_CHARACTERS, " "), { minLength: 0, maxLength: 20 }).map((parts) => parts.join("")),
      (head, tail) => {
        const text = head + " touch /tmp/sagax-shquote-INJECTED ; rm /tmp/sagax-shquote-INJECTED " + tail;
        const printed = shPrints(shQuote(text));
        expect(printed, text).toBe(text);
      },
    ), { seed: 6173, numRuns: 100 });
  });

  it("keeps an embedded quote from swallowing the rest of the command line", () => {
    // The marker sits outside the quotes shQuote built. If a quote leaked
    // out, the marker would turn into part of a command instead of text.
    fc.assert(fc.property(shellPaths, (text) => {
      const printed = shPrints(shQuote(text), " MARKER");
      expect(printed).toBe(text + "MARKER");
    }), { seed: 6173, numRuns: 300 });
  });

  it("quotes the empty string as '' and every apostrophe as the escaped pair", () => {
    expect(shQuote("")).toBe("''");
    expect(shQuote("a'b")).toBe("'a'\\''b'");
    expect(shQuote("it's")).toBe("'it'\\''s'");
  });
});