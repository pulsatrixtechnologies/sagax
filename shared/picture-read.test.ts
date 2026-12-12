// The menu, the composer and the turn share one answer: a row with no
// pictures flag is not a photo model when the catalogue says it cannot
// read pictures. An announced flag wins. A row the catalogue does not
// classify stays unmarked.
import { describe, expect, it } from "vitest";
import { modelReadsPictures, withCatalogPictures } from "./picture-read.ts";

const catalog = (_driver: string, id: string) => {
  if (id === "nimbus-eye") return { vision: false as const };
  if (id === "nimbus-large") return { vision: true as const };
  return undefined;
};

describe("the catalogue's picture answer", () => {
  it("marks a silent row the catalogue says cannot read pictures, and leaves an announced flag", () => {
    const source = {
      driverKind: "codex",
      models: {
        options: [
          { id: "nimbus-eye", label: "Nimbus Eye" },
          { id: "nimbus-large", label: "Nimbus Large" },
          { id: "acme-quiet", label: "Acme Quiet" },
          { id: "announced", label: "Announced", images: true },
          { id: "blind", label: "Blind", images: false },
        ],
      },
    };
    const [engine] = withCatalogPictures([source], catalog);
    const row = (id: string) => engine!.models!.options!.find((option) => option.id === id)!;
    expect(row("nimbus-eye").images).toBe(false);
    expect(row("nimbus-large").images).toBeUndefined();
    expect(row("acme-quiet").images).toBeUndefined();
    expect(row("announced").images).toBe(true);
    expect(row("blind").images).toBe(false);
    expect(source.models.options[0]!.images).toBeUndefined();
    expect(modelReadsPictures(row("nimbus-eye"), catalog("codex", "nimbus-eye"))).toBe(false);
    expect(modelReadsPictures({ images: true }, { vision: false })).toBe(true);
    expect(modelReadsPictures({ id: "acme-quiet" })).toBe(true);
    expect(modelReadsPictures(undefined, { vision: true })).toBe(false);
  });
});
