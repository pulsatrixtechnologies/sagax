import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkReleaseNotes } from "./check-release-notes.mjs";

const directories = [];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "sagax-release-notes-"));
  directories.push(root);
  mkdirSync(join(root, "docs", "releases"), { recursive: true });
  return root;
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("checkReleaseNotes", () => {
  it("fails with a clear message when the notes file is missing", () => {
    const root = fixture();
    const result = checkReleaseNotes({ root, version: "0.4.5" });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Cannot tag pulsa-v0.4.5");
    expect(result.message).toContain("docs/releases/0.4.5.md is missing");
  });

  it("fails when the English section or the French section is missing", () => {
    const root = fixture();
    writeFileSync(join(root, "docs", "releases", "0.4.5.md"), "Seulement en français.\n");
    expect(checkReleaseNotes({ root, version: "0.4.5" }).message).toContain('no "## English" section');

    writeFileSync(join(root, "docs", "releases", "0.4.5.md"), "## English\n\nEnglish only.\n");
    expect(checkReleaseNotes({ root, version: "0.4.5" }).message).toContain("no French notes");
  });

  it("fails when forkVersion is not X.Y.Z", () => {
    const result = checkReleaseNotes({ root: fixture(), version: "0.4" });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("forkVersion must be X.Y.Z");
  });

  it("accepts a file with French notes and an English section", () => {
    const root = fixture();
    const file = join(root, "docs", "releases", "0.4.5.md");
    writeFileSync(file, "Bonjour\n\n## English\n\nHello\n");
    expect(checkReleaseNotes({ root, version: "0.4.5" })).toEqual({ ok: true, file });
  });

  function highlighted(image = "images/0.4.5/tools.svg") {
    const block = (title) => `<!-- une
title: ${title}
line: Each tool call has its own row, its timer and its state.
line: Open it to read the arguments and the result.
image: ${image}
-->`;
    return `${block("Les outils, dans la réponse")}\n\nDu texte.\n\n## English\n\n${block("Tools, in the reply")}\n\nSome text.\n`;
  }

  it("rejects a highlight block that is missing a field, one-sided, or whose image is not in the tree", () => {
    const root = fixture();
    const file = join(root, "docs", "releases", "0.4.5.md");
    writeFileSync(file, "<!-- une\nline: Only one.\nimage: images/0.4.5/tools.svg\n-->\n\nTexte.\n\n## English\n\nHello\n");
    expect(checkReleaseNotes({ root, version: "0.4.5" }).message).toContain("must be title, line, line, image");
    writeFileSync(file, highlighted("https://cdn.example/a.png"));
    expect(checkReleaseNotes({ root, version: "0.4.5" }).message).toContain("outside the notes folder");
    writeFileSync(file, `${highlighted().split("## English")[0]}\n## English\n\nHello\n`);
    expect(checkReleaseNotes({ root, version: "0.4.5" }).message).toContain("1 French highlight");
    writeFileSync(file, highlighted());
    expect(checkReleaseNotes({ root, version: "0.4.5" }).message).toContain("highlight image images/0.4.5/tools.svg is missing");
  });

  it("accepts the same highlight on both sides when the image file is shipped", () => {
    const root = fixture();
    const file = join(root, "docs", "releases", "0.4.5.md");
    mkdirSync(join(root, "docs", "releases", "images", "0.4.5"), { recursive: true });
    writeFileSync(join(root, "docs", "releases", "images", "0.4.5", "tools.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
    writeFileSync(file, highlighted());
    expect(checkReleaseNotes({ root, version: "0.4.5" })).toEqual({ ok: true, file });
  });

  it("checks an optional dark image the same way as the light one", () => {
    const root = fixture();
    const file = join(root, "docs", "releases", "0.4.5.md");
    const images = join(root, "docs", "releases", "images", "0.4.5");
    mkdirSync(images, { recursive: true });
    writeFileSync(join(images, "tools.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
    const withDark = highlighted().replaceAll(
      "image: images/0.4.5/tools.svg\n-->",
      "image: images/0.4.5/tools.svg\nimage-dark: images/0.4.5/tools-dark.svg\n-->",
    );
    writeFileSync(file, withDark);
    expect(checkReleaseNotes({ root, version: "0.4.5" }).message).toContain("highlight image images/0.4.5/tools-dark.svg is missing");
    writeFileSync(join(images, "tools-dark.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
    expect(checkReleaseNotes({ root, version: "0.4.5" })).toEqual({ ok: true, file });
  });

  it("rejects an unmatched highlight opener", () => {
    // The checker used to accept this file: it only scanned a complete comment, so the opener never failed validation.
    const root = fixture();
    const file = join(root, "docs", "releases", "0.4.5.md");
    const open = (title) => `<!-- une
title: ${title}
line: Each tool call has its own row, its timer and its state.
line: Open it to read the arguments and the result.
image: images/0.4.5/tools.svg`;
    writeFileSync(file, `${open("Les outils, dans la réponse")}\n\nDu texte.\n\n## English\n\n${open("Tools, in the reply")}\n\nSome text.\n`);
    const result = checkReleaseNotes({ root, version: "0.4.5" });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Cannot tag pulsa-v0.4.5");
    expect(result.message).toContain("unmatched highlight opener");
  });
});
