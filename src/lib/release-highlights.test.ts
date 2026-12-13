import { describe, expect, it } from "vitest";
import { readReleaseHighlights, releaseHighlightProblems, releaseHighlights } from "./release-highlights";

// The shape of this repository's releases (v0.1.102), as Markdown and as the
// HTML the GitHub update feed carries.
const markdown = `## New

- **Several Google accounts for Antigravity.** Add more than one Google account inside the Antigravity card. (#2502)
- **Accounts live in their provider cards.** "Add Claude account" now sits inside the Claude card. (#2492)

## Fixes you may have hit

- **Faster start.** After the first launch, the app opens without waiting. (#2482)
- **Chats:**
  - Switching threads scrolls to the newest message again. (#2462)
- **Mentions say who they reach.** In the @ list, each bot shows its title. (#2457)`;

const html = `<h2>New</h2>
<ul>
<li><strong>Several Google accounts for Antigravity.</strong> Add more than one Google account. (<a href="https://github.com/x/y/pull/2502">#2502</a>)</li>
<li><strong>Chats:</strong>
<ul><li>Switching threads scrolls to the newest message again. (#2462)</li></ul>
</li>
<li>Errors in chats &amp; rooms show as a banner you can close. They stay until closed.</li>
</ul>`;

describe("releaseHighlights", () => {
  it("reads each item as its bold lead, skipping headings, group labels and references", () => {
    expect(releaseHighlights(markdown)).toEqual([
      "Several Google accounts for Antigravity.",
      "Accounts live in their provider cards.",
      "Faster start.",
      "Switching threads scrolls to the newest message again.",
    ]);
  });

  it("reads the HTML a GitHub feed carries the same way, an item without a lead as its first sentence", () => {
    expect(releaseHighlights(html)).toEqual([
      "Several Google accounts for Antigravity.",
      "Switching threads scrolls to the newest message again.",
      "Errors in chats & rooms show as a banner you can close.",
    ]);
  });

  it("stops at the limit and has nothing to say for empty or bullet-less notes", () => {
    expect(releaseHighlights(markdown, 2)).toHaveLength(2);
    expect(releaseHighlights(undefined)).toEqual([]);
    expect(releaseHighlights("   ")).toEqual([]);
    expect(releaseHighlights("Bug fixes and improvements.")).toEqual([]);
  });

  it("strips tags nested so that removing one would form another", () => {
    const [line] = releaseHighlights("<li>Safe <scr<script>ipt>text.</li>");
    expect(line).toMatch(/^Safe /);
    expect(line).not.toMatch(/<[^>]*>/);
  });

  it("drops links to their label, author credits and long tails", () => {
    expect(releaseHighlights("* Fix [the loader](https://x.dev/a) by @someone in https://github.com/x/y/pull/1")).toEqual(["Fix the loader"]);
    const long = releaseHighlights(`- ${"word ".repeat(40)}`)[0]!;
    expect(long.length).toBeLessThanOrEqual(110);
    expect(long.endsWith("…")).toBe(true);
  });
});

const BLOCK = (title: string, image = "images/0.9.0/tools.svg") => `<!-- une
title: ${title}
line: Each tool call has its own row, its timer and its state.
line: Open it to read the arguments and the result.
image: ${image}
-->`;

const NOTES = `${BLOCK("Les outils, dans la réponse")}

Du texte.

## English

${BLOCK("Tools, in the reply")}

Some text.
`;

