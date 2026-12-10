// #6173, family "paths with quotes and shell characters": property tests
// for shQuote. A generated path, full of quotes, dollar signs, backticks,
// separators and newlines, goes into a real /bin/sh command line, and the
// shell has to give back exactly the text that went in: every character of
// the quote survives, nothing of what followed leaks into a command, and a
// command placed inside the text never runs.
import { execFileSync } from "node:child_process";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { shQuote } from "./scripts.ts";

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
 * sampler builds it: `sh -c 'printf %s <quoted>'`. */
function shPrints(quoted: string): string {
  return execFileSync("/bin/sh", ["-c", `printf %s ${quoted}`], { encoding: "utf8", timeout: 5000 });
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
      const printed = execFileSync("/bin/sh", ["-c", `printf %s ${shQuote(text)} MARKER`], { encoding: "utf8", timeout: 5000 });
      expect(printed).toBe(text + "MARKER");
    }), { seed: 6173, numRuns: 300 });
  });

  it("quotes the empty string as '' and every apostrophe as the escaped pair", () => {
    expect(shQuote("")).toBe("''");
    expect(shQuote("a'b")).toBe("'a'\\''b'");
    expect(shQuote("it's")).toBe("'it'\\''s'");
  });
});