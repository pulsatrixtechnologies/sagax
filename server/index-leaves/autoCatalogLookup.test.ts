import { describe, expect, it } from "vitest";

import { createAutoCatalogLookup } from "./autoCatalogLookup.ts";

const row = (id: string, modalities: Record<string, unknown>) => ({
  [id]: { models: { m: { name: "M", reasoning: true, modalities } } },
});

const lookupFor = (providers: Record<string, unknown>) =>
  createAutoCatalogLookup(() => ({ autoCatalogMemo: new Map(), autoModelCatalog: { get: () => ({ providers }) }, AUTO_CATALOG_PROVIDERS: {} }) as never);

describe("the catalogue tells the list which models hear and speak", () => {
  it("reads the audio modalities off the row", () => {
    const facts = lookupFor(row("p", { input: ["text", "audio"], output: ["text", "audio"] }))("p", "m");
    expect(facts).toMatchObject({ vision: false, listens: true, speaks: true });
  });

  it("reads a listed input without audio as not listening, and no output list as unknown", () => {
    const facts = lookupFor(row("p", { input: ["text"] }))("p", "m");
    expect(facts?.listens).toBe(false);
    expect(facts?.speaks).toBeUndefined();
  });
});