// Attachments where the bot's tools run (server/attachments/attachment-staging.ts): the
// tag the bot sees names the copy in its target, small text files come
// inline, and only the speaker's own uploads are ever copied.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { attachedFilesInText, attachmentChunks, attachmentIsTheirs, displayName, inlineAttachmentText, INLINE_TOTAL_MAX_BYTES, stageMissingImages, stageTurnAttachments, targetPath } from "./attachment-staging.ts";

const dir = mkdtempSync(join(tmpdir(), "sagax-staging-"));
const store = join(dir, "attachments");
mkdirSync(store);
const README = "0b5a3c1e-1111-4111-8111-111111111111.md";
const CONF = "1c6b4d2f-4444-4444-8444-444444444444.conf";
const PS1 = "3e8d6f41-6666-4666-8666-666666666666.ps1";
const PNG = "2d7c5e30-5555-4555-8555-555555555555.png";
const PDF = "9d1e2f3a-2222-4222-8222-222222222222.pdf";
const LARGE = "8c1d2e3f-3333-4333-8333-333333333333.pdf";
const HUGE = "7ac0a385-aaaa-4aaa-8aaa-aaaaaaaaaaaa.md";
const LARGE_BYTES = Buffer.alloc(1024 * 1024 + 17, 0x5a);
writeFileSync(join(store, README), "# Hello\nworld\n");
writeFileSync(join(store, CONF), "worker_processes 1;\n");
writeFileSync(join(store, PS1), "Write-Output 'ok'\n");
writeFileSync(join(store, PNG), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]));
writeFileSync(join(store, PDF), Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0x01]));
writeFileSync(join(store, LARGE), LARGE_BYTES);
writeFileSync(join(store, HUGE), "c".repeat(100 * 1024 + 1));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const tag = (file: string, name: string) => `<attached-file path="${join(store, file)}" name="${name}" />`;

