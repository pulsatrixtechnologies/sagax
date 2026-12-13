import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";

const root = mkdtempSync(join(tmpdir(), "skill-collection-"));
process.env.SAGAX_DATA_DIR = root;
afterAll(() => rmSync(root, { recursive: true, force: true }));
const skills = await import("./skills.ts");
const { PersonalSkills } = await import("./personal-skills.ts");
const { PersonCapabilities } = await import("../people/person-connections.ts");
const library = new PersonalSkills(root, new PersonCapabilities(root, () => ({ kind: "key", key: Buffer.alloc(32, 4) })));
const text = (name: string) => `---\nname: ${name}\ndescription: Weekly notes\n---\n\nAllô!\n`;
function seed(bot: string, name: string) {
  expect(skills.installSkill(bot, "template", [{ path: "SKILL.md", content: text(name) }], undefined, false, { authorName: "Ada", template: true })).toMatchObject({ name });
  skills.setSkillEnabled(bot, name, true);
}

it("attributes formatted creation and editing, keeping old history readable", async () => {
  seed("writer", "report");
  const { updateBotSkillByPerson } = await import("./skill-person-edit.ts");
  updateBotSkillByPerson("writer", "report", { name: "report", description: "Notes", instructions: "Edited", authorName: "Lin" });
  expect(skills.listSkillHistory("writer", "report").map(v => [v.authorName, v.before === null])).toEqual([["Lin", false], ["Ada", true]]);
  const history = await import("./skill-history.ts");
  history.recordSkillVersion(root, "old", { by: "person", before: null, after: "text" });
  expect(history.readSkillHistory(root, "old")[0]).toMatchObject({ by: "person" });
  expect(history.readSkillHistory(root, "old")[0]?.authorName).toBeUndefined();
});
it("retains template provenance", () => {
  seed("starter", "plan");
  expect(skills.listSkills("starter")[0]).toMatchObject({ template: true });
});
it("orders resolved uses first with stable ties and counts actual index places", async () => {
  for (const name of ["alpha", "zulu", "beta"]) seed("reader", name);
  skills.expandSkillCommandTurnText("reader", "/zulu /beta");
  const { skillOverview } = await import("./skill-overview.ts");
  const overview = skillOverview("reader", skills.listSkills("reader"), []);
  expect(overview.skills.map(s => s.name)).toEqual(["beta", "zulu", "alpha"]);
  expect(overview.remaining).toBe(skills.INDEX_MAX_SKILLS - 3);
  skills.setSkillEnabled("reader", "alpha", false);
  expect(skillOverview("reader", skills.listSkills("reader"), []).remaining).toBe(skills.INDEX_MAX_SKILLS - 2);
});
it("detaches once and links the original bytes only to the selected bot", async () => {
  seed("first", "weekly");
  const { changePersonalLink } = await import("./skill-links.ts");
  expect(changePersonalLink(library, "alice", "first", "weekly", "private")).toEqual({ ok: true });
  expect(skills.readSkillFile("first", "weekly")).toBeNull();
  expect(library.list("alice")).toHaveLength(1);
  expect(library.list("bob")).toHaveLength(0);
  expect(changePersonalLink(library, "alice", "second", "weekly", "attach")).toEqual({ ok: true });
  expect(library.commands("alice", undefined, "second")[0]?.text).toBe(text("weekly"));
  expect(library.commands("alice", undefined, "first")).toEqual([]);
  expect(library.commands("alice", undefined, "third")).toEqual([]);
  expect(changePersonalLink(library, "alice", "second", "weekly", "me")).toEqual({ ok: true });
  expect(library.commands("alice", undefined, "second")).toEqual([]);
  expect(library.list("alice")).toHaveLength(1);
});
it("keeps the original when the personal library has conflicting bytes", async () => {
  seed("other", "weekly");
  const { installLibrarySkill } = await import("./skill-library.ts");
  installLibrarySkill({ name: "weekly", instructions: text("weekly")+"different", root: library.root("casey"), source: "local" });
  const { changePersonalLink } = await import("./skill-links.ts");
  expect(changePersonalLink(library, "casey", "other", "weekly", "private")).toHaveProperty("error");
  expect(skills.readSkillFile("other", "weekly")).toBe(text("weekly"));
});

it("keeps usage separate across namesakes and uses the workspace read clock", async () => {
  const { markWorkspaceUse } = await import("../workspace/workspace-usage.ts");
  const { skillOverview } = await import("./skill-overview.ts");
  const rows = ["private", "library", "me"].map(origin => ({ origin, name: "notes", enabled: true }));
  markWorkspaceUse("mixed", ["skill-library/notes/SKILL.md", "skills/notes/SKILL.md"], 20);
  markWorkspaceUse("mixed", ["capability-skills/me/skills/notes/SKILL.md"], 40);
  for (const input of [rows, [...rows].reverse()]) {
    expect(skillOverview("mixed", input).skills.map(s => s.origin)).toEqual(["me", "library", "private"]);
  }
});

