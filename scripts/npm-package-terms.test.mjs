import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { EXACT_WORDS, JOINED_INITIALS, LOWER_CASE_WORDS, environmentTermScanned, everywhereTermScanned, loadAllowlist, printableRuns, scanEverywhere, scanPackage, scanText, secondPassPath, SUBSTRING_WORDS } from "./npm-package-terms.mjs";

// The real words are private (digests only), so the scan is exercised with
// made-up ones added to the same tables.
const digest = (word) => createHash("sha256").update(word).digest("hex").slice(0, 16);
const made = { [digest("acmeco")]: "company", [digest("pat quill")]: "personal", [digest("zz123")]: "personal", [digest("tkt")]: "tracker", [digest("zorbel")]: "bot-name" };
const exact = { [digest("PQ")]: "initials", [digest("Vexa")]: "bot-name" };
const inside = { [digest("acmeco")]: { term: "company", length: 6 } };
const initials = { [digest("pq")]: "initials" };
const tables = [[LOWER_CASE_WORDS, made], [EXACT_WORDS, exact], [SUBSTRING_WORDS, inside], [JOINED_INITIALS, initials]];

const allowlist = loadAllowlist(join(import.meta.dirname, "npm-package-allowlist.json"));
const dirs = [];
beforeAll(() => {
  for (const [table, extra] of tables) Object.assign(table, extra);
});
afterAll(() => {
  for (const [table, extra] of tables) for (const key of Object.keys(extra)) delete table[key];
});
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const blocked = (text, file = "dist-server/index.js") => scanText(text, allowlist, file).filter((hit) => !hit.allowedBy).map((hit) => hit.term);
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), "npm-terms-"));
  dirs.push(dir);
  return dir;
};

