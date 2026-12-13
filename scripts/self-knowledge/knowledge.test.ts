// The sagax_help knowledge base (server/self-knowledge/knowledge.generated.json)
// matches the code: a tool, a permission, a Settings page, a menu entry, an
// engine or a guide that cannot be regenerated fails
// here. Docs, AGENTS.md and release notes may drift between builds: every
// `pnpm build:server` regenerates the whole base.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { auditKnowledgeText, buildKnowledge, KNOWLEDGE_FILE, serializeKnowledge, settingsSectionRows } from "./build.ts";
import { GUIDES } from "./guides.ts";
import { plainText, slug, splitHeadings } from "./markdown.ts";
import type { KnowledgeBase, KnowledgeSection } from "../../server/self-knowledge/self-knowledge-types.ts";
import { availableTools } from "../../server/drivers/agents-catalog.ts";
import { MCP_PERMISSIONS } from "../../server/mcp/mcp-permissions.ts";

/** Developer notes left out of the generated base (see build.ts; moved to docs/code/ by #3292). */
const AGENTS_NOTES_LEFT_OUT = new Set(["doc:docs/code/security.md#misuse-guardrails-2026-10-12"]);

const root = join(import.meta.dirname, "..", "..");
const generated = JSON.parse(readFileSync(join(root, KNOWLEDGE_FILE), "utf8")) as KnowledgeBase;
const fresh = buildKnowledge(root, generated.generated);
const STRICT = new Set(["tool", "setting", "menu", "engine", "guide"]);
const strict = (base: KnowledgeBase) => base.sections.filter((section) => STRICT.has(section.kind));
const RUN = "stale: run `pnpm gen:self-knowledge` to generate the local knowledge base";

