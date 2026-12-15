import { describe, expect, it } from "vitest";
import { skillDiscoveryAvailable, skillDiscoveryPage, type DiscoveredSkill } from "./skill-discovery.ts";
import { CAPABILITY_PROMPT_MAX_BYTES, capabilityPrompt, capabilityPromptGroups, rankNativeSkills } from "../capabilities/capability-prompt.ts";
import { availableTools, catalogProfileFromEnv } from "../drivers/agents-catalog.ts";

const row = (id: number, extra: Partial<DiscoveredSkill> = {}): DiscoveredSkill => ({
  id: `person:skill:skill-${String(id).padStart(2, "0")}`, name: `skill-${id}`, scope: "person", source: "Me", kind: "skill",
  enabled: true, description: "Vérifie les colis 🐈 ".repeat(100), path: `capability-skills/me/skills/skill-${id}/SKILL.md`,
  capability: { key: "plugin:me:packing@catalog", name: "packing" }, ...extra,
});
// The per-capability prompt over the same rows a file engine would index.
const skillDiscoveryIndex = (rows: DiscoveredSkill[], incomplete = false, managedTools = true) => {
  const prompt = capabilityPrompt("codex", capabilityPromptGroups("codex", rows, { managedTools, read: () => null }), { managedTools, incomplete });
  return { text: prompt.text, metrics: prompt.index };
};

describe("one skills discovery contract", () => {
  it("bounds each capability's prompt, reports omissions and keeps every reference discoverable", () => {
    const rows = Array.from({ length: 65 }, (_, id) => row(id, { description: "Vérifie les colis 🐈" }));
    const index = skillDiscoveryIndex(rows);
    expect(index.metrics.bytes).toBe(Buffer.byteLength(index.text, "utf8"));
    expect(index.metrics.skills).toBeLessThanOrEqual(30);
    // #3295 names every reference past the full-entry budget. omitted counts
    // only a body that could not be read, so the 65 are skills plus named.
    expect(index.metrics.omitted).toBe(0);
    expect(index.metrics.named ?? 0).toBeGreaterThan(0);
    expect(index.metrics.skills + (index.metrics.named ?? 0)).toBe(65);
    expect(index.text).toContain("omitted");
    expect(index.text).toContain("skills_list");
    expect(index.text).not.toContain("�");
    const found = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = skillDiscoveryPage(rows, "", offset);
      expect(page.total).toBe(65);
      found.push(...page.skills);
      offset = page.nextOffset;
    }
    expect(new Set(found.map((entry) => entry.id)).size).toBe(65);
    expect(found.find((entry) => entry.name === "skill-64")?.description).toBe(rows[64]!.description);
  });

  it("keeps long retrieval aliases out of the managed index, with both references still discoverable", () => {
    const index = skillDiscoveryIndex([row(1, { path: "p".repeat(6000) }), row(2, { description: "Short" })]);
    expect(index.metrics).toMatchObject({ skills: 2, omitted: 0 });
    expect(index.text).toContain("skill-2");
    expect(index.text).not.toContain("p".repeat(6000));
    expect(Buffer.byteLength(index.text, "utf8")).toBeLessThanOrEqual(CAPABILITY_PROMPT_MAX_BYTES + 600);
  });

  it("filters before paging, preserves plugin namespaces and hides disabled metadata", () => {
    const rows = [row(0, { enabled: false, description: "UNREVIEWED", path: "PRIVATE" }),
      row(1, { id: "bot:plugin:alpha:skill:review", name: "review", source: "alpha" }),
      row(2, { id: "bot:plugin:beta:skill:review", name: "review", source: "beta" })];
    expect(skillDiscoveryPage(rows, "review").skills).toHaveLength(2);
    expect(skillDiscoveryPage(rows, "UNREVIEWED").total).toBe(0);
    const disabled = skillDiscoveryPage(rows, "skill-0").skills[0];
    expect(disabled).not.toHaveProperty("description");
    expect(disabled).not.toHaveProperty("path");
    const native = skillDiscoveryIndex([row(3, { native: true })]);
    expect(native.text).toBe("");
    expect(native.metrics).toMatchObject({ skills: 0, omitted: 0, bytes: 0 });
    expect(skillDiscoveryPage([row(3, { native: true })]).total).toBe(1);
  });

  it("offers discovery in direct and room turns independently of authoring", () => {
    for (const room of ["0", "1"]) {
      const tools = availableTools(catalogProfileFromEnv({ SAGAX_BOT_ID: "fixture", SAGAX_GROUP_TURN: room, SAGAX_SKILL_AUTHORING_ENABLED: "0" }));
      expect(tools.map((tool) => tool.name)).toContain("skills_list");
      expect(tools.map((tool) => tool.name)).not.toContain("skill_manage");
    }
  });

  it("honors explicit tool choices and preserves native file-tool references", () => {
    expect(skillDiscoveryAvailable(true, undefined)).toBe(true);
    expect(skillDiscoveryAvailable(false, undefined)).toBe(false);
    for (const name of ["skills_list", "workspace_read"]) expect(skillDiscoveryAvailable(true, { deny: [`mcp:agents:${name}`] })).toBe(false);
    expect(skillDiscoveryAvailable(true, { allow: ["mcp:agents:skills_list"] })).toBe(false);
    const index = skillDiscoveryIndex([row(0, { filePath: "/native/skills/skill-0/SKILL.md" })], false, false);
    expect(index.text).toContain('("/native/skills/skill-0/SKILL.md")');
    expect(index.text).not.toContain("workspace_read");
    expect(index.text).not.toContain("skills_list");
    const partial = skillDiscoveryIndex([], true);
    expect(partial.metrics.incomplete).toBe(true);
    expect(partial.text).toContain("Plugin discovery is partial");
    expect(partial.metrics.bytes).toBe(Buffer.byteLength(partial.text, "utf8"));
  });
});

describe("finding skills among many", () => {
  it("lists the skills that fit the bot first, and leaves the rest as they were", () => {
    const others = ["ledger", "invoices", "payroll", "calendar"].map((name) => ({ name, description: "Nothing to do with tax" }));
    const skills = [...others, { name: "tax-notes", description: "Prepares tax filing notes" }, { name: "tax-forms", description: "Fills tax forms" }];
    const ranked = rankNativeSkills(skills, { name: "Tax helper", role: "Prepares tax filing notes and tax forms for the owner" });
    expect(ranked.map((skill) => skill.name).slice(0, 2)).toEqual(["tax-notes", "tax-forms"]);
    expect(new Set(ranked.map((skill) => skill.name))).toEqual(new Set(skills.map((skill) => skill.name)));
    expect(rankNativeSkills(skills, {}).map((skill) => skill.name)).toEqual(skills.map((skill) => skill.name));
  });

  it("matches each word of a query in a name, even a longer one", () => {
    const rows = [
      row(1, { name: "monthly-invoices" }), row(2, { name: "invoice", id: "person:skill:invoice" }),
      row(3, { name: "expense-reports" }), row(4, { name: "invoices-export", id: "person:skill:invoices-export" }),
    ];
    expect(skillDiscoveryPage(rows, "monthly invoices").skills.map((entry) => entry.name)).toEqual(["monthly-invoices", "invoices-export"]);
    expect(skillDiscoveryPage(rows, "expense reports").skills.map((entry) => entry.name)).toEqual(["expense-reports"]);
    expect(skillDiscoveryPage(rows, "invoices").skills.map((entry) => entry.name)).toEqual(["invoices-export", "monthly-invoices", "invoice"]);
  });
});