describe("npm package term scan", () => {
  it("refuses listed words in any case, word pairs across a hyphen or a line break, exact-case words and tracker ids", () => {
    expect(blocked("// incident on the ACMECO server")).toEqual(["company"]);
    expect(blocked("asked by zz123 and Pat-Quill, then Pat\nQuill")).toEqual(["personal", "personal", "personal"]);
    expect(blocked("// 2026-10-16 (PQ): one rule; Vexa runs")).toEqual(["initials", "bot-name"]);
    expect(blocked("// fixed (TKT-272)")).toEqual(["tracker"]);
    expect(blocked('like Grok Bot, and "Grok\\nBot" in JSON, and Grok\nBot')).toEqual(["grok-bot", "grok-bot", "grok-bot"]);
  });

  it("finds a word joined to others by underscores, as in an MCP server or tool id", () => {
    expect(blocked("// named whole (`mcp__perspicax_acmeco__cw_psa_query`)")).toEqual(["company"]);
    expect(blocked('server: "perspicax_profil_pat_quill_limited"')).toEqual(["personal"]);
    expect(blocked("const id = 'zz123_backup'")).toEqual(["personal"]);
    expect(blocked("ask Vexa_bot")).toEqual(["bot-name"]);
  });

  it("finds a word inside camelCase and next to digits", () => {
    expect(blocked("const PatQuillNotes = 1")).toEqual(["personal"]);
    expect(blocked("isVexaOnline()")).toEqual(["bot-name"]);
    expect(blocked("ZorbelBot and zorbel2")).toEqual(["bot-name", "bot-name"]);
  });

  it("finds the company name inside any longer word, in any case", () => {
    expect(blocked("acmecocloud.example")).toEqual(["company"]);
    expect(blocked("github.com/acmecotechnologies/x")).toEqual(["company"]);
    expect(blocked("host ACMECOP103 rebooted")).toEqual(["company"]);
    expect(blocked("superacmeco")).toEqual(["company"]);
  });

  it("matches case-insensitive words in every case, and full-width letters", () => {
    expect(blocked("zorbel, Zorbel, ZORBEL")).toEqual(["bot-name", "bot-name", "bot-name"]);
    expect(blocked("ＡＣＭＥＣＯ ops")).toEqual(["company"]);
  });

  it("refuses initials joined by an underscore or a hyphen, in any case", () => {
    expect(blocked("mcp__perspicax_flow_pq__write")).toEqual(["initials"]);
    expect(blocked("flow_Pq and pq-notes and PQ_x")).toEqual(["initials", "initials", "initials"]);
  });

  it("refuses lone initials in any case in prose files, but only the exact case in code", () => {
    expect(blocked("asked pq, Pq and P.Q. about it", "dist-server/self-knowledge/knowledge.generated.json")).toEqual(["initials", "initials", "initials"]);
    expect(blocked("see notes (pq)", "README.md")).toEqual(["initials"]);
    expect(blocked("prop(pq),map(pQ),pq:{break pq}", "dist-server/index.js")).toEqual([]);
    expect(blocked("ask PQ", "dist-server/index.js")).toEqual(["initials"]);
  });

  it("leaves initials alone inside a camelCase or letter-digit run (hashes, base64, minified names)", () => {
    expect(blocked('"assets/wand-sparkles-pPQ6Z-Q9.js" xPQy PQ9')).toEqual([]);
  });

  it("refuses a tracker word before digits after a space, an underscore, a hyphen or nothing", () => {
    expect(blocked("see TKT 204, tkt_12, Tkt-3 and TKT204")).toEqual(["tracker", "tracker", "tracker", "tracker"]);
    expect(blocked("the tkt file, tkt - notes, useTktCache")).toEqual([]);
  });

  it("leaves other words alone: another case for exact words, a near miss, a tracker word without a number", () => {
    expect(blocked("acmcorp pq vexa the tkt file zz1234 pat quillon")).toEqual([]);
  });

  it("masks the matched word in what it reports", () => {
    const [hit] = scanText("see zz123 here", allowlist);
    expect(hit.context).toBe("see z**** here");
  });

  it("keeps the allowlisted interop names, and only where the name itself is allowlisted", () => {
    expect(blocked('grokbot://app/v1/bot-template?id=1 · url.protocol === "grokbot:" · grokbot-bundle/v1 · pi-grokbot-import · ~/.opengrokbot')).toEqual([]);
    expect(blocked("grokbot-bundle/v1 then Grok Bot")).toEqual(["grok-bot"]);
  });

  it("allows the label and tagline of the interface presets' theme named after the product, in the renderer and the locales only (D-20261217-019)", () => {
    expect(blocked('{id:"reference-light",name:"Grok Bot",tagline:"Inspired by Grok Bot: the Sand greys"}', "dist/assets/index-abc.js")).toEqual([]);
    expect(blocked('{id:"reference",name:"Grok Bot",variants:[]}', "dist/assets/SkinPicker-abc.js")).toEqual([]);
    expect(blocked('"settings.skin.family.reference.tagline": "Inspired by Grok Bot: the Sand greys"', "dist-server/src/locales/en.json")).toEqual([]);
    expect(blocked('"settings.skin.family.reference.tagline": "Inspir\\xE9 de Grok Bot : les gris Sand"', "dist/assets/fr-abc.js")).toEqual([]);
    expect(blocked('"settings.skin.family.reference.tagline": "Inspiré de Grok Bot : les gris Sand"', "dist-server/src/locales/fr.json")).toEqual([]);
    expect(blocked('name:"Grok Bot"', "dist-server/index.js")).toEqual(["grok-bot"]);
    expect(blocked("a theme like Grok Bot", "dist/assets/index-abc.js")).toEqual(["grok-bot"]);
  });

  it("allows the importer's own name for the product only in the importer's files and phrases", () => {
    expect(blocked('throw new GrokImportError("That is not a Grok Bot export.")', "dist-server/shared/grok-import.js")).toEqual([]);
    expect(blocked('const agentKey = slug(name, 60) || "grok-bot";', "dist-server/shared/grok-import.js")).toEqual([]);
    expect(blocked('throw new B(`That is not a Grok Bot export.`)', "dist/assets/TemplateTools-abc.js")).toEqual([]);
    expect(blocked('throw new B(`That is not a Grok Bot export.`)', "dist/assets/GrokImportBox-abc.js")).toEqual([]);
    expect(blocked('throw new B(`That is not a Grok Bot export.`)', "dist/assets/people-dm-abc.js")).toEqual([]);
    expect(blocked('"grokImport.title":`Import a Grok Bot`', "dist/assets/i18n-abc.js")).toEqual([]);
    expect(blocked('"onboarding.firstRun.bot.import":`Import an agent (Grok Bot, Claude Code)`', "dist/assets/i18n-abc.js")).toEqual([]);
    expect(blocked('"onboarding.firstRun.bot.import": "Importer un agent (Grok Bot, Claude Code)"', "dist/assets/fr-abc.js")).toEqual([]);
    expect(blocked('"onboarding.firstRun.bot.import":`Import an agent (Grok Bot, Claude Code, Hermes)`', "dist/assets/i18n-abc.js")).toEqual([]);
    expect(blocked('"onboarding.firstRun.bot.import": "Importer un agent (Grok Bot, Claude Code, Hermes)"', "dist/assets/fr-abc.js")).toEqual([]);
    expect(blocked('"agentImport.grok":`Grok Bot`', "dist/assets/i18n-abc.js")).toEqual([]);
    expect(blocked('"newBot.importAgentOption":`Grok Bot or Claude Code…`', "dist-server/index.js")).toEqual([]);
    expect(blocked('"botWizard.other.importAgent":`Importer de Grok Bot ou Claude Code`', "dist/assets/fr-abc.js")).toEqual([]);
    expect(blocked('"newBot.importAgentOption":`Grok Bot, Claude Code or Hermes…`', "dist-server/index.js")).toEqual([]);
    expect(blocked('"botWizard.other.importAgent":`Importer de Grok Bot, Claude Code ou Hermes`', "dist/assets/fr-abc.js")).toEqual([]);
    expect(blocked("import a Grok Bot agent (desktop and iOS)", "dist/assets/index-abc.js")).toEqual([]);
    expect(blocked("importez un agent Grok Bot (bureau et iOS)", "dist/assets/index-abc.js")).toEqual([]);
    expect(blocked("From Grok Bot is the public product", "dist-server/self-knowledge/knowledge.generated.json")).toEqual([]);
    expect(blocked("docs.x.ai/grok-bot/overview", "dist-server/self-knowledge/knowledge.generated.json")).toEqual([]);
    expect(blocked("// as Grok Bot's sidebar does", "dist-server/index.js")).toEqual(["grok-bot"]);
    expect(blocked("import a Grok Bot agent", "dist-server/index.js")).toEqual(["grok-bot"]);
    expect(blocked("From Grok Bot is the public product", "dist-server/index.js")).toEqual(["grok-bot"]);
    expect(blocked('throw new B(`That is not a Grok Bot export.`)', "dist/assets/Sidebar-abc.js")).toEqual(["grok-bot"]);
    expect(blocked('"newBot.importAgentOption":`Grok Bot or Claude Code…`', "dist/assets/Sidebar-abc.js")).toEqual(["grok-bot"]);
    const pair = '"grok", "grok bot"';
    expect(blocked(pair, "dist-server/shared/computer-app.js")).toEqual([]);
    expect(blocked(pair, "dist-server/index.js")).toEqual([]);
    expect(blocked("a grok bot in a comment", "dist-server/shared/computer-app.js")).toEqual(["grok-bot"]);
  });

  it("allows a minified two-letter variable only in the web bundle", () => {
    // Stand-in pair only. The real initials stay in the hashed table, never in this file.
    const code = "function PQ(e,t){return PQ.$type}";
    expect(scanText(code, [], "x.js").map((hit) => hit.term)).toEqual(["initials", "initials"]);
    expect(blocked(code, "dist/assets/chunk-1.js")).toEqual([]);
    expect(blocked(code, "dist-server/index.js")).toEqual(["initials", "initials"]);
    expect(blocked("o=Yc(e,Math.max(0,i-PQ(e)))", "dist/assets/dist-1.js")).toEqual([]);
    expect(blocked("o=Yc(e,Math.max(0,i-PQ(e)))", "dist-server/index.js")).toEqual(["initials"]);
    expect(blocked("(0,$.jsx)(PQ,{name:1})", "dist/assets/chunk-1.js")).toEqual([]);
    expect(blocked("Kc as qt,PQ as r,i_ as rt", "dist/assets/chunk-1.js")).toEqual([]);
    expect(blocked("(0,$.jsx)(PQ,{name:1})", "dist-server/index.js")).toEqual(["initials"]);
    expect(blocked("Kc as qt,PQ as r", "dist-server/index.js")).toEqual(["initials"]);
  });

  it("allows a minified declaration and two names side by side (`:Sc(PQ)`), in the web bundle only", () => {
    expect(blocked("var PQ=220;function Yc(e){}", "dist/assets/chunk-1.js")).toEqual([]);
    expect(blocked("{bots:Yc(Sc,xc({owner:Zc.nullable(),grants:Sc(PQ).max(qC)}))}", "dist/assets/chunk-1.js")).toEqual([]);
    expect(blocked("var PQ=!1;async function YC(){if(PQ||typeof window)", "dist/assets/chunk-1.js")).toEqual([]);
    expect(blocked("var PQ=220;", "dist-server/index.js")).toEqual(["initials"]);
  });

  it("allows a bot-like given name only inside the new-bot dialog's list of given names", () => {
    expect(blocked('["Ann","Vexa","Bea"]', "dist/assets/NewBotDialog-abc.js")).toEqual([]);
    expect(blocked('["Ann","Vexa","Bea"]', "dist-server/index.js")).toEqual(["bot-name"]);
    expect(blocked("// Vexa said so", "dist/assets/NewBotDialog-abc.js")).toEqual(["bot-name"]);
    expect(blocked('["Ann","Vexa","Bea"]', "dist/assets/IdentitySection-abc.js")).toEqual([]);
  });

  it("keeps the real tables covering each kind of word", () => {
    const kinds = new Set([...Object.values(LOWER_CASE_WORDS), ...Object.values(EXACT_WORDS)]);
    for (const kind of ["company", "personal", "initials", "bot-name", "tracker"]) expect(kinds.has(kind)).toBe(true);
    expect(Object.values(SUBSTRING_WORDS).some((entry) => entry.term === "company" && entry.length > 0)).toBe(true);
    expect(Object.values(JOINED_INITIALS)).toContain("initials");
  });

  it("scans every file of a package folder, binaries through their printable runs", () => {
    const dir = folder();
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "dist", "a.js"), "// acmeco\n");
    writeFileSync(join(dir, "image.png"), Buffer.concat([Buffer.from([0x89, 0]), Buffer.from(" built by acmeco_tools \0")]));
    writeFileSync(join(dir, "font.woff2"), Buffer.concat([Buffer.from([0, 1, 0]), Buffer.from("zorbel bold regular", "utf16le"), Buffer.from([0, 0])]));
    writeFileSync(join(dir, "noise.wasm"), Buffer.from("\0\u0001xacmecoq1 run\0"));
    writeFileSync(join(dir, "clean.js"), "export {};\n");
    const result = scanPackage(dir, allowlist);
    expect(result.blocked.map((hit) => `${hit.file}:${hit.term}`)).toEqual(["dist/a.js:company", "font.woff2:bot-name", "image.png:company"]);
    writeFileSync(join(dir, "a.webp"), Buffer.concat([Buffer.from([0, 1]), Buffer.from("h@`PQ(OB#^)?"), Buffer.from([0])]));
    writeFileSync(join(dir, "b.png"), Buffer.concat([Buffer.from([0x89, 0]), Buffer.from(" note PQ here today \0")]));
    const again = scanPackage(dir, allowlist);
    expect(again.blocked.map((hit) => `${hit.file}:${hit.term}`)).toEqual(["b.png:initials", "dist/a.js:company", "font.woff2:bot-name", "image.png:company"]);
  });

  it("refuses a file with a NUL byte that is not a known binary type, instead of skipping it", () => {
    const dir = folder();
    writeFileSync(join(dir, "hidden.js"), "// nothing to see\0\n");
    writeFileSync(join(dir, "notes.json"), '{"a":"\0"}');
    const result = scanPackage(dir, allowlist);
    expect(result.blocked.map((hit) => `${hit.file}:${hit.term}`)).toEqual(["hidden.js:nul-byte", "notes.json:nul-byte"]);
  });

  it("reads ASCII and UTF-16LE runs of eight characters or more from a binary", () => {
    const bytes = Buffer.concat([Buffer.from("\0short\0"), Buffer.from("\0long enough run\0"), Buffer.from("wide text", "utf16le")]);
    const runs = printableRuns(bytes).split("\n");
    expect(runs).toContain("long enough run");
    expect(runs.some((run) => run.endsWith("wide text"))).toBe(true);
    expect(runs).not.toContain("short");
  });

  it("needs a reason for every allowlist entry", () => {
    const dir = folder();
    writeFileSync(join(dir, "list.json"), JSON.stringify([{ term: "company", context: "x", reason: " " }]));
    expect(() => loadAllowlist(join(dir, "list.json"))).toThrow("reason");
  });
});

