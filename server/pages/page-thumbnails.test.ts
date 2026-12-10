// A page's still: the outer document declares its charset (accents were drawn
// as "FermÃ©s" without it), and stills made before that fix are not served.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { PageRecord, PageVersionRecord } from "./page-record-types.ts";
import { PageThumbnails, type ThumbnailCapture } from "./page-thumbnails.ts";

const page: PageRecord = {
  id: "page_thumb_charset", botId: "bot1", threadId: "t1", createdAt: 1, updatedAt: 1,
  status: "draft", access: "link", expiresAt: null, currentVersion: 1,
  versions: [], history: [],
};
const version: PageVersionRecord = { n: 1, kind: "html", title: "Fermés", bytes: 0, createdAt: 1, state: "proposed", botId: "bot1" };
const target = { page, version };
const source = () => "<!doctype html><body><h1>Dossiers fermés</h1></body>";

describe("page stills", () => {
  it("declares utf-8 in the outer document, for a title with accents", async () => {
    const thumbnails = new PageThumbnails(mkdtempSync(join(tmpdir(), "sagax-still-")));
    let outer: string | null = null;
    const capture: ThumbnailCapture = async (document) => {
      outer = document();
      return Buffer.from("still");
    };
    await thumbnails.get(target, { theme: "light" }, "fr", source, capture);
    expect(outer).not.toBeNull();
    expect(outer!.startsWith('<!doctype html><meta charset="utf-8">')).toBe(true);
    // the accents travel in the frame's srcdoc, which the charset now reads right
    expect(outer!).toContain("Dossiers ferm");
  });

  it("draws a new still where one made before the charset fix is on disk", async () => {
    const directory = mkdtempSync(join(tmpdir(), "sagax-still-"));
    // the key of a still made before the fix (no format part), as it was built then
    const oldVariant = createHash("sha256").update(JSON.stringify(["light", "application", "", "fr", ""])).digest("hex");
    const folder = join(directory, page.id, `thumbnails-${version.n}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${oldVariant}.jpg`), Buffer.from("garbled still"));
    let drawn = 0;
    const capture: ThumbnailCapture = async () => {
      drawn++;
      return Buffer.from("fresh still");
    };
    const result = await new PageThumbnails(directory).get(target, { theme: "light" }, "fr", source, capture);
    expect(drawn).toBe(1);
    expect(result?.image.toString()).toBe("fresh still");
  });
});
