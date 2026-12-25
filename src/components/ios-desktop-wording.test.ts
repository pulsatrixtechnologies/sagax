// The iPad's desktop shell says what the desktop says: every label listed in
// ios/parity/desktop-wording.json carries, in ios/App/Localizable.xcstrings,
// the desktop catalog's own words in English and French (2026-11-03, iPad
// 1:1 audit). A locale that dropped a key shows the English, as t() does.
// A desktop rewording then fails here until the iPad follows.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { ANSWER_NOT_DELIVERED, TURN_CUT_BY_RESTART, TURN_NOT_RESUMED, TURN_NOT_RESUMED_NEWER } from "../../shared/restart-words";

const root = join(__dirname, "..", "..");
const read = (...path: string[]) => JSON.parse(readFileSync(join(root, ...path), "utf8"));
type Unit = { stringUnit?: { value?: string } };
type Localization = Unit & { substitutions?: Record<string, { variations?: { plural?: { other?: Unit } } }> };
const map = read("ios", "parity", "desktop-wording.json") as Record<string, string>;
const catalog = read("ios", "App", "Localizable.xcstrings") as {
  strings: Record<string, { localizations?: Record<string, Localization> }>;
};
const desktop = { en: read("src", "locales", "en.json"), fr: read("src", "locales", "fr.json") } as Record<string, Record<string, string>>;
const placeholders = (value: string) => value.replace(/\{\w+\}/g, "%@");
// A counted label (%lld) keeps plural forms: its "other" form is the one the
// desktop's flat sentence is compared with, every argument read as %@.
const flat = (loc: Localization | undefined) =>
  loc?.stringUnit?.value
    ?.replace(/%#@(\w+)@/g, (whole, name: string) => loc.substitutions?.[name]?.variations?.plural?.other?.stringUnit?.value ?? whole)
    .replace(/%arg|%(?:\d+\$)?lld/g, "%@");

describe("iPad desktop shell wording", () => {
  for (const [key, desktopKey] of Object.entries(map)) {
    if (key === "//") continue;
    it(`${key} = ${desktopKey}`, () => {
      const entry = catalog.strings[key];
      expect(entry, `${key} is in Localizable.xcstrings`).toBeDefined();
      for (const lang of ["en", "fr"] as const) {
        // A locale pack that dropped the key shows English, the same fallback as t().
        const translated = desktop[lang]![desktopKey];
        const want = translated ?? desktop.en![desktopKey];
        expect(desktop.en![desktopKey], `${desktopKey} in src/locales/en.json`).toBeTypeOf("string");
        const explicit = flat(entry?.localizations?.[lang]);
        const english = flat(entry?.localizations?.en) ?? key.replace(/%lld/g, "%@");
        // English with no catalog entry is the key. A dropped locale with no
        // iPad translation is that English. A locale that still has the key
        // must carry its own translation.
        const got = explicit ?? (translated === undefined ? english : (lang === "en" ? english : undefined));
        expect(got, `${key} (${lang})`).toBe(placeholders(want!));
      }
    });
  }

  // ServerText.catalogKey looks a server sentence up with a colon in place
  // of its em dash: a reworded sentence must keep its French on the phone.
  it("has the French of the server sentences that carry a dash", () => {
    const devices = readFileSync(join(root, "companion", "src", "devices.ts"), "utf8");
    const pairing = ["no pairing is in progress \u2014 open Phone settings on your computer", "too many incorrect codes \u2014 start pairing again"];
    for (const sentence of pairing) expect(devices).toContain(sentence);
    for (const sentence of [...pairing, TURN_CUT_BY_RESTART, TURN_NOT_RESUMED, TURN_NOT_RESUMED_NEWER, ANSWER_NOT_DELIVERED]) {
      const key = sentence.replaceAll(" \u2014 ", ": ");
      expect(catalog.strings[key]?.localizations?.fr?.stringUnit?.value, key).toBeTruthy();
    }
  });

  it("uses the shared localized license footer in both About views", () => {
    const desktopAbout = readFileSync(join(root, "ios", "App", "Desktop", "DesktopAbout.swift"), "utf8");
    const aboutPage = readFileSync(join(root, "ios", "App", "Features", "Settings", "AboutPage.swift"), "utf8");
    const key = desktop.en!["about.copyright"];
    expect(map[key!]).toBe("about.copyright");
    expect(aboutPage).toContain(`String(localized: "${key}", bundle: AppStrings.bundle)`);
    expect(aboutPage).toContain("AboutLicense.footer");
    expect(desktopAbout).toContain("Text(verbatim: AboutLicense.footer)");
  });

  // ios/parity/desktop-wording-sync.py never copies a desktop pt-br value
  // that still has an em or en dash over the iPad's own Portuguese.
  it("keeps every catalog value free of em and en dashes", () => {
    const dashed: string[] = [];
    for (const [key, entry] of Object.entries(catalog.strings)) {
      for (const [lang, unit] of Object.entries(entry.localizations ?? {})) {
        if (/[\u2013\u2014]/.test(unit.stringUnit?.value ?? "")) dashed.push(`${key} (${lang})`);
      }
    }
    expect(dashed).toEqual([]);
  });
});

// #5327: the soul is the bot's identity, persona and voice; a rule goes in
// Rules. The iPad never words the soul as rules, in a value, in a key a
// language without its own value falls back to, or in a sentence of its own.
describe("iPad soul wording (#5327)", () => {
  const asRules = /rules it never breaks|r\u00e8gles qu.il (n.enfreint|ne brise) jamais|regras que ele nunca quebra/i;

  it("never words the soul as the rules the bot never breaks", () => {
    const worded: string[] = [];
    for (const [key, entry] of Object.entries(catalog.strings)) {
      if (asRules.test(key)) worded.push(key);
      for (const [lang, unit] of Object.entries(entry.localizations ?? {})) {
        if (asRules.test(unit.stringUnit?.value ?? "")) worded.push(`${key} (${lang})`);
      }
    }
    expect(worded).toEqual([]);
    for (const key of Object.keys(map)) expect(asRules.test(key), key).toBe(false);
    for (const file of ["BotPanelMore.swift", "PersonaPagesInstructions.swift"]) {
      expect(readFileSync(join(root, "ios", "App", "Desktop", file), "utf8"), file).not.toMatch(asRules);
    }
  });

  it("says the desktop's soul intro, context and placeholder", () => {
    const keys = Object.fromEntries(Object.entries(map).map(([key, desktopKey]) => [desktopKey, key]));
    for (const desktopKey of ["botPanel.soul.intro", "botPanel.soul.context", "botPanel.soul.placeholder"]) {
      // the key is the desktop's English, so a language without its own value reads it
      expect(keys[desktopKey], desktopKey).toBe(desktop.en![desktopKey]);
    }
  });
});

// #4097: the desktop's shortcut labels became short words with a grey hint.
// The iPad sheet shows both (no precision lost), and the iPad's own buttons
// and menu items that once borrowed the long sentences keep their full
// action wording under their own keys.
describe("iPad keyboard shortcuts sheet (#4097)", () => {
  const sheet = readFileSync(join(root, "ios", "App", "Desktop", "DesktopShortcuts.swift"), "utf8");

  it("gives every row the desktop's grey hint when the desktop has one", async () => {
    const { SHORTCUT_GROUPS } = await import("@/lib/keyboard-shortcuts");
    const hinted = new Set([...sheet.matchAll(/hinted\("([\w-]+)"/g)].map((match) => match[1]));
    const desktopHinted = SHORTCUT_GROUPS.flatMap((group) => group.items)
      .filter((item) => item.hint !== undefined && !["settings", "zoom", "full-screen"].includes(item.id))
      .map((item) => item.id);
    expect(desktopHinted.length).toBeGreaterThan(0);
    for (const id of desktopHinted) expect(hinted.has(id), `${id} has its hint on the iPad`).toBe(true);
    // the new-line chord is the Send row's hint there too
    expect(sheet).toContain('text("shortcuts.hint.sendNewLine")');
    for (const key of ["shortcuts.hint.dictate", "shortcuts.hint.closePanel", "shortcuts.hint.sendNewLine"]) {
      expect(map[key], `${key} is copied to the iPad`).toBe(key);
    }
  });

  it("keeps the full wording of the iPad's own sidebar button, menu items and find button", () => {
    for (const [label, fr] of [
      ["Collapse or expand the sidebar", "Replier ou déplier la barre latérale"],
      ["Go to the message field", "Aller au champ du message"],
      ["Find in conversation", "Chercher dans la conversation"],
      ["Search conversations and messages", "Rechercher dans les conversations et les messages"],
      ["Create a group chat", "Créer une discussion de groupe"],
      ["Quote the selected text in the message", "Citer le texte sélectionné dans le message"],
      ["Dictate into the message field (again to stop)", "Dicter dans le champ du message (encore une fois pour arrêter)"],
    ] as const) {
      expect(map[label], `${label} is not tied to a short shortcut label`).toBeUndefined();
      const entry = catalog.strings[label];
      expect(entry?.localizations?.en?.stringUnit?.value ?? label, `${label} (en)`).toBe(label);
      expect(entry?.localizations?.fr?.stringUnit?.value, `${label} (fr)`).toBe(fr);
    }
  });
});