// #2830: the source scan's second pass takes tests and fixtures in any case
// (ios/Tests, ios/UITests, Fixtures/) and the whole iOS tree.
describe("secondPassPath", () => {
  it("takes tests and fixtures whatever their case, and every iOS file", () => {
    for (const file of [
      "server/a.test.ts",
      "electron/desktop-bridge.node-test.mjs",
      "ios/Tests/CompanionCoreTests/DecodingTests.swift",
      "ios/Tests/CompanionCoreTests/Fixtures/turn.json",
      "ios/UITests/SettingsUITests.swift",
      "ios/UITests/CallAudio/bot/line.txt",
      "Fixtures/x.json",
      "app/SagaxTests/HomeTests.swift",
      "shared/package-fixtures/a.json",
      "src/__TESTS__/x.ts",
      "ios/App/HomeRoster.swift",
      "ios/App/Localizable.xcstrings",
      "ios/parity/desktop-wording.json",
    ]) expect(secondPassPath(file), file).toBe(true);
  });
  it("leaves shipped sources, binaries and third-party code out", () => {
    for (const file of ["server/index.ts", "src/App.tsx", "shared/direct-triggers.ts", "ios/App/Assets.xcassets/icon.png", "ios/UITests/CallAudio/bot/a.m4a", "third_party/x/tests/a.js", "iosx/App/a.swift", ""]) {
      expect(secondPassPath(file), file).toBe(false);
    }
  });
});

