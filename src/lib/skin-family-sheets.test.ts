// Skin families with a sheet of their own (M-20261217-036, lot S0 of the
// interface presets): a family that brings more than tokens keeps its light and
// dark blocks and its structural rules in src/styles/skins/<family>.css. It
// stays one of the skins, never a second theme path: every skin tool reads it
// with styles.css (scripts/skin-stylesheets.mjs); styles.css imports it last,
// so its blocks follow the generic [data-skin] block and the light skins'
// shared rules (Tailwind inlines an @import where it stands); every rule in it
// is scoped to its own skins, inert once another is worn (as retro98.css); and
// the light skins' shared rules name every light skin.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { familySheets, skinBlockSheets, skinStylesheets } from "../../scripts/skin-stylesheets.mjs";
import { SKIN_FAMILIES, SKIN_SCHEMES } from "./skin-families";

const ROOT = join(__dirname, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const STYLES = read("src/styles.css");
const uncomment = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
const SKIN_LIST = /:is\(((?:\s*\[data-skin="[a-z0-9-]+"\]\s*,?)+)\)/g;
const ids = (list: string) => [...list.matchAll(/data-skin="([a-z0-9-]+)"/g)].map((m) => m[1]);

/** Each top-level rule of a sheet, its prelude and body; a selector list split on its top-level commas. */
function rules(css: string): Array<{ prelude: string; body: string }> {
  const out: Array<{ prelude: string; body: string }> = [];
  let depth = 0, start = 0, open = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{" && depth++ === 0) open = i;
    else if (css[i] === "}" && --depth === 0) {
      out.push({ prelude: css.slice(start, open).trim(), body: css.slice(open + 1, i) });
      start = i + 1;
    } else if (css[i] === ";" && depth === 0) start = i + 1;
  }
  return out;
}
const splitTop = (list: string) => list.split(/,(?![^(]*\))/).map((part) => part.trim());

/** The selectors of one family sheet that reach outside its own skins (an at-rule other than @media, @supports or @container is one). */
function unscoped(css: string, skins: readonly string[]): string[] {
  return rules(uncomment(css)).flatMap(({ prelude, body }) => {
    if (/^@(media|supports|container)\b/.test(prelude)) return unscoped(body, skins);
    if (prelude.startsWith("@")) return [prelude];
    return splitTop(prelude).filter((selector) => {
      // A prefix of :root and attribute predicates narrows, never widens: the
      // matched element still has to carry the skin token behind it
      // (:root[data-response-font="serif"]:is(...), #8704 via #8810).
      const scope = /^(?::root)?(?:\[[\w-]+(?:="[^"]*")?\])*(?::is\(((?:\s*\[data-skin="[a-z0-9-]+"\]\s*,?)+)\)|(\[data-skin="[a-z0-9-]+"\]))/.exec(selector);
      const scoped = scope ? ids(scope[1] ?? scope[2]) : [];
      return !scoped.length || scoped.some((id) => !skins.includes(id));
    });
  });
}

type Sheet = { name: string; text: string; skins: readonly string[] };

/** What breaks the family sheets' contract with styles.css. */
function familySheetProblems(styles: string, sheets: readonly Sheet[]): string[] {
  const source = uncomment(styles);
  const first = source.search(/@import\s+"\.\/styles\/skins\//);
  const problems = first >= 0 && !/^(\s*@import\s+"\.\/styles\/skins\/[\w-]+\.css";)*\s*$/.test(source.slice(first)) ? ["the family sheets are not the last thing styles.css holds"] : [];
  for (const sheet of sheets) {
    if (!source.includes(`@import "./styles/skins/${sheet.name}";`)) problems.push(`${sheet.name}: not imported by styles.css`);
    if (!sheet.skins.length) problems.push(`${sheet.name}: no family of that name`);
    for (const selector of unscoped(sheet.text, sheet.skins)) problems.push(`${sheet.name}: ${selector} reaches outside the family's skins`);
  }
  return problems;
}

/** The light skins' shared rules (an :is() of two light skins or more, nothing else) that miss a light skin. */
function lightListProblems(styles: string, light: readonly string[]): string[] {
  const source = uncomment(styles);
  return [...source.matchAll(SKIN_LIST)].flatMap((match) => {
    const listed = ids(match[1]);
    if (listed.length < 2 || listed.some((id) => !light.includes(id))) return [];
    const line = source.slice(0, match.index).split("\n").length;
    return light.filter((id) => !listed.includes(id)).map((id) => `line ${line}: ${id} is missing`);
  });
}

const familySkinsOf = (file: string) =>
  [...new Set(SKIN_FAMILIES.find((family) => `${family.id}.css` === file)?.variants.flatMap((v) => [v.light ?? [], v.dark ?? []].flat()) ?? [])];

function fixture(files: Record<string, string>, run: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "sagax-skins-"));
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("the skin stylesheets", () => {
  const base = ["styles.css", "styles/skin-depth.css", "styles/skin-duo.css", "styles/skin-ambiance.css", "styles/skin-texture.css", "styles/retro-editions/xp.css"];
  const files = Object.fromEntries(base.map((path) => [`src/${path}`, `/* ${path} */\n`]));
  const texts = base.map((path) => `/* ${path} */\n`);

  it("reads the family sheets after the others, by name, .css only; styles.css and its variants alone without one", () => {
    fixture(files, (root) => {
      expect(familySheets(root)).toEqual([]);
      expect(skinBlockSheets(root)).toBe(texts[0]);
      expect(skinStylesheets(root)).toBe(texts.join("\n"));
    });
    fixture({ ...files, "src/styles/skins/zeta.css": "/* zeta */\n", "src/styles/skins/alpha.css": "/* alpha */\n", "src/styles/skins/notes.md": "no" }, (root) => {
      expect(familySheets(root).map((path) => basename(path))).toEqual(["alpha.css", "zeta.css"]);
      expect(skinStylesheets(root)).toBe([...texts, "/* alpha */\n", "/* zeta */\n"].join("\n"));
      expect(skinBlockSheets(root)).toBe([texts[0], "/* alpha */\n", "/* zeta */\n"].join("\n"));
    });
  });

  it("includes new colour rules outside the skin families, even in nested folders", () => {
    const rule = ".new-band { --color-ink: #fff; }";
    fixture({ ...files, "src/components/panel/band.css": rule, "src/styles/retro.css": '[data-skin="retro98"] { --font: serif; }' }, (root) => {
      expect(skinStylesheets(root)).toBe([...texts, rule].join("\n"));
    });
  });

  it("is the one list the contrast check and the switch and bubble generators read", async () => {
    const generators = (await import(pathToFileURL(join(ROOT, "scripts", "gen-switch-tokens.mjs")).href)) as { stylesheets: () => string };
    expect(generators.stylesheets()).toBe(skinStylesheets());
    expect(read("scripts/gen-bubble-tokens.mjs")).toMatch(/import \{ stylesheets \} from "\.\/gen-switch-tokens\.mjs"/);
    expect(read("scripts/check-skin-contrast.mjs")).toMatch(/:\s*skinStylesheets\(root\)/);
  });
});

describe("a family sheet's contract with styles.css", () => {
  const sheet = (text: string, name = "claude.css"): Sheet => ({ name, text, skins: ["claude-light", "claude-dark"] });
  const styles = (tail: string) => `[data-skin="a"] { --x: #000; }\n:is([data-skin="b"], [data-skin="c"]) { --y: 1; }\n${tail}`;
  const imported = styles('@import "./styles/skins/claude.css";');

  it("asks for the sheet to be imported, last, and named after a family", () => {
    expect(familySheetProblems(styles(""), [sheet("")])).toEqual(["claude.css: not imported by styles.css"]);
    expect(familySheetProblems(styles('@import "./styles/skins/claude.css";\n.late { color: red; }\n'), [sheet("")])).toEqual(["the family sheets are not the last thing styles.css holds"]);
    expect(familySheetProblems(styles('/* families */\n@import "./styles/skins/claude.css";\n@import "./styles/skins/dots.css";\n'), [sheet(""), sheet("", "dots.css")])).toEqual([]);
    expect(familySheetProblems(styles('@import "./styles/skins/nope.css";'), [{ name: "nope.css", text: "", skins: familySkinsOf("nope.css") }])).toEqual(["nope.css: no family of that name"]);
  });

  it("keeps every rule to the family's own skins, an at-rule's rules included", () => {
    const ok = `[data-skin="claude-light"] { --color-app: #ffffff; }
      :is([data-skin="claude-light"], [data-skin="claude-dark"]) [data-chat-bubble] { border-radius: 12px; }
      [data-skin="claude-dark"] [data-composer-box], [data-skin="claude-light"] [data-composer-box] { box-shadow: none; }
      @media (max-width: 640px) { [data-skin="claude-dark"] .x { padding: 0; } }
      :root[data-response-font="serif"]:is([data-skin="claude-light"], [data-skin="claude-dark"]) [data-retro-role="bot"] .chat-md { font-family: "omb-chat"; }`;
    expect(familySheetProblems(imported, [sheet(ok)])).toEqual([]);
    const bad = `[data-chat-bubble] { border-radius: 12px; }
      :is([data-skin="claude-light"], [data-skin="meadow"]) .y { color: red; }
      [data-skin="claude-light"] .z, .w { color: red; }
      @media (hover: hover) { .v:hover { color: red; } }
      :root[data-response-font="serif"]:is([data-skin="claude-light"], [data-skin="meadow"]) .v2 { color: red; }
      @font-face { font-family: "X"; src: url(x.woff2); }`;
    expect(familySheetProblems(imported, [sheet(bad)]).map((problem) => problem.replace(" reaches outside the family's skins", ""))).toEqual([
      "claude.css: [data-chat-bubble]",
      'claude.css: :is([data-skin="claude-light"], [data-skin="meadow"]) .y',
      "claude.css: .w",
      "claude.css: .v:hover",
      'claude.css: :root[data-response-font="serif"]:is([data-skin="claude-light"], [data-skin="meadow"]) .v2',
      "claude.css: @font-face",
    ]);
  });

  it("holds for every sheet in src/styles/skins", () => {
    const sheets = familySheets().map((path) => ({ name: basename(path), text: readFileSync(path, "utf8"), skins: familySkinsOf(basename(path)) }));
    expect(familySheetProblems(STYLES, sheets)).toEqual([]);
  });
});

describe("the light skins' shared rules", () => {
  it("finds a shared light rule that misses a light skin, and leaves the other lists alone", () => {
    const css = `
:is([data-skin="l1"], [data-skin="l2"]) { --a: 1; }
:is([data-skin="l1"],
  [data-skin="l2"], [data-skin="l3"]) .x { --b: 2; }
:is([data-skin="d1"], [data-skin="l1"]) { --c: 3; }
:is([data-skin="d1"], [data-skin="d2"])[data-skin-tint] { --d: 4; }
:is(.a, .b) { --e: 5; }`;
    expect(lightListProblems(css, ["l1", "l2", "l3"])).toEqual(["line 2: l3 is missing"]);
  });

  it("names every light skin of SKIN_SCHEMES in each shared light rule of styles.css", () => {
    const light = Object.entries(SKIN_SCHEMES).filter(([, scheme]) => scheme === "light").map(([id]) => id);
    expect(light.length).toBeGreaterThanOrEqual(7);
    expect(lightListProblems(STYLES, light)).toEqual([]);
    expect(STYLES.match(/--mascot-filter: drop-shadow/g)).toHaveLength(1);
  });
});

// The Claude family draws its interface in the closest free
// face, never an app's own font: Schibsted Grotesk (SIL OFL 1.1), bundled
// (nothing fetched at run time) and downloaded only when a skin names it.
describe("the family's free face", () => {
  it("is declared once, from the bundled woff2, as a variable face, with its licence and notice", () => {
    const faces = [...STYLES.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => body).filter((body) => body.includes('"Schibsted Grotesk"'));
    expect(faces).toHaveLength(1);
    expect(faces[0]).toMatch(/src:\s*url\("\.\/styles\/fonts\/schibsted-grotesk-latin\.woff2"\)\s*format\("woff2"\);/);
    expect(faces[0]).toMatch(/font-weight:\s*400 900;[\s\S]*font-display:\s*swap;/);
    expect(readFileSync(join(ROOT, "src/styles/fonts/schibsted-grotesk-latin.woff2")).subarray(0, 4).toString("latin1")).toBe("wOF2");
    expect(read("third_party/schibsted-grotesk/OFL.txt")).toMatch(/^Copyright 2023 The Schibsted-Grotesk Project Authors[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/);
    expect(read("NOTICE")).toMatch(/Schibsted Grotesk/);
    expect(read("electron-builder.yml")).toContain("- from: third_party/schibsted-grotesk/OFL.txt\n    to: licenses/Schibsted-Grotesk-OFL.txt");
  });
});
