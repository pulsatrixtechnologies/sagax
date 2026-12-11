import { describe, expect, it } from "vitest";
import { setLocale } from "@/lib/i18n";
import {
  libraryAge,
  libraryFileByline,
  libraryFileKind,
  libraryKindLabel,
  libraryPageByline,
  libraryPageVersion,
  libraryWhen,
} from "@/lib/library-card";

const now = Date.parse("2026-12-07T15:00:00Z");
const version = (n: number, state: "proposed" | "published") => ({
  n, state, kind: "html" as const, title: "t", createdAt: 1, bytes: 1, botId: "b",
});

describe("library card helpers", () => {
  it("names a file's kind and a short age in English and French", () => {
    setLocale("en");
    expect(libraryFileKind({ name: "chart.png", mime: "image/png", available: true })).toBe("image");
    expect(libraryFileKind({ name: "report.pdf", mime: "application/pdf", available: true })).toBe("pdf");
    expect(libraryFileKind({ name: "export.zip", mime: "application/zip", available: true })).toBe("archive");
    // D-20261210-020: a page is called "Page" on every card
    expect(libraryKindLabel("page")).toBe("Page");
    expect(libraryAge(now - 2 * 3_600_000, now)).toBe("2 h");
    expect(libraryAge(now - 3 * 86_400_000, now)).toBe("3 d");
    setLocale("fr");
    expect(libraryKindLabel("file")).toBe("Fichier");
    expect(libraryAge(now - 2 * 3_600_000, now)).toBe("2 h");
    expect(libraryAge(now - 3 * 86_400_000, now)).toBe("3 j");
    expect(libraryAge(now - 10_000, now)).toBe("à l'instant");
    setLocale("en");
  });

  it("writes the card date with a weekday and a time", () => {
    const at = new Date(2026, 11, 7, 15, 1).getTime();
    setLocale("en");
    expect(libraryWhen(at)).toMatch(/Dec/);
    expect(libraryWhen(at)).toContain("7");
    expect(libraryWhen(at)).toMatch(/3:01|15:01/);
    setLocale("fr");
    expect(libraryWhen(at).toLowerCase()).toContain("déc");
    expect(libraryWhen(at)).toMatch(/15/);
    setLocale("en");
  });

  it("uses a neutral label for uploads and keeps known bot and page bylines", () => {
    setLocale("en");
    const nimbus = { id: "b", name: "Nimbus" };
    // Upload source metadata contains no sender, even when it includes a bot ID.
    expect(libraryFileByline({ source: "upload", botId: "other" }, { cardBot: nimbus, bots: [] })).toEqual({ name: "Upload", botId: null });
    expect(libraryFileByline({ source: "upload" }, { cardBot: null, bots: [] }).name).toBe("Upload");
    expect(libraryFileByline({ source: "written" }, { cardBot: nimbus, bots: [] })).toEqual({ name: "Nimbus", botId: "b" });
    expect(libraryFileByline({ source: "written", botId: "other" }, { cardBot: nimbus, bots: [] }).name).toBe("Bot wrote");
    expect(libraryPageByline({ botId: "b", sharedBy: "Quinn" }, { cardBot: nimbus, bots: [] })).toEqual({ name: "Quinn", botId: null });
  });

  it("previews the published version, else one that is not only a proposal", () => {
    expect(libraryPageVersion({ currentVersion: 3, versions: [version(1, "proposed")] })).toBe(3);
    expect(libraryPageVersion({ currentVersion: null, versions: [version(1, "proposed"), version(2, "published")] })).toBe(2);
    expect(libraryPageVersion({ currentVersion: null, versions: [version(4, "proposed")] })).toBe(4);
    expect(libraryPageVersion({ currentVersion: null, versions: [] })).toBeNull();
  });
});
