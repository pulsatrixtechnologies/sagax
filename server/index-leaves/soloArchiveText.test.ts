// The solo turn text (server/index-leaves/soloArchiveText.ts): an archive
// keeps its manifest, and an engine that has no file tools of its own is
// handed the text of a small upload inside the message itself. That is the
// only way an API engine learns what the person sent (OMB #7881): the path in
// the tag names a file it cannot open.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { attachedFilesInText, INLINE_TOTAL_MAX_BYTES } from "../attachments/attachment-staging.ts";
import { createSoloArchiveText } from "./soloArchiveText.ts";

const dir = mkdtempSync(join(tmpdir(), "sagax-solo-text-"));
const store = join(dir, "attachments");
mkdirSync(store);
const README = "0b5a3c1e-1111-4111-8111-111111111111.md";
const NOTES = "1c6b4d2f-4444-4444-8444-444444444444.txt";
const PACK = "2d7c5e30-5555-4555-8555-555555555555.zip";
const OLD = "3e8d6f41-6666-4666-8666-666666666666.md";
const MIDDLE = "4f9e7052-7777-4777-8777-777777777777.md";
const NEWEST = "5aaf8163-8888-4888-8888-888888888888.md";
/** Each under the per-file ceiling (100 KiB); all three over the turn's budget. */
const CHUNK = "a".repeat(90 * 1024);
writeFileSync(join(store, README), "# Ship the CSV export\nsecond line\n");
writeFileSync(join(store, NOTES), "deploy the staging build\n");
writeFileSync(join(store, PACK), Buffer.from([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]));
writeFileSync(join(store, OLD), `${CHUNK}\noldest\n`);
writeFileSync(join(store, MIDDLE), `${CHUNK}\nmiddle\n`);
writeFileSync(join(store, NEWEST), `${CHUNK}\nnewest\n`);
expect(CHUNK.length * 3).toBeGreaterThan(INLINE_TOTAL_MAX_BYTES);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const tag = (file: string, name: string) => `<attached-file path="${join(store, file)}" name="${name}" />`;

function host() {
  const notes: string[] = [];
  return {
    notes,
    host: {
      ATTACHMENTS_DIR: store,
      attachedFilesInText: (text: string, attachmentsDir: string) => attachedFilesInText(text, attachmentsDir),
      isArchiveAttachment: (file: string) => /\.(zip|tar|tgz|7z)$/i.test(file),
      storedArchiveManifest: () => ({ status: "ok", kind: "zip", files: 2, totalBytes: 40, entries: [], truncated: false, skipped: [], skippedCount: 0 }),
      localExtractedPath: (path: string) => path.replace(/\.zip$/, "-pack"),
      archiveInlineTexts: () => [],
      archiveNote: (input: { name: string }) => { notes.push(input.name); return `<attached-archive name="${input.name}" status="ok" />`; },
    },
  };
}

describe("solo turn text for an engine without file tools", () => {
  it("carries a small text upload in the message, tag kept", () => {
    const h = host();
    const soloArchiveText = createSoloArchiveText(() => h.host);
    const out = soloArchiveText(`here you go\n\n${tag(README, "README.md")}`, true);
    expect(out.annotated).toBe(true);
    expect(out.text).toContain(tag(README, "README.md"));
    expect(out.text).toContain(`<attached-file-content name="README.md">\n# Ship the CSV export\nsecond line\n\n</attached-file-content>`);
    expect(h.notes).toEqual([]);
  });

  it("changes nothing for an engine that opens the file itself", () => {
    const h = host();
    const soloArchiveText = createSoloArchiveText(() => h.host);
    const text = `${tag(README, "README.md")}`;
    expect(soloArchiveText(text)).toEqual({ text, annotated: false });
    expect(soloArchiveText(text, false)).toEqual({ text, annotated: false });
  });

  it("spends one turn budget from the newest upload backwards", () => {
    const h = host();
    const soloArchiveText = createSoloArchiveText(() => h.host);
    const out = soloArchiveText([tag(OLD, "oldest.md"), tag(MIDDLE, "middle.md"), tag(NEWEST, "newest.md")].join("\n\n"), true);
    expect(out.text).toContain(`<attached-file-content name="newest.md">`);
    expect(out.text).toContain(`${CHUNK}\nnewest\n\n</attached-file-content>`);
    expect(out.text).toContain(`<attached-file-content name="middle.md">`);
    expect(out.text).not.toContain(`<attached-file-content name="oldest.md">`);
  });

  it("leaves a file too big for the per-file ceiling to the tags alone", () => {
    const h = host();
    const soloArchiveText = createSoloArchiveText(() => h.host);
    const huge = "6bbf9274-9999-4999-8999-999999999999.md";
    writeFileSync(join(store, huge), "b".repeat(100 * 1024 + 1));
    const out = soloArchiveText(tag(huge, "huge.md"), true);
    expect(out).toEqual({ text: tag(huge, "huge.md"), annotated: false });
  });

  it("keeps the archive's manifest block, and never inlines the archive itself", () => {
    const h = host();
    const soloArchiveText = createSoloArchiveText(() => h.host);
    const out = soloArchiveText(tag(PACK, "project.zip"), true);
    expect(h.notes).toEqual(["project.zip"]);
    expect(out.text).toContain(`<attached-archive name="project.zip" status="ok" />`);
    expect(out.text).not.toContain("<attached-file-content");
  });
});