describe("release highlight blocks", () => {
  it("reads a title, two lines and an image, and ignores a notes file with none", () => {
    const read = readReleaseHighlights(BLOCK("Tools, in the reply"), "English");
    expect(read.problems).toEqual([]);
    expect(read.highlights).toEqual([{
      title: "Tools, in the reply",
      lines: [
        "Each tool call has its own row, its timer and its state.",
        "Open it to read the arguments and the result.",
      ],
      image: "images/0.9.0/tools.svg",
    }]);
    expect(releaseHighlightProblems("Bonjour\n\n## English\n\nHello\n", () => false)).toEqual([]);
    expect(releaseHighlightProblems("<!-- date: 2026-12-10 -->\nBonjour\n\n## English\n\nHello\n", () => false)).toEqual([]);
  });

  it("rejects a block that is missing a title, has one line, or points outside the notes folder", () => {
    expect(readReleaseHighlights("<!-- une\nline: Only one.\nimage: images/0.9.0/tools.svg\n-->", "French").problems[0])
      .toBe("French highlight block 1 must be title, line, line, image, in that order.");
    expect(readReleaseHighlights("<!-- une\ntitle: Tools\nline: Only one.\nimage: images/0.9.0/tools.svg\n-->", "English").problems[0])
      .toBe("English highlight block 1 must be title, line, line, image, in that order.");
    expect(readReleaseHighlights("<!-- une\ntitle: Tools\nline: One.\nline: Two.\nimage: https://cdn.example/a.png\n-->").problems[0])
      .toContain("outside the notes folder");
    expect(readReleaseHighlights("<!-- une\ntitle: Tools\nline: One.\nline: Two.\nimage: images/../secret.svg\n-->").problems[0])
      .toContain("outside the notes folder");
  });

  it("requires the same count on both sides and a file that exists for each image", () => {
    const oneSide = `${BLOCK("Les outils")}\n\n## English\n\nHello\n`;
    expect(releaseHighlightProblems(oneSide, () => true)[0]).toBe(
      "has 1 French highlight and 0 English highlights. Write the same changes on both sides.",
    );
    const calls: string[] = [];
    expect(releaseHighlightProblems(NOTES, (path) => {
      calls.push(path);
      return true;
    })).toEqual([]);
    expect(calls).toEqual(["images/0.9.0/tools.svg"]);
    expect(releaseHighlightProblems(NOTES, () => false)[0]).toBe(
      "highlight image images/0.9.0/tools.svg is missing. Ship the file under docs/releases/.",
    );
  });

  it("reads an optional dark image after the light one and checks that file too", () => {
    const block = `<!-- une
title: Tools, in the reply
line: Each tool call has its own row, its timer and its state.
line: Open it to read the arguments and the result.
image: images/0.9.0/tools.svg
image-dark: images/0.9.0/tools-dark.svg
-->`;
    const read = readReleaseHighlights(block, "English");
    expect(read.problems).toEqual([]);
    expect(read.highlights[0]?.imageDark).toBe("images/0.9.0/tools-dark.svg");
    expect(readReleaseHighlights(block.replace("image-dark: images/0.9.0/tools-dark.svg", "image-dark: https://cdn.example/dark.png"), "English").problems[0])
      .toContain("outside the notes folder");
    const notes = `${block}\n\nDu texte.\n\n## English\n\n${block}\n`;
    const calls: string[] = [];
    expect(releaseHighlightProblems(notes, (path) => {
      calls.push(path);
      return path !== "images/0.9.0/tools-dark.svg";
    })[0]).toBe("highlight image images/0.9.0/tools-dark.svg is missing. Ship the file under docs/releases/.");
    expect(calls).toEqual(["images/0.9.0/tools.svg", "images/0.9.0/tools-dark.svg"]);
  });

  it("rejects a highlight opener that has no closing comment", () => {
    // The parser only reads a complete comment, so this opener used to produce no validation error.
    const open = `<!-- une
title: Tools, in the reply
line: Each tool call has its own row, its timer and its state.
line: Open it to read the arguments and the result.
image: images/0.9.0/tools.svg`;
    expect(readReleaseHighlights(open, "English")).toEqual({
      highlights: [],
      problems: ["English has an unmatched highlight opener."],
    });
    const notes = `${open}\n\nDu texte.\n\n## English\n\n${open}\n\nSome text.\n`;
    expect(releaseHighlightProblems(notes, () => true)[0]).toBe("French has an unmatched highlight opener.");
    // A date comment with no close is not a highlight opener, so it stays out of this check.
    expect(releaseHighlightProblems("<!-- date: 2026-12-10\nBonjour\n\n## English\n\nHello\n", () => false)).toEqual([]);
  });
});

it.each(["🪁", "🧑‍🎨", "a\u0308"])("does not split %s at the highlight limit", (symbol) => {
  const prefix = "q".repeat(106);
  expect(releaseHighlights(`- ${prefix}${symbol} drifts away`)).toEqual([prefix + "…"]);
});
