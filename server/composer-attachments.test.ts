import { describe, expect, it } from "vitest";

import {
  PASTED_TEXT_NAME,
  PASTE_CHARS,
  PASTE_LINES,
  attachmentsFromDroppedFiles,
  byteLength,
  composeMessage,
  fileAttachment,
  isAttachment,
  isLongPaste,
  optimisticFileAttachment,
  pastedTextFile,
  pastedTextNeedsFile,
  pasteAttachment,
  pasteSummary,
} from "../src/lib/composer-attachments.ts";
import { SEND_BODY_MAX_BYTES, jsonTextBytes } from "../shared/send-body-limit.ts";

describe("composer paste attachments", () => {
  it("classifies long character and line pastes without changing short text", () => {
    expect(isLongPaste("x".repeat(PASTE_CHARS - 1))).toBe(false);
    expect(isLongPaste("x".repeat(PASTE_CHARS))).toBe(true);
    expect(isLongPaste(Array.from({ length: PASTE_LINES }, () => "x").join("\n"))).toBe(true);
  });

  it("measures UTF-8 once and reports a useful summary", () => {
    const attachment = pasteAttachment("héllo\n世界");
    expect(attachment.size).toBe(byteLength(attachment.text));
    expect(attachment.size).toBeGreaterThan(attachment.text.length);
    expect(attachment.lines).toBe(2);
    expect(pasteSummary(attachment)).toMatch(/^2 lines, /);
  });

  it("composes attachment-only and mixed messages in a stable order", () => {
    const first = pasteAttachment("first");
    const second = pasteAttachment("second");
    expect(composeMessage("", [first])).toBe(
      '<pasted-text index="1">\nfirst\n</pasted-text>',
    );
    expect(composeMessage("  intro  ", [first, second])).toBe(
      'intro\n\n<pasted-text index="1">\nfirst\n</pasted-text>\n\n' +
        '<pasted-text index="2">\nsecond\n</pasted-text>',
    );
  });

  it("keeps unusual file paths inside the attachment attribute", () => {
    const file = fileAttachment("report.txt", '/tmp/a"&<>\t\n\r.txt', 42);
    expect(composeMessage("", [file])).toBe(
      '<attached-file path="/tmp/a&quot;&amp;&lt;&gt;&#9;&#10;&#13;.txt" name="report.txt" />',
    );
  });

  it("preserves drop order and falls back to small pathless text", async () => {
    const dropped = [
      {
        name: "on-disk.md",
        size: 12,
        type: "text/markdown",
        path: "/tmp/on-disk.md",
        text: async () => "not read",
      },
      {
        name: "browser.txt",
        size: 7,
        type: "text/plain",
        path: "",
        text: async () => "browser",
      },
      {
        name: "image.png",
        size: 10,
        type: "image/png",
        path: "",
        text: async () => "not text",
      },
    ];

    const result = await attachmentsFromDroppedFiles(dropped, (file) => file.path);
    expect(result.attachments.map((attachment) => attachment.kind)).toEqual(["file", "paste"]);
    expect(result.attachments[0]).toMatchObject({
      kind: "file",
      name: "on-disk.md",
      path: "/tmp/on-disk.md",
    });
    expect(result.attachments[1]).toMatchObject({ kind: "paste", text: "browser" });
    expect(result.rejectedNames).toEqual(["image.png"]);
  });

  it("rejects malformed persisted attachments", () => {
    expect(isAttachment({ kind: "paste", id: "a", text: "ok", size: 2, lines: 1 })).toBe(true);
    expect(
      isAttachment({ kind: "file", id: "f", name: "notes.txt", path: "/tmp/notes.txt", size: 2 }),
    ).toBe(true);
    expect(isAttachment({ kind: "paste", id: "a", text: "missing size" })).toBe(false);
    expect(isAttachment({ kind: "file", id: "a", text: "wrong kind", size: 2 })).toBe(false);
    expect(isAttachment({ kind: "file", id: "f", name: "empty", path: "", size: 0 })).toBe(false);
  });

  // #5954: the desktop app folded a 35,000-line paste into the words of one
  // send; the route reads at most SEND_BODY_MAX_BYTES and refused the request,
  // and the draft came back with no explanation.
  it("keeps a pasted log too big for one request out of the words, and uploads it as a file", () => {
    const pasted = "2026-12-02 07:14:22 INFO worker-3 handled a request in 12ms\n".repeat(35_000);
    const typed = "look at this";
    // folded into the words, this message is one the send route refuses
    expect(pastedTextNeedsFile(pasted)).toBe(true);
    expect(jsonTextBytes(composeMessage(typed, [pasteAttachment(pasted)])))
      .toBeGreaterThan(SEND_BODY_MAX_BYTES);
    // the same text now takes the durable upload a picked file takes, so the
    // send carries a path and the bot opens the whole file
    const file = pastedTextFile(pasted);
    expect({ name: file.name, type: file.type, size: file.size })
      .toEqual({ name: PASTED_TEXT_NAME, type: "text/plain", size: byteLength(pasted) });
    const chip = optimisticFileAttachment(file);
    expect(chip).toMatchObject({ kind: "file", name: PASTED_TEXT_NAME, size: file.size, uploading: true });
    const sent = composeMessage(typed, [chip!]);
    expect(sent).toContain(`name="${PASTED_TEXT_NAME}"`);
    expect(jsonTextBytes(sent)).toBeLessThan(SEND_BODY_MAX_BYTES);
    // the ceiling is about size alone: a smaller wall of text still folds
    // into the words as a paste chip, exactly as before
    const shortLog = "line of a log\n".repeat(400);
    expect(isLongPaste(shortLog)).toBe(true);
    expect(pastedTextNeedsFile(shortLog)).toBe(false);
  });
});
