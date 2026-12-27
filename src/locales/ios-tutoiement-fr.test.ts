import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

// #10658: the French of the iPhone, iPad and watch catalogs speaks with « tu »,
// like the web catalog (chat-tutoiement-fr.test.ts). No « vous », « votre »,
// « vos », « vôtre », no verb in -ez, no imperative « Faites » or « Dites ».

const IOS = fileURLToPath(new URL("../../ios", import.meta.url));
const VOUS = /(^|[^\p{L}])(vous|votre|vos|vôtre|vôtres|veuillez)(?![\p{L}])/iu;
const EZ = /(?<![\p{L}])\p{L}+i?ez(?![\p{L}])/giu;
const PLURAL_IMPERATIVE = /(^|[.!?:] )(faites|dites) /iu;
const NOT_A_VERB = new Set(["chez", "assez", "nez", "rez"]);

// Two or more people, where the plural is the right word.
const PLURAL_ON_PURPOSE = new Set([
  // the person and the other one: « vos groupes et conversations » in common
  "Files you and this person share in your groups and conversations show up here.",
]);

interface Localization {
  stringUnit?: { value?: unknown };
  [key: string]: unknown;
}

function values(node: unknown): string[] {
  if (!node || typeof node !== "object") return [];
  return Object.entries(node as Localization).flatMap(([key, child]) =>
    key === "value" && typeof child === "string" ? [child] : values(child),
  );
}

function catalogs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith(".") || entry.name === "build" ? [] : catalogs(path);
    return entry.name.endsWith(".xcstrings") ? [path] : [];
  });
}

it("fr: the iOS and watchOS catalogs use tu, never vous / votre / vos nor a verb in -ez", () => {
  const files = catalogs(IOS);
  expect(files.map((file) => relative(IOS, file).split("\\").join("/"))).toContain("App/Localizable.xcstrings");
  const bad = files.flatMap((file) => {
    const { strings } = JSON.parse(readFileSync(file, "utf8")) as { strings: Record<string, { localizations?: { fr?: unknown } }> };
    return Object.entries(strings)
      .filter(([key]) => !PLURAL_ON_PURPOSE.has(key))
      .flatMap(([key, entry]) =>
        values(entry.localizations?.fr)
          .filter(
            (value) =>
              VOUS.test(value) ||
              PLURAL_IMPERATIVE.test(value) ||
              [...value.matchAll(EZ)].some((match) => !NOT_A_VERB.has(match[0].toLowerCase())),
          )
          .map((value) => `${relative(IOS, file)}: ${key}: ${value}`),
      );
  });
  expect(bad).toEqual([]);
});
