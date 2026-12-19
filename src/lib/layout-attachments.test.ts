// #8699: in the grok layout the message box applies the ceilings that app
// publishes for one message (its help page on files, read 2026-12-19): 20
// attachments, 25 MB for one image. Every other layout keeps the shared
// ceilings of composer-attachments.ts alone (32 images, 32 MB for one), and
// nothing here is a ceiling of the server.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cancelAttachmentUpload, startAttachmentUpload } from "./attachment-uploads.ts";
import { IMAGE_MAX_BYTES, MESSAGE_IMAGE_MAX_COUNT, type Attachment } from "./composer-attachments.ts";
import { appendDraftAttachments, getDraftAttachments } from "./drafts.ts";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUTS, interfaceLayoutChoice, type InterfaceLayoutId } from "./interface-layout.ts";
import { activeAttachmentCeilings, assertLayoutAttachment, attachmentCeilingsFor, fitLayoutAttachments } from "./layout-attachments.ts";
import en from "../locales/en.json";
import fr from "../locales/fr.json";

const MB = 1024 * 1024;
const others = INTERFACE_LAYOUT_IDS.filter((id) => id !== "grok");
const grok = attachmentCeilingsFor("grok")!;
const COUNT_NOTICE = "A message can hold at most 20 attachments.";
const IMAGE_NOTICE = "An image can be at most 25 MB.";