it("keeps other links to a shared skill and preserves a private copy on reference failure", async () => {
  const { changePersonalLink } = await import("./skill-links.ts");
  const { installLibrarySkill } = await import("./skill-library.ts");
  installLibrarySkill({ name: "memo", instructions: text("memo"), root: library.root("pat"), source: "local", reviewState: "approved" });
  library.reference("pat", null, "memo");
  expect(changePersonalLink(library, "pat", "one", "memo", "me")).toEqual({ ok: true });
  expect(library.commands("pat", undefined, "one")).toEqual([]);
  expect(library.commands("pat", undefined, "two")[0]?.text).toBe(text("memo"));
  seed("write-error", "memo");
  const { vi } = await import("vitest");
  const failure = vi.spyOn(library, "reference").mockImplementationOnce(() => { throw new Error("write failed"); });
  try {
    expect(changePersonalLink(library, "sam", "write-error", "memo", "private")).toHaveProperty("error");
    expect(skills.readSkillFile("write-error", "memo")).toBe(text("memo"));
  } finally {
    failure.mockRestore();
  }
});

it("keeps supporting files byte for byte and reuses an identical saved folder", async () => {
  const { changePersonalLink } = await import("./skill-links.ts");
  const { readFileSync } = await import("node:fs");
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255]);
  for (const id of ["art", "art-copy"]) {
    expect(skills.installSkill(id, "upload:art", [
      { path: "SKILL.md", content: text("art") }, { path: "assets/icon.png", content: bytes },
    ])).toHaveProperty("name");
    skills.setSkillEnabled(id, "art", true);
    expect(changePersonalLink(library, "sky", id, "art", "private")).toEqual({ ok: true });
  }
  expect(library.list("sky")).toHaveLength(1);
  expect(changePersonalLink(library, "sky", "studio", "art", "attach")).toEqual({ ok: true });
  expect(readFileSync(join(library.root("sky"), "skills/art/assets/icon.png"))).toEqual(bytes);
});

it.each(["private", "me"] as const)("restores commands for every bot after sharing a detached %s skill again", async action => {
  const { changePersonalLink } = await import("./skill-links.ts");
  const { sharePrivateSkillToMe } = await import("./skill-share.ts");
  const person = "owner-" + action;
  const author = { id: "author-" + action, name: "Writer" };
  const other = { id: "other-" + action, name: "Reader" };
  const share = () => sharePrivateSkillToMe({
    author, bots: [author, other], name: "agenda", meRoot: library.root(person),
    reference: (before, after) => library.reference(person, before, after),
  });
  seed(author.id, "agenda");
  if (action === "me") expect(share()).toMatchObject({ library: "installed" });
  expect(changePersonalLink(library, person, author.id, "agenda", action)).toEqual({ ok: true });
  expect(library.commands(person, undefined, author.id)).toEqual([]);
  seed(author.id, "agenda");
  expect(share()).toMatchObject({ library: "deduplicated" });
  for (const bot of [author, other]) {
    expect(library.commands(person, undefined, bot.id)).toMatchObject([{ text: text("agenda") }]);
  }
});

it("counts only instructions delivered in a mixed inline turn", async () => {
  const { workspaceUsage } = await import("../workspace/workspace-usage.ts");
  const overrides = [
    { name: "empty", text: text("empty").replace("Allô!", ""), file: "empty/SKILL.md" },
    { name: "weekly", text: text("weekly"), file: "weekly/SKILL.md" },
  ];
  const expand = (request: string) => skills.expandSkillCommandTurnText("inline", request, [], { inline: true, overrides });
  expect(expand("/empty /weekly")).toContain("Skill instructions (weekly)");
  expect(Object.keys(workspaceUsage("inline"))).toEqual(["capability-skills/me/skills/weekly/SKILL.md"]);
  expect(expand("/empty")).toBe("/empty");
});

it("leaves commands without a usable file path alone", async () => {
  const { workspaceUsage } = await import("../workspace/workspace-usage.ts");
  const { expandNativeSkillCommand } = await import("./native-skills.ts");
  const skill = { name: "weekly", text: text("weekly"), file: " " };
  skills.expandSkillCommandTurnText("paths", "/weekly", [], { overrides: [skill] });
  expandNativeSkillCommand("/weekly", [{ ...skill, description: "", folder: "", source: "", sha256: "" }], "paths");
  expect(workspaceUsage("paths")).toEqual({});
});

it("explains a failed attachment and keeps changed files detached", async () => {
  const { changePersonalLink } = await import("./skill-links.ts");
  const { writeFileSync } = await import("node:fs");
  seed("draft", "outline");
  expect(changePersonalLink(library, "alex", "draft", "outline", "private")).toEqual({ ok: true });
  const file = join(library.root("alex"), "skills", "outline", "SKILL.md");
  writeFileSync(file, text("outline") + "changed");
  expect(changePersonalLink(library, "alex", "draft", "outline", "attach")).toEqual({
    error: "Cannot attach this skill because its library files are missing or have changed.",
  });
  writeFileSync(file, text("outline"));
  expect(library.list("alex", "draft")).toEqual([]);
});

it("lists only linked bots after a personal library update", async () => {
  const { changePersonalLink } = await import("./skill-links.ts");
  const { listSharedMeSkills } = await import("./skill-share.ts");
  const { replaceLibrarySkill } = await import("./skill-library.ts");
  seed("former", "outline");
  expect(changePersonalLink(library, "lee", "former", "outline", "private")).toEqual({ ok: true });
  expect(changePersonalLink(library, "lee", "current", "outline", "attach")).toEqual({ ok: true });
  const root = library.root("lee");
  expect(replaceLibrarySkill("outline", { instructions: text("outline") + "new", source: "local", warnings: [] }, root)).not.toHaveProperty("error");
  const bots = ["former", "current"].map(id => ({ id, name: id }));
  expect(listSharedMeSkills(root, bots, "lee")[0]?.assignedBots).toEqual([bots[1]]);
});