describe("attachments in a turn", () => {
  it("finds only app-owned standalone tags", () => {
    const text = ["read these", tag(README, "README.md"), tag(PDF, "spec.pdf"), "`" + tag(README, "quoted") + "`", `<attached-file path="/etc/passwd" name="x" />`].join("\n\n");
    const files = attachedFilesInText(text, store);
    expect(files.map((file) => file.name)).toEqual(["README.md", "spec.pdf"]);
  });

  it("copies a pasted image into the server environment like any other file (#5134)", () => {
    const text = `<attached-image path="${join(store, PNG)}" name="shot.png" />`;
    const files = attachedFilesInText(text, store);
    expect(files.map((file) => file.name)).toEqual(["shot.png"]);
    const out = stageTurnAttachments(text, files, { kind: "user-sandbox" });
    expect(out.text).toContain(`<attached-file path="/workspace/attachments/2d7c5e30-shot.png" name="shot.png" />`);
    expect(out.staged.map((file) => file.file)).toEqual([PNG]);
    expect(out.text).not.toContain(store);
  });

  it("still names the workspace copy after vision has taken the image tag off the prompt (#5134)", () => {
    const source = `look\n\n<attached-image path="${join(store, PNG)}" name="shot.png" />`;
    const provider = "look";
    const out = stageMissingImages(provider, source, store, { kind: "user-sandbox" }, []);
    expect(out.text).toContain(`<attached-file path="/workspace/attachments/2d7c5e30-shot.png" name="shot.png" />`);
    expect(out.staged.map((file) => file.file)).toEqual([PNG]);
    expect(stageMissingImages(source, source, store, { kind: "user-sandbox" }, []).staged).toEqual([]);
  });

  it("inlines a small config file the same way as other text (#5005)", () => {
    const text = tag(CONF, "nginx.conf");
    const out = stageTurnAttachments(text, attachedFilesInText(text, store), { kind: "user-sandbox" });
    expect(out.text).toContain(`<attached-file path="/workspace/attachments/1c6b4d2f-nginx.conf" name="nginx.conf" />`);
    expect(out.text).toContain("<attached-file-content name=\"nginx.conf\">\nworker_processes 1;\n");
  });

  it("inlines a small administration script the same way (#6638)", () => {
    const text = tag(PS1, "script.ps1");
    const out = stageTurnAttachments(text, attachedFilesInText(text, store), { kind: "user-sandbox" });
    expect(out.text).toContain("<attached-file-content name=\"script.ps1\">\nWrite-Output 'ok'\n");
  });

  it("hands one file's content block to a caller that budgets a whole turn itself", () => {
    const [conf] = attachedFilesInText(tag(CONF, "nginx.conf"), store);
    const [readme] = attachedFilesInText(tag(README, "README.md"), store);
    const budget = { left: 30 };
    expect(inlineAttachmentText(readme!, budget)).toBe(`<attached-file-content name="README.md">\n# Hello\nworld\n\n</attached-file-content>`);
    expect(budget.left).toBe(30 - Buffer.byteLength("# Hello\nworld\n"));
    // the budget spent on the turn's newest file leaves the older one a tag
    expect(inlineAttachmentText(conf!, budget)).toBeNull();
    // never a picture, and never a text file past the per-file ceiling
    expect(inlineAttachmentText(attachedFilesInText(tag(PNG, "shot.png"), store)[0]!, { left: INLINE_TOTAL_MAX_BYTES })).toBeNull();
    expect(inlineAttachmentText(attachedFilesInText(tag(HUGE, "huge.md"), store)[0]!, { left: INLINE_TOTAL_MAX_BYTES })).toBeNull();
  });

  it("points the bot at the server environment copy and inlines small text", () => {
    const text = `look\n\n${tag(README, "README.md")}`;
    const out = stageTurnAttachments(text, attachedFilesInText(text, store), { kind: "user-sandbox" });
    expect(out.text).toContain(`<attached-file path="/workspace/attachments/0b5a3c1e-README.md" name="README.md" />`);
    expect(out.text).toContain("<attached-file-content name=\"README.md\">\n# Hello\nworld\n");
    expect(out.text).not.toContain(store);
    expect(out.staged.map((file) => file.file)).toEqual([README]);
  });

  it("points the bot at the desktop's own folder, per platform", () => {
    const text = tag(PDF, "spec.pdf");
    const [file] = attachedFilesInText(text, store);
    expect(targetPath(file!, { kind: "user-desktop", attachmentsDir: "C:\\Users\\ada\\AppData\\Local\\Temp\\Sagax\\attachments", platform: "win32" }))
      .toBe("C:\\Users\\ada\\AppData\\Local\\Temp\\Sagax\\attachments\\9d1e2f3a-spec.pdf");
    const out = stageTurnAttachments(text, [file!], { kind: "user-desktop", attachmentsDir: "/Users/ada/Library/Caches/Sagax/attachments", platform: "darwin" });
    expect(out.text).toBe(`<attached-file path="/Users/ada/Library/Caches/Sagax/attachments/9d1e2f3a-spec.pdf" name="spec.pdf" />`);
  });

  it("without a target, still inlines text and names no path", () => {
    const text = tag(README, "README.md");
    const out = stageTurnAttachments(text, attachedFilesInText(text, store), null);
    expect(out.text).toContain(`<attached-file name="README.md" />`);
    expect(out.text).toContain("# Hello");
    expect(out.staged).toEqual([]);
  });

  it("is the speaker's only when the first message naming it is theirs", () => {
    expect(attachmentIsTheirs("pr_ada", [])).toBe(true);
    expect(attachmentIsTheirs("PR_ADA", [{ person: "pr_ada", at: 1 }, { person: "pr_bob", at: 2 }])).toBe(true);
    expect(attachmentIsTheirs("pr_bob", [{ person: "pr_ada", at: 1 }, { person: "pr_bob", at: 2 }])).toBe(false);
    // a bot quoting it is not an owner; nobody-known references fail closed
    expect(attachmentIsTheirs("pr_bob", [{ at: 0 }, { person: "pr_ada", at: 1 }])).toBe(false);
    expect(attachmentIsTheirs("pr_bob", [{ at: 0 }])).toBe(false);
  });

  it("keeps names safe as one path component", () => {
    expect(displayName("../../etc/passwd", README)).toBe("passwd.md");
    expect(displayName("notes.txt", README)).toBe("notes.txt.md");
    expect(displayName("a<b>:c?.md", README)).toBe("a_b__c_.md");
  });

  it("chunks a file for copying", async () => {
    const [file] = attachedFilesInText(tag(PDF, "spec.pdf"), store);
    const chunks: { offset: number; data: Buffer; final: boolean }[] = [];
    for await (const chunk of attachmentChunks(file!, 4)) chunks.push(chunk);
    expect(chunks.map((chunk) => [chunk.offset, chunk.data.length, chunk.final])).toEqual([[0, 4, false], [4, 2, true]]);
  });

  it("reconstructs a large desktop transfer exactly from bounded ordered chunks", async () => {
    const [file] = attachedFilesInText(tag(LARGE, "large.pdf"), store);
    const chunks: { offset: number; data: Buffer; final: boolean }[] = [];
    for await (const chunk of attachmentChunks(file!, 48 * 1024)) chunks.push(chunk);
    expect(chunks.every((chunk) => chunk.data.length <= 48 * 1024)).toBe(true);
    expect(chunks.map((chunk) => chunk.offset)).toEqual(chunks.map((_, index) => index * 48 * 1024));
    expect(chunks.filter((chunk) => chunk.final)).toHaveLength(1);
    expect(chunks.at(-1)?.final).toBe(true);
    expect(Buffer.concat(chunks.map((chunk) => chunk.data))).toEqual(LARGE_BYTES);
  });
});
