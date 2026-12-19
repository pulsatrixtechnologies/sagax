// docs/ui-schema.md is generated from this registry (pnpm gen:ui-schema,
// scripts/gen-ui-schema.mjs, #8627). This test fails while the file drifts
// from the registry, the way a generated doc stays honest.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { missingLocaleKeys, renderUiSchemaDoc } from "../../../scripts/gen-ui-schema.mjs";
import { ZONE_REGISTRY } from "./registry";

const REPO = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, REPO), "utf8");

describe("docs/ui-schema.md", () => {
  it("matches the zone registry", () => {
    const en = JSON.parse(read("src/locales/en.json"));
    const fr = JSON.parse(read("src/locales/fr.json"));
    const expected = renderUiSchemaDoc(ZONE_REGISTRY, missingLocaleKeys(ZONE_REGISTRY, en, fr));
    expect(read("docs/ui-schema.md")).toBe(expected);
  });
});