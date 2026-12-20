import { linkSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { chatUserContent } from "../drivers/chat-images.ts";
import { claudeUserMessage } from "../drivers/claude/messages.ts";
import { readPiPromptImages } from "../drivers/pi.ts";
import { attachmentChunks, inlineAttachmentText } from "./attachment-staging.ts";

it.skipIf(process.platform === "win32")("rejects a file replaced with a link before prompt building or staging", async () => {
  const root = mkdtempSync(join(tmpdir(), "reader-"));
  try {
    const path = join(root, "file.txt");
    const target = join(root, "outside");
    writeFileSync(target, "sample");
    symlinkSync(target, path);
    const images = [{ path, mime: "image/png" as const, bytes: 6 }];
    const turn = { text: "", threadId: "demo", images };
    expect.soft(() => chatUserContent(turn)).toThrow("No such attachment");
    expect.soft(() => readPiPromptImages(turn)).toThrow("No such attachment");
    expect.soft(() => claudeUserMessage("", images)).toThrow("No such attachment");
    const file = { file: "file.txt", name: "file.txt", serverPath: path, bytes: 6, start: 0, end: 1 };
    expect.soft(inlineAttachmentText(file, { left: 100 })).toBeNull();
    await expect(attachmentChunks(file, 4).next()).rejects.toThrow("No such attachment");
  } finally {
    rmSync(root, { recursive: true });
  }
});

it("reads a file that has a second name elsewhere, in prompt building and staging", async () => {
  const root = mkdtempSync(join(tmpdir(), "reader-"));
  try {
    const path = join(root, "file.txt");
    writeFileSync(path, "sample");
    linkSync(path, join(root, "second-name"));
    const images = [{ path, mime: "image/png" as const, bytes: 6 }];
    const turn = { text: "", threadId: "demo", images };
    expect.soft(() => chatUserContent(turn)).not.toThrow("No such attachment");
    expect.soft(() => readPiPromptImages(turn)).not.toThrow("No such attachment");
    expect.soft(() => claudeUserMessage("", images)).not.toThrow("No such attachment");
    const file = { file: "file.txt", name: "file.txt", serverPath: path, bytes: 6, start: 0, end: 1 };
    expect.soft(inlineAttachmentText(file, { left: 100 })).toContain("sample");
    expect((await attachmentChunks(file, 4).next()).value).toMatchObject({ offset: 0, final: false });
  } finally {
    rmSync(root, { recursive: true });
  }
});