let store: Pick<Storage, "getItem" | "setItem">;
let sequence = 0;
let draft: string;
beforeEach(() => {
  const values = new Map<string, string>();
  store = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
  vi.stubGlobal("localStorage", store);
  draft = `layout-ceilings-${sequence++}`;
});
afterEach(() => {
  for (const attachment of getDraftAttachments(store, draft)) cancelAttachmentUpload(attachment.id);
  interfaceLayoutChoice.set("sagax");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const held = (index: number, kind: "file" | "image" = "file"): Attachment => kind === "image"
  ? { kind: "image", id: `held-${index}`, path: `/attachments/held-${index}.png`, name: `held-${index}.png`, size: 10, mime: "image/png" }
  : { kind: "file", id: `held-${index}`, path: `/attachments/held-${index}.pdf`, name: `held-${index}.pdf`, size: 10 };
const many = (count: number, kind: "file" | "image" = "file") => Array.from({ length: count }, (_, index) => held(index, kind));
/** A picked file of a given size, without holding that many bytes. */
const sized = (name: string, type: string, size: number): File => {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
};
const ids = () => getDraftAttachments(store, draft).map((attachment) => attachment.id);
/** Starts the upload and reports what the intake did with it; the request itself never answers. */
const start = async (file: File, image: boolean): Promise<{ refused: string | null; chips: number }> => {
  let refused: string | null = null;
  void startAttachmentUpload(draft, file, image).catch((error: Error) => { refused = error.message; });
  await Promise.resolve();
  await Promise.resolve();
  return { refused, chips: ids().length };
};

describe("the attachments slot", () => {
  it("gives the published ceilings to the grok layout only", () => {
    expect(INTERFACE_LAYOUTS.grok.attachments).toBe("grok");
    expect(grok).toEqual({ perMessage: 20, imageBytes: 25 * MB });
    for (const id of others) {
      expect(INTERFACE_LAYOUTS[id].attachments, id).toBe("sagax");
      expect(attachmentCeilingsFor(INTERFACE_LAYOUTS[id].attachments), id).toBeNull();
    }
  });

  it("is narrower than what the server takes, so it never asks the server for more", () => {
    expect(grok.imageBytes).toBeLessThan(IMAGE_MAX_BYTES);
    expect(grok.perMessage).toBeLessThan(MESSAGE_IMAGE_MAX_COUNT);
  });

  it("follows the layout the person wears", () => {
    expect(activeAttachmentCeilings()).toBeNull();
    interfaceLayoutChoice.set("grok");
    expect(activeAttachmentCeilings()).toEqual(grok);
    for (const id of others) {
      interfaceLayoutChoice.set(id);
      expect(activeAttachmentCeilings(), id).toBeNull();
    }
  });

  it("says its two refusals in the language catalogs", () => {
    expect(en["composer.attachLimit.count"].replace("{count}", "20")).toBe(COUNT_NOTICE);
    expect(en["composer.attachLimit.image"].replace("{size}", "25")).toBe(IMAGE_NOTICE);
    expect(fr["composer.attachLimit.count"]).toContain("{count}");
    expect(fr["composer.attachLimit.image"]).toContain("{size}");
  });
});

describe("the count of one message", () => {
  const pdf = { type: "application/pdf", size: 10 };

  it("takes the twentieth attachment and refuses the twenty-first with the notice", () => {
    expect(() => assertLayoutAttachment(grok, pdf, many(19))).not.toThrow();
    expect(() => assertLayoutAttachment(grok, pdf, many(20))).toThrow(COUNT_NOTICE);
    try {
      assertLayoutAttachment(grok, pdf, many(20));
    } catch (error) {
      expect(error).toMatchObject({ status: 413 });
    }
  });

  it("counts files and images together, not a long paste or a quoted passage", () => {
    const mixed = [...many(10), ...many(10, "image").map((image) => ({ ...image, id: `i-${image.id}` }))];
    expect(() => assertLayoutAttachment(grok, pdf, mixed)).toThrow(COUNT_NOTICE);
    const paste: Attachment = { kind: "paste", id: "p", text: "words", size: 5, lines: 1 };
    expect(() => assertLayoutAttachment(grok, pdf, [...many(19), paste])).not.toThrow();
  });

  it("adds no count without ceilings", () => {
    expect(() => assertLayoutAttachment(null, pdf, many(40))).not.toThrow();
  });

  it("keeps the attachments that fit, in order, and names the count for the rest", () => {
    const next = [{ ...held(100), id: "a" }, { ...held(101), id: "b" }, { ...held(102), id: "c" }];
    expect(fitLayoutAttachments(grok, many(17), next)).toMatchObject({ kept: next, notice: null });
    const fit = fitLayoutAttachments(grok, many(18), next);
    expect(fit.kept.map((attachment) => attachment.id)).toEqual(["a", "b"]);
    expect(fit.notice).toBe(COUNT_NOTICE);
    expect(fitLayoutAttachments(null, many(40), next)).toMatchObject({ kept: next, notice: null });
  });
});

describe("the size of one image", () => {
  it("takes an image of exactly 25 MB and refuses one byte more with the notice", () => {
    expect(() => assertLayoutAttachment(grok, { type: "image/png", size: 25 * MB }, [])).not.toThrow();
    expect(() => assertLayoutAttachment(grok, { type: "image/png", size: 25 * MB - 1 }, [])).not.toThrow();
    expect(() => assertLayoutAttachment(grok, { type: "image/png", size: 25 * MB + 1 }, [])).toThrow(IMAGE_NOTICE);
  });

  it("leaves a document or a video at its shared ceiling", () => {
    expect(() => assertLayoutAttachment(grok, { type: "application/pdf", size: 200 * MB }, [])).not.toThrow();
    expect(() => assertLayoutAttachment(grok, { type: "video/mp4", size: 900 * MB }, [])).not.toThrow();
  });
});

describe("the message box's intake (startAttachmentUpload)", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
  });

  it("grok: the twentieth file is attached, the twenty-first is refused before any upload", async () => {
    interfaceLayoutChoice.set("grok");
    appendDraftAttachments(draft, many(19));
    expect(await start(new File(["a"], "twenty.pdf", { type: "application/pdf" }), false)).toEqual({ refused: null, chips: 20 });
    const calls = vi.mocked(globalThis.fetch).mock.calls.length;
    expect(await start(new File(["b"], "twenty-one.pdf", { type: "application/pdf" }), false)).toEqual({ refused: COUNT_NOTICE, chips: 20 });
    expect(await start(new File(["c"], "twenty-one.png", { type: "image/png" }), true)).toEqual({ refused: COUNT_NOTICE, chips: 20 });
    expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(calls);
  });

  it("grok: an image just under 25 MB is attached, one just over is refused", async () => {
    interfaceLayoutChoice.set("grok");
    expect(await start(sized("under.png", "image/png", 25 * MB - 1), true)).toEqual({ refused: null, chips: 1 });
    expect(await start(sized("over.png", "image/png", 25 * MB + 1), true)).toEqual({ refused: IMAGE_NOTICE, chips: 1 });
  });

  it.each(others)("%s: the shared ceilings alone, as before (21 files, a 26 MB image, 32 MB refused)", async (id: InterfaceLayoutId) => {
    interfaceLayoutChoice.set(id);
    appendDraftAttachments(draft, many(20));
    expect(await start(new File(["a"], "twenty-one.pdf", { type: "application/pdf" }), false)).toEqual({ refused: null, chips: 21 });
    expect(await start(sized("large.png", "image/png", 26 * MB), true)).toEqual({ refused: null, chips: 22 });
    const over = await start(sized("huge.png", "image/png", IMAGE_MAX_BYTES + 1), true);
    expect(over.chips).toBe(22);
    expect(over.refused).toMatch(/exceeds 32 MB/);
  });
});
