import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { pasteLinkEdit } from "../lib/paste-link";

// Use every marked selection from the desktop table, including null edits.
it("ships the desktop paste decisions to the native message fields", () => {
  const source = readFileSync("src/components/Composer.pasteLink.test.ts", "utf8");
  const native = readFileSync("ios/Sources/CompanionCore/Resources/paste.js", "utf8");
  const rules = runInNewContext(native + "\nrules", {
    validWebAddress(value: string) {
      try {
        const url = new URL(value);
        return !!url.hostname && !url.username && !url.password;
      } catch { return false; }
    },
  }) as { pasteLinkEdit: typeof pasteLinkEdit };
  const url = "https://new.example.org";
  const cases = [...source.matchAll(/"((?:[^"\\\n]|\\.)*«(?:[^"\\\n]|\\.)*»(?:[^"\\\n]|\\.)*)"/g)];
  expect(cases.length).toBeGreaterThan(50);
  for (const match of cases) {
    const marked = JSON.parse(match[0]) as string;
    const text = marked.replace(/[«»]/g, "");
    const args = [text, marked.indexOf("«"), marked.indexOf("»") - 1, url] as const;
    expect(rules.pasteLinkEdit(...args), marked).toEqual(pasteLinkEdit(...args));
  }
});