describe("self-knowledge base", () => {
  // 2026-11-05 (#2053): SECTIONS lives in settings-nav.ts; an empty parse used
  // to TypeError on pageLabel.english when cards looked up a missing page.
  it("finds a non-empty Settings section list from settings-nav.ts", () => {
    const rows = settingsSectionRows(root);
    expect(rows.length, "settings-nav.ts SECTIONS must yield at least one page").toBeGreaterThan(0);
    // #4457: the seven pages (Account is a card of General)
    expect(rows.some((row) => row.id === "general")).toBe(true);
    expect(rows.every((row) => row.labelKey && row.keywords.length > 0)).toBe(true);
  });

  // #4329 lot 2: the bots link's technical fields are its part of the xAI
  // provider page's one Advanced, not Providers > Advanced; the base says
  // where they really are.
  it("places the bots link's technical fields in the xAI page's Advanced, not Providers > Advanced", () => {
    const card = fresh.sections.find((section) => section.id === "card:providers.linkedGrokBot.advanced");
    // Updated for D-20261211-004: the provider pages are one page further on Account (Connected accounts).
    expect(card?.where).toContain("Settings > Account > SpaceXSI > Advanced > Your bots there");
    expect(card?.where).toContain("Réglages > Compte > SpaceXSI > Avancé > Tes bots là-bas");
    const page = fresh.sections.find((section) => section.id === "card:providers.advanced");
    expect(card?.title).not.toBe(page?.title);
  });

  it("names settings-nav.ts when SECTIONS is missing, never TypeErrors later", () => {
    const dir = mkdtempSync(join(tmpdir(), "self-knowledge-nav-"));
    mkdirSync(join(dir, "src/components/settings"), { recursive: true });
    writeFileSync(join(dir, "src/components/settings/settings-nav.ts"), "export const OTHER = 1;\n");
    expect(() => settingsSectionRows(dir)).toThrow(/settings-nav\.ts.*export const SECTIONS/);
  });

  it("is up to date with the tools, permissions, Settings, menus, engines and guides", () => {
    const want = new Map(strict(fresh).map((section) => [section.id, section]));
    const have = new Map(strict(generated).map((section) => [section.id, section]));
    expect([...have.keys()], RUN).toEqual([...want.keys()]);
    for (const [id, section] of want) expect(have.get(id), `${id} ${RUN}`).toEqual(section);
    expect(generated.version, RUN).toBe(fresh.version);
  });

  it("covers every tool of the catalog with its permission", () => {
    const ids = new Set(generated.sections.map((section) => section.id));
    const full = availableTools({
      externalRuntime: false, coordinating: false, ownThreadCreation: true, skillAuthoring: true, sharedComputers: true,
      voiceNotes: true, meetings: true, cloudHome: false, memoryEnabled: true, chief: true, createBots: true,
      botId: "b", agentApi: true, perspicax: true, claims: true,
    }) as Array<{ name: string }>;
    for (const tool of full) expect(ids.has(`tool:${tool.name}`), `tool:${tool.name} ${RUN}`).toBe(true);
    const help = generated.sections.find((section) => section.id === "tool:sagax_help")!;
    expect(help.access).toContain("help:read");
    for (const permission of MCP_PERMISSIONS.filter((entry) => entry.tool && entry.source === "sagax")) {
      const section = generated.sections.find((entry) => entry.id === `tool:${permission.tool}`);
      if (section) expect(section.access, permission.key).toContain(permission.key);
    }
  });

  // #2714: a bot asked to install Sagax Remote Access unattended must know
  // the flow from sagax_help and the tool descriptions, never search the disk.
  it("loads the remote control knowledge and describes the unattended tools", () => {
    const guide = generated.sections.find((section) => section.id === "guide:remote-access-unattended");
    expect(guide, `guide:remote-access-unattended ${RUN}`).toBeDefined();
    for (const word of ["remote_support_hosts", "remote_support_host_code", "install_commands", "host_id", "sudo", "PowerShell", "remote_support_not_permitted", "remote_support_host_refused", "Talon"]) {
      expect(guide!.text, word).toContain(word);
    }
    expect(guide!.keywords).toMatch(/unattended/);
    // #2725: on a Sagax without these tools (not linked to Perspicax) the bot
    // answers at once instead of hunting for them or for an organization id.
    expect(guide!.text).toMatch(/not in your own tool list[^.]*answer in your first reply with no other call/);
    expect(guide!.text).toMatch(/Never pass or ask for an organization id/);
    expect(guide!.text).toMatch(/Do not look for the tools/);
    const full = availableTools({
      externalRuntime: false, coordinating: false, ownThreadCreation: true, skillAuthoring: true, sharedComputers: true,
      voiceNotes: true, meetings: true, cloudHome: false, memoryEnabled: true, chief: true, createBots: true,
      botId: "b", agentApi: true, perspicax: true, claims: true,
    }) as Array<{ name: string; description: string; inputSchema: { properties?: Record<string, unknown> } }>;
    const tool = (name: string) => full.find((entry) => entry.name === name);
    for (const name of ["remote_support_hosts", "remote_support_host_code", "remote_support_host_revoke"]) {
      expect(tool(name), name).toBeDefined();
      expect(tool(name)!.description).toMatch(/unattended/i);
      expect(generated.sections.some((section) => section.id === `tool:${name}`), `tool:${name} ${RUN}`).toBe(true);
    }
    expect(tool("remote_support_host_code")!.description).toContain("install_commands");
    expect(tool("remote_support_host_code")!.description).toMatch(/Do not search this computer/);
    expect(tool("remote_support_open")!.inputSchema.properties).toHaveProperty("host_id");
    expect(tool("remote_support_open")!.description).toContain("remote_support_host_code");
  });

  it("checks every reference of the hand-written guides", () => {
    expect(GUIDES.length).toBeGreaterThan(10);
    for (const guide of GUIDES) {
      expect(guide.refs.length, guide.id).toBeGreaterThan(0);
      expect(guide.text, guide.id).not.toMatch(/[–—]/);
    }
  });

  it("is deterministic and carries its version and day", () => {
    expect(serializeKnowledge(buildKnowledge(root, generated.generated))).toBe(serializeKnowledge(fresh));
    expect(buildKnowledge(root, "2000-01-01").hash).toBe(fresh.hash);
    expect(generated.version).toBe(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).forkVersion);
    expect(generated.generated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(generated.perspicax?.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("holds no secret and stays small", () => {
    const text = readFileSync(join(root, KNOWLEDGE_FILE), "utf8");
    expect(text.length).toBeLessThan(2_500_000);
    expect(auditKnowledgeText(text)).toEqual([]);
    // The audit itself catches what it must (the generator exits 1 on any).
    expect(auditKnowledgeText("key sk-ant-abcdefghijklmnopqrstuvwxyz0123")).toHaveLength(1);
    expect(auditKnowledgeText("write to someone@gmail.com")).toHaveLength(1);
    expect(auditKnowledgeText("PI_KIT_PACKAGES=\"npm:example-pi-package@1.2.3\"")).toEqual([]);
    expect(auditKnowledgeText("which team holds client:Acme")).toHaveLength(1);
    expect(auditKnowledgeText("disk-and-expired-approvals and hello@pulsatrix.ca")).toEqual([]);
  });

  it("keeps each section short and sourced", () => {
    for (const section of generated.sections as KnowledgeSection[]) {
      expect(section.text.length, section.id).toBeLessThanOrEqual(3000);
      expect(section.source, section.id).toBeTruthy();
    }
  });

  it("keeps a generated section for every AGENTS.md ## heading", () => {
    const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
    const headings = agents.split("\n")
      .filter((line) => /^##\s/.test(line))
      .map((line) => line.replace(/^##\s+/, "").replace(/\s+#*$/, ""));
    // Fence false-positives must not swallow later ## (issue #1738).
    expect(splitHeadings(agents, 2).parts.map((part) => part.title)).toEqual(headings);
    const noteIds = fresh.sections.filter((section) => section.source === "AGENTS.md").map((section) => section.id);
    for (const heading of headings) {
      const base = `doc:AGENTS.md#${slug(heading) || "intro"}`;
      if (AGENTS_NOTES_LEFT_OUT.has(base)) continue;
      expect(
        noteIds.some((id) => id === base || id.startsWith(`${base}-`)),
        `missing notes section for ## ${heading}`,
      ).toBe(true);
    }
  });

  it("does not treat a folded list line that cites fences as a code fence", () => {
    const markdown = [
      "## Before",
      "",
      "Intro.",
      "",
      "- Prompt: ```chart, ```csv,",
      "  ```widget, ```cw, show_widget only when asked",
      "",
      "## After the false fence",
      "",
      "This heading must still become its own section, not vanish inside a fence.",
      "",
    ].join("\n");
    expect(splitHeadings(markdown, 2).parts.map((part) => part.title)).toEqual([
      "Before",
      "After the false fence",
    ]);
  });
});

// #3398: Slack as a channel between a team and a bot is removed for now; the
// model is not told it sits under Edit bot while no surface offers it.
describe("self-knowledge: team chat channels removed", () => {
  it("has no Slack bot setting while TEAM_CHAT_CHANNELS_OFFERED is false", async () => {
    const { TEAM_CHAT_CHANNELS_OFFERED } = await import("../../shared/team-chat-channels.ts");
    const ids = (base: KnowledgeBase) => base.sections.map((section) => section.id);
    expect(TEAM_CHAT_CHANNELS_OFFERED).toBe(false);
    expect(ids(fresh)).not.toContain("bot-setting:slack");
    expect(ids(generated)).not.toContain("bot-setting:slack");
    expect(ids(fresh)).toContain("bot-setting:voice");
  });
});

describe("plainText links", () => {
  it("keeps a link's words, and a link written in a code span as the literal form", () => {
    expect(plainText("See [the page](https://example.com/page) now")).toBe("See the page now");
    expect(plainText("A record link is `[#481516](sagax://record/{product}/{kind}/{id})` here")).toBe("A record link is `[#481516](sagax://record/{product}/{kind}/{id})` here");
  });
});