// The old project name is refused when it stands alone in a sentence, and the
// same letters inside a longer identifier are not a hit. The lowercase token
// the program reads stays by the allowlist. The word is assembled here so this
// file does not spell it.
describe("everywhere project name", () => {
  const name = ["Open", "Maus", "Bot"].join("");
  const lower = name.toLowerCase();
  const blocked = (text, file) => scanEverywhere(text, allowlist, file).filter((hit) => !hit.allowedBy);

  it("refuses a mention standing alone in a doc and in a test label, and keeps it inside an identifier", () => {
    const doc = blocked(`See the ${name} notes.`, "docs/guide.md");
    expect(doc.map((hit) => hit.term)).toEqual(["upstream-name"]);
    expect(doc[0].context).not.toContain(name);
    expect(doc[0].context).toContain(`${name[0]}${"*".repeat(name.length - 1)}`);
    const label = blocked(`it("ports the ${name} behavior")`, "src/foo.test.ts");
    expect(label.map((hit) => hit.term)).toEqual(["upstream-name"]);
    expect(scanEverywhere(`const ${lower}Client = 1`, allowlist, "src/foo.ts")).toEqual([]);
    // The lowercase token stays only in files that still read it. package.json
    // is one. A file outside that list is refused, even for the lowercase form.
    expect(blocked(`com.${lower}.app`, "package.json")).toEqual([]);
    expect(blocked(`See the ${lower} notes.`, "docs/guide.md").map((hit) => hit.term)).toEqual(["upstream-name"]);
    expect(blocked(`com.${lower}.app`, "electron/builder.yml").map((hit) => hit.term)).toEqual(["upstream-name"]);
    const upper = name.toUpperCase();
    expect(blocked(`See the ${upper} notes.`, "docs/guide.md").map((hit) => hit.term)).toEqual(["upstream-name"]);
    expect(blocked(`https://${upper}.COM./`, "electron/upstream-hosts.node-test.mjs")).toEqual([]);
    expect(everywhereTermScanned("LICENSE")).toBe(false);
    expect(everywhereTermScanned("NOTICE")).toBe(false);
    expect(everywhereTermScanned("third_party/browser/README.md")).toBe(false);
    expect(everywhereTermScanned("docs/guide.md")).toBe(true);
    // The hashed name check skips the legal files. The environment list used
    // to scan them, and still does: the exemption does not cover that pass.
    expect(environmentTermScanned("LICENSE")).toBe(true);
    expect(environmentTermScanned("NOTICE")).toBe(true);
    expect(environmentTermScanned("third_party/browser/README.md")).toBe(false);
  });

  it("refuses prose in either language in a file that still lists the identifier", () => {
    // A missing English article, or a French sentence, used to pass in an
    // allowlisted file. The exception is an identifier or a command.
    expect(blocked(`See the ${lower} notes.`, "docs/code/repository.md").map((hit) => hit.term)).toEqual(["upstream-name"]);
    expect(blocked(`Use ${lower} for the service.`, "docs/code/repository.md").map((hit) => hit.term)).toEqual(["upstream-name"]);
    expect(blocked(`Utiliser ${lower} pour le service.`, "docs/code/repository.md").map((hit) => hit.term)).toEqual(["upstream-name"]);
    expect(blocked(`com.${lower}.app`, "docs/code/repository.md")).toEqual([]);
    expect(blocked(`journalctl -u ${lower}`, "docs/code/repository.md")).toEqual([]);
    expect(blocked(`${lower} serve --port 8799`, "docs/code/repository.md")).toEqual([]);
  });

  it("requires command syntax and specific identifiers in an allowlisted document", () => {
    // A subcommand noun, a colon and quotes each used to allow prose.
    const file = "docs/code/repository.md";
    for (const prose of [
      `See ${lower} status notes.`,
      `L’ancien service : ${lower} est encore cité.`,
      `Le service: "${lower}" est encore cité.`,
      `See "${lower}" in the release notes.`,
      `See '${lower} serve' in this article.`,
      `See \`${lower}\` in the release notes.`,
      `See${" ".repeat(48)}${lower} status`,
      `${lower} status${" ".repeat(48)}notes`,
    ]) expect(blocked(prose, file).map((hit) => hit.term)).toEqual(["upstream-name"]);

    expect(blocked(`Read the log with \`journalctl -u ${lower} -f\`.`, file)).toEqual([]);
    expect(blocked(`Try \`${lower} status\` to check the service.`, file)).toEqual([]);
    expect(blocked(`  ${lower} serve --port 8799\r\n`, file)).toEqual([]);
    expect(blocked(`health body: \`app: "${lower}"\``, file)).toEqual([]);
    expect(blocked(`Path: ~/.${lower}/config.json`, file)).toEqual([]);
    expect(blocked(`Use \`${lower} status\` to see "${lower}" in prose.`, file)).toHaveLength(1);
  });

  it("limits compatibility checks to the expected value or syntax", () => {
    // The old catch-all contexts also let unrelated sentences through in
    // credential code or in the case-folding host fixture.
    expect(blocked(`See ${name} in the notes.`, "server/phone/phone-secret.ts")).toHaveLength(1);
    expect(blocked(`See "${name.toUpperCase()}" in the notes.`, "electron/upstream-hosts.node-test.mjs")).toHaveLength(1);
    expect(blocked(`const info = "${name} phone credential v1";`, "server/phone/phone-secret.ts")).toEqual([]);
    expect(blocked(`    ".cache",\r\n    "${lower}",\r\n`, "scripts/cua-linux-release.mjs")).toEqual([]);
  });

  it("keeps LICENSE and NOTICE in the environment scan's file list", () => {
    // The hashed name check and the environment list shared one filter, so
    // the legal exemption started skipping the environment pass too.
    const source = readFileSync(new URL("./check-source-terms.mjs", import.meta.url), "utf8");
    expect(source).toContain(".filter((file) => environmentTermScanned(file))");
    expect(source).toContain("if (everywhereTermScanned(file))");
    expect(source).not.toContain(".filter((file) => everywhereTermScanned(file))");
  });

  it("masks every hit in the diagnostic window", () => {
    // Masking only the current hit left the next one readable when two
    // mentions sat inside the same 48 character window.
    const hits = scanEverywhere(`${name} then ${name}`, allowlist, "docs/guide.md");
    expect(hits).toHaveLength(2);
    for (const hit of hits) {
      expect(hit.context).not.toContain(name);
      expect(hit.allowedBy).toBeUndefined();
    }
  });
});
