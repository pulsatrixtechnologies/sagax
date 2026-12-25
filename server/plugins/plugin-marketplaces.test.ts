import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readMarketplaceManifest } from "../bots/bot-plugins.ts";
import { notePluginFolderChanged } from "../sandbox/sandbox-plugin-digests.ts";
import {
  isManifestUrl,
  marketplaceServerName,
  marketplaceVisibility,
  marketplaceVisibleTo,
  PluginMarketplaces,
  pluginInstallPlan,
  pluginRevision,
  readPluginManifestInfo,
  pluginUpdateAvailable,
  planServerUpdate,
  updatedServerEntry,
} from "./plugin-marketplaces.ts";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "sagax-marketplaces-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function write(root: string, files: Record<string, string | object>) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content));
  }
}

const SKILL = "---\nname: release-notes\ndescription: Writes release notes.\n---\n\n# Release notes\n";

function marketplaceRepo(root: string) {
  write(root, {
    ".claude-plugin/marketplace.json": {
      name: "demo-harbor", owner: { name: "Owner" },
      plugins: [
        { name: "notes", source: "./plugins/notes", description: "Notes server and a skill", version: "1.2.0" },
        { name: "remote-one", source: { source: "github", repo: "acme/remote-plugin" }, description: "Elsewhere" },
        { name: "by-url", source: { source: "git", url: "https://git.example.com/team/plugin.git" } },
        { name: "../escape", source: "./x" },
        { name: "nosource" },
      ],
    },
    "plugins/notes/.claude-plugin/plugin.json": { name: "notes", version: "1.2.0", mcpServers: { search: { type: "http", url: "https://mcp.example.com/search" } } },
    "plugins/notes/.mcp.json": { mcpServers: { notes: { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/server.js"], env: { NOTES_DIR: "${CLAUDE_PLUGIN_ROOT}/data" } } } },
    "plugins/notes/skills/release-notes/SKILL.md": SKILL,
    "plugins/notes/skills/broken/SKILL.md": "no frontmatter",
    "plugins/notes/agents/helper.md": "agent",
    "plugins/notes/commands/go.md": "command",
  });
}

describe("marketplace manifest", () => {
  it("reads the Claude Code format: path, github and git sources; drops invalid entries", () => {
    const root = join(dir, "repo");
    marketplaceRepo(root);
    const manifest = readMarketplaceManifest(root);
    expect(manifest.name).toBe("demo-harbor");
    expect(manifest.plugins.map((plugin) => [plugin.name, plugin.source.kind])).toEqual([
      ["notes", "path"], ["remote-one", "git"], ["by-url", "git"],
    ]);
    expect(manifest.plugins[0]).toMatchObject({ version: "1.2.0", source: { path: "./plugins/notes" } });
    expect(manifest.plugins[1]!.source).toMatchObject({ git: { id: "acme/remote-plugin" } });
  });

  it("tells a manifest address from a repository", () => {
    expect(isManifestUrl("https://example.com/.claude-plugin/marketplace.json")).toBe(true);
    expect(isManifestUrl("acme/plugins")).toBe(false);
    expect(isManifestUrl("https://github.com/acme/plugins")).toBe(false);
    expect(isManifestUrl("http://example.com/marketplace.json")).toBe(false);
  });
});

describe("install mapping: a plugin becomes MCP servers and skills", () => {
  it("maps .mcp.json and plugin.json servers, the plugin root, and valid skills", () => {
    const root = join(dir, "repo");
    marketplaceRepo(root);
    const pluginRoot = join(root, "plugins", "notes");
    const plan = pluginInstallPlan(pluginRoot);
    expect(plan.servers).toEqual([
      { name: "notes", entry: { command: "node", args: [`${pluginRoot}/server.js`], env: { NOTES_DIR: `${pluginRoot}/data` } } },
      { name: "search", entry: { type: "http", url: "https://mcp.example.com/search" } },
    ]);
    expect(plan.skills.map((skill) => skill.name)).toEqual(["release-notes"]);
    expect(plan.skipped).toEqual([expect.stringContaining("skill broken")]);
  });

  it("I1: reads agents/*.md and the plugin's shown name, for an import as a team", () => {
    const root = join(dir, "repo");
    marketplaceRepo(root);
    const pluginRoot = join(root, "plugins", "notes");
    expect(pluginInstallPlan(pluginRoot).agents).toEqual([{ file: "helper.md", text: "agent" }]);
    expect(readPluginManifestInfo(pluginRoot)).toEqual({ name: "notes", version: "1.2.0" });
  });

  it("names servers safely and puts the plugin in front on a clash", () => {
    expect(marketplaceServerName("Notes Server", "notes", new Set())).toBe("notes-server");
    expect(marketplaceServerName("github", "devtools", new Set(["github"]))).toBe("devtools-github");
    expect(marketplaceServerName("github", "devtools", new Set(["github", "devtools-github"]))).toBe("github-2");
  });
});

describe("the installation's marketplaces", () => {
  const store = (git?: (url: string, into: string) => void, fetchText?: (url: string) => Promise<string>) => new PluginMarketplaces({
    dataDir: join(dir, "data"),
    gitEnvironment: () => ({}),
    policy: () => undefined,
    now: () => 1_000,
    git: async (args) => {
      const into = args.at(-1)!;
      const url = args.at(-2)!;
      if (!git) throw new Error("no git");
      git(url, into);
    },
    ...(fetchText ? { fetchText } : {}),
  });

  it("adds a repository shallowly, lists its plugins and installs one into its own folder", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const clones: string[] = [];
    const markets = store((url, into) => {
      clones.push(url);
      cpSync(source, into, { recursive: true });
    });
    const view = await markets.add({ source: "example-org/marketplace", ref: "main" }, undefined);
    expect(clones).toEqual(["https://github.com/example-org/marketplace.git"]);
    expect(view).toMatchObject({ name: "demo-harbor", source: "example-org/marketplace", ref: "main" });
    expect(view.plugins.map((plugin) => plugin.name)).toEqual(["notes", "remote-one", "by-url"]);
    const read = await markets.readPlugin("demo-harbor", "notes", undefined);
    expect(read.plan.agents.map((agent) => agent.file)).toEqual(["helper.md"]);
    expect(read.manifest).toMatchObject({ name: "notes", version: "1.2.0" });
    // I1: reading a plugin leaves nothing behind and installs nothing
    expect(readdirSync(join(dir, "data", "marketplaces", "plugins")).filter((name) => name.startsWith(".read-"))).toEqual([]);
    expect((await markets.list())[0]!.plugins[0]).toMatchObject({ installed: false });
    const prepared = await markets.prepare("demo-harbor", "notes", undefined);
    expect(prepared.dir).toBe(join(dir, "data", "marketplaces", "plugins", "demo-harbor", "notes"));
    expect(prepared.plan.servers.map((server) => server.name)).toEqual(["notes", "search"]);
    await markets.recordInstall("demo-harbor", "notes", { version: prepared.version, servers: ["notes", "search"], skills: ["release-notes"] });
    expect((await markets.list())[0]!.plugins[0]).toMatchObject({ installed: true, servers: ["notes", "search"], skills: ["release-notes"] });
    await expect(markets.remove("demo-harbor")).rejects.toMatchObject({ code: "has_plugins" });
    expect((await markets.recordUninstall("demo-harbor", "notes")).servers).toEqual(["notes", "search"]);
    await markets.remove("demo-harbor");
    expect(await markets.list()).toEqual([]);
  });

  it("adds a marketplace by the address of its manifest and reads plugin files over https", async () => {
    const pages: Record<string, string> = {
      "https://example.com/m/.claude-plugin/marketplace.json": JSON.stringify({ name: "web", plugins: [{ name: "docs", source: "./plugins/docs" }] }),
      "https://example.com/m/plugins/docs/.mcp.json": JSON.stringify({ docs: { type: "sse", url: "https://mcp.example.com/sse" } }),
    };
    const markets = store(undefined, async (url) => {
      if (!(url in pages)) throw new Error("404");
      return pages[url]!;
    });
    const view = await markets.add({ source: "https://example.com/m/.claude-plugin/marketplace.json" }, undefined);
    expect(view).toMatchObject({ name: "web", source: "https://example.com/m/.claude-plugin/marketplace.json" });
    const prepared = await markets.prepare("web", "docs", undefined);
    expect(prepared.plan.servers).toEqual([{ name: "docs", entry: { type: "sse", url: "https://mcp.example.com/sse" } }]);
  });

  it("applies the organization's allowed marketplaces to a shared one", async () => {
    const markets = new PluginMarketplaces({
      dataDir: join(dir, "data"), gitEnvironment: () => ({}), policy: () => ({ mode: "list", allow: ["acme/*"] }),
      git: async () => { throw new Error("must not clone"); },
    });
    await expect(markets.add({ source: "other/plugins" }, undefined, { visibility: "org" })).rejects.toMatchObject({ code: "marketplace_not_allowed" });
  });

  it("lets a person keep a private marketplace outside the list for their own bots, never shared or installed for everyone (#1098)", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const markets = new PluginMarketplaces({
      dataDir: join(dir, "data"), gitEnvironment: () => ({}), policy: () => ({ mode: "list", allow: ["acme/*"] }),
      now: () => 1_000,
      git: async (args) => { cpSync(source, args.at(-1)!, { recursive: true }); },
    });
    const viewer = { principal: "person-1" };
    const view = await markets.add({ source: "other/plugins" }, "person-1", { viewer });
    expect(view).toMatchObject({ name: "demo-harbor", visibility: "private" });
    await expect(markets.setVisibility("demo-harbor", "org", viewer)).rejects.toMatchObject({ code: "marketplace_not_allowed" });
    await expect(markets.prepare("demo-harbor", "notes", "person-1", viewer)).rejects.toMatchObject({ code: "marketplace_not_allowed" });
    // fetched again, it stays the person's own
    await expect(markets.refresh("demo-harbor", "person-1", { viewer })).resolves.toMatchObject({ visibility: "private" });
    // their account deleted: it goes, with its copy; another person's deletion leaves it
    await markets.forgetPerson("person-2");
    expect(markets.record("demo-harbor")).toBeDefined();
    await markets.forgetPerson("person-1");
    expect(markets.record("demo-harbor")).toBeUndefined();
    expect(existsSync(markets.repoPath("demo-harbor"))).toBe(false);
  });
});

describe("updating an installed plugin in place", () => {
  const store = (source: string) => new PluginMarketplaces({
    dataDir: join(dir, "data"),
    gitEnvironment: () => ({}),
    policy: () => undefined,
    now: () => 1_000,
    git: async (args) => { cpSync(source, args.at(-1)!, { recursive: true }); },
  });

  it("offers an update when the version or the plugin's files change", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const markets = store(source);
    await markets.add({ source: "acme/marketplace" }, undefined);
    const prepared = await markets.prepare("demo-harbor", "notes", undefined);
    expect(prepared.revision).toMatch(/^sha256:[0-9a-f]{64}$/);
    await markets.recordInstall("demo-harbor", "notes", { version: prepared.version, revision: prepared.revision, servers: ["notes", "search"], serverNames: { notes: "notes", search: "search" }, skills: ["release-notes"] });
    expect((await markets.list())[0]!.plugins[0]).not.toHaveProperty("updateAvailable");

    write(source, { "plugins/notes/skills/release-notes/SKILL.md": `${SKILL}\nNow with dates.\n` });
    await markets.refresh("demo-harbor", undefined);
    expect((await markets.list())[0]!.plugins[0]).toMatchObject({ version: "1.2.0", updateAvailable: true });

    const manifest = JSON.parse(readFileSync(join(source, ".claude-plugin/marketplace.json"), "utf8")) as { plugins: Array<{ version?: string }> };
    manifest.plugins[0]!.version = "1.3.0";
    write(source, { ".claude-plugin/marketplace.json": manifest });
    await markets.refresh("demo-harbor", undefined);
    expect((await markets.list())[0]!.plugins[0]).toMatchObject({ version: "1.3.0", installedVersion: "1.2.0", updateAvailable: true });

    const next = await markets.prepare("demo-harbor", "notes", undefined);
    const updated = await markets.recordUpdate("demo-harbor", "notes", { version: next.version, revision: next.revision, servers: ["notes"], serverNames: { notes: "notes" }, skills: [] });
    expect(updated).toMatchObject({ version: "1.3.0", servers: ["notes"], skills: [], installedAt: 1_000, updatedAt: 1_000 });
    expect((await markets.list())[0]!.plugins[0]).not.toHaveProperty("updateAvailable");
    await expect(markets.recordUpdate("demo-harbor", "remote-one", { servers: [], serverNames: {}, skills: [] })).rejects.toThrow();
  });

  it("carries the action a version's update needs from the person, for the update card only (#6409)", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const markets = store(source);
    await markets.add({ source: "acme/marketplace" }, undefined);
    const prepared = await markets.prepare("demo-harbor", "notes", undefined);
    expect(prepared.revision).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(prepared.version).toBe("1.2.0");
    await markets.recordInstall("demo-harbor", "notes", { version: prepared.version, revision: prepared.revision, servers: ["notes"], serverNames: { notes: "notes" }, skills: [] });
    expect((await markets.list())[0]!.plugins[0]).not.toHaveProperty("requiresAction");

    const manifest = JSON.parse(readFileSync(join(source, ".claude-plugin/marketplace.json"), "utf8")) as { plugins: Array<Record<string, unknown>> };
    manifest.plugins[0]!.version = "1.3.0";
    manifest.plugins[0]!.requiresAction = { kind: "reconnect", text: "Reconnect the account", opens: "page", appliesTo: "1.3.0" };
    write(source, { ".claude-plugin/marketplace.json": manifest });
    write(source, { "plugins/notes/.claude-plugin/plugin.json": { name: "notes", version: "1.3.0", mcpServers: { notes: { command: "node" } } } });
    await markets.refresh("demo-harbor", undefined);
    expect((await markets.list())[0]!.plugins[0]).toMatchObject({ version: "1.3.0", installedVersion: "1.2.0", updateAvailable: true, requiresAction: { kind: "reconnect", text: "Reconnect the account", opens: "page", appliesTo: "1.3.0" } });

    // after the update, the installed version is the one it asked about: the declaration no longer offers anything
    const next = await markets.prepare("demo-harbor", "notes", undefined);
    await markets.recordUpdate("demo-harbor", "notes", { version: next.version, revision: next.revision, servers: ["notes"], serverNames: { notes: "notes" }, skills: [] });
    expect((await markets.list())[0]!.plugins[0]).toMatchObject({ version: "1.3.0" });
    expect((await markets.list())[0]!.plugins[0]).not.toHaveProperty("updateAvailable");
  });

  it("compares only what both sides know", () => {
    expect(pluginUpdateAvailable({ version: "1.0.0" }, { version: "1.1.0" })).toBe(true);
    expect(pluginUpdateAvailable({ version: "1.0.0", revision: "a" }, { version: "1.0.0", revision: "b" })).toBe(true);
    expect(pluginUpdateAvailable({ version: "1.0.0", revision: "a" }, { version: "1.0.0", revision: "a" })).toBe(false);
    expect(pluginUpdateAvailable({}, { version: "2.0.0", revision: "b" })).toBe(false);
    expect(pluginUpdateAvailable({ revision: "a" }, {})).toBe(false);
  });

  it("names a plugin kept elsewhere by its repository, and digests files only", async () => {
    const root = join(dir, "repo");
    marketplaceRepo(root);
    const [notes, remote] = readMarketplaceManifest(root).plugins;
    expect(await pluginRevision(root, remote!)).toBe("git:acme/remote-plugin#:");
    expect(await pluginRevision(root, notes!, "https://example.com/marketplace.json")).toBeUndefined();
    const before = await pluginRevision(root, notes!);
    mkdirSync(join(root, "plugins/notes/.git"));
    writeFileSync(join(root, "plugins/notes/.git/HEAD"), "ref");
    notePluginFolderChanged(join(root, "plugins/notes"));
    expect(await pluginRevision(root, notes!)).toBe(before);
    write(root, { "plugins/notes/agents/helper.md": "changed" });
    notePluginFolderChanged(join(root, "plugins/notes"));
    expect(await pluginRevision(root, notes!)).not.toBe(before);
  });

  it("keeps each server under the name it was added as, adds new ones and drops the rest", () => {
    const plan = { servers: [{ name: "notes", entry: { command: "node" } }, { name: "search", entry: { url: "https://x.test/mcp" } }], skills: [], agents: [], skipped: [] };
    expect(planServerUpdate(plan, { name: "notes", servers: ["notes-x", "old"], serverNames: { notes: "notes-x", gone: "old" } })).toEqual({
      keep: [{ name: "notes", stored: "notes-x", entry: { command: "node" } }],
      add: [{ name: "search", entry: { url: "https://x.test/mcp" } }],
      remove: ["old"],
    });
    // installed before the names were kept: the plain, prefixed or numbered name
    expect(planServerUpdate(plan, { name: "notes", servers: ["notes", "notes-search"] })).toMatchObject({
      keep: [{ name: "notes", stored: "notes" }, { name: "search", stored: "notes-search" }], add: [], remove: [],
    });
    expect(planServerUpdate(plan, { name: "notes", servers: ["search-ab12cd"] }).keep).toEqual([]);
  });

  it("keeps the person's values, switch and turned-off tools over the plugin's new entry", () => {
    const remote = updatedServerEntry(
      { type: "http", url: "https://old.test/mcp", headers: { Authorization: "mine" }, enabled: false, disabledTools: ["delete"], source: "demo-harbor" },
      { type: "http", url: "https://new.test/mcp", headers: { "X-Plugin": "1", Authorization: "placeholder" } },
      "demo-harbor",
    );
    expect(remote).toEqual({ type: "http", url: "https://new.test/mcp", headers: { "X-Plugin": "1", Authorization: "mine" }, enabled: false, disabledTools: ["delete"], source: "demo-harbor" });
    const command = updatedServerEntry(
      { command: "node", args: ["a.js"], env: { TOKEN: "mine" }, enabled: true, source: "demo-harbor" },
      { command: "node", args: ["b.js"], env: { MODE: "fast" } },
      "demo-harbor",
    );
    expect(command).toEqual({ command: "node", args: ["b.js"], env: { MODE: "fast", TOKEN: "mine" }, enabled: true, source: "demo-harbor" });
    expect(updatedServerEntry({ type: "http", url: "https://a.test", headers: {}, enabled: true }, { command: "node" }, "demo-harbor")).toMatchObject({ enabled: false });
  });
});

describe("per-marketplace visibility (private to a person vs org-wide)", () => {
  const makeStore = (source: string) => new PluginMarketplaces({
    dataDir: join(dir, "data"),
    gitEnvironment: () => ({}),
    policy: () => undefined,
    now: () => 1_000,
    git: async (args) => { cpSync(source, args.at(-1)!, { recursive: true }); },
  });

  const alice = { principal: "alice" };
  const bob = { principal: "bob" };

  it("fails closed: an unknown or missing visibility reads as private", () => {
    expect(marketplaceVisibility({})).toBe("private");
    expect(marketplaceVisibility({ visibility: "org" })).toBe("org");
    expect(marketplaceVisibility({ visibility: "garbage" as unknown as "org" })).toBe("private");
  });

  it("marketplaceVisibleTo: org is public, private is the owner's only", () => {
    expect(marketplaceVisibleTo({ visibility: "org", addedBy: "alice" }, bob)).toBe(true);
    expect(marketplaceVisibleTo({ visibility: "private", addedBy: "alice" }, alice)).toBe(true);
    expect(marketplaceVisibleTo({ visibility: "private", addedBy: "alice" }, bob)).toBe(false);
    // the host operator / solo owner (seesAll) and an unfiltered call see all
    expect(marketplaceVisibleTo({ visibility: "private", addedBy: "alice" }, { seesAll: true })).toBe(true);
    expect(marketplaceVisibleTo({ visibility: "private", addedBy: "alice" }, undefined)).toBe(true);
    // a private marketplace with no known owner is nobody's but the operator's
    expect(marketplaceVisibleTo({ visibility: "private" }, bob)).toBe(false);
  });

  it("defaults a newly added marketplace to private, owned by the actor", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const markets = makeStore(source);
    const view = await markets.add({ source: "alice/marketplace" }, "alice");
    expect(view).toMatchObject({ visibility: "private", mine: true });
    // alice sees it; bob does not; it is not reachable by bob
    expect((await markets.list(alice)).map((market) => market.name)).toEqual(["demo-harbor"]);
    expect(await markets.list(bob)).toEqual([]);
    expect(markets.canAccess("demo-harbor", alice)).toBe(true);
    expect(markets.canAccess("demo-harbor", bob)).toBe(false);
  });

  it("stops bob from reaching alice's private marketplace (install, refresh, remove)", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const markets = makeStore(source);
    await markets.add({ source: "alice/marketplace" }, "alice");
    await expect(markets.prepare("demo-harbor", "notes", "bob", bob)).rejects.toMatchObject({ code: "not_found" });
    await expect(markets.refresh("demo-harbor", "bob", { viewer: bob })).rejects.toMatchObject({ code: "not_found" });
    await expect(markets.remove("demo-harbor", bob)).rejects.toMatchObject({ code: "not_found" });
    await expect(markets.setVisibility("demo-harbor", "org", bob)).rejects.toMatchObject({ code: "not_found" });
    // the owner can still prepare
    await expect(markets.prepare("demo-harbor", "notes", "alice", alice)).resolves.toMatchObject({ dir: expect.any(String) });
  });

  it("lets the owner share a marketplace org-wide, then everyone sees it", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const markets = makeStore(source);
    await markets.add({ source: "alice/marketplace" }, "alice");
    expect(await markets.list(bob)).toEqual([]);
    const shared = await markets.setVisibility("demo-harbor", "org", alice);
    expect(shared).toMatchObject({ visibility: "org" });
    expect((await markets.list(bob)).map((market) => market.name)).toEqual(["demo-harbor"]);
    expect(markets.canAccess("demo-harbor", bob)).toBe(true);
    // bob sees it but it is not "his" to change the visibility of
    expect((await markets.list(bob))[0]).toMatchObject({ mine: false });
  });

  it("honours an explicit org visibility on add", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const markets = makeStore(source);
    const view = await markets.add({ source: "alice/marketplace" }, "alice", { visibility: "org" });
    expect(view).toMatchObject({ visibility: "org" });
    expect((await markets.list(bob)).map((market) => market.name)).toEqual(["demo-harbor"]);
  });

  it("migrates: a marketplace stored before visibility existed becomes private to its owner", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const markets = makeStore(source);
    await markets.add({ source: "alice/marketplace" }, "alice");
    // rewrite state.json without the visibility field, as an old install had it
    const statePath = join(dir, "data", "marketplaces", "state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8")) as { marketplaces: Record<string, Record<string, unknown>> };
    delete state.marketplaces["demo-harbor"]!.visibility;
    writeFileSync(statePath, JSON.stringify(state));
    const fresh = makeStore(source);
    expect((await fresh.list(alice))[0]).toMatchObject({ visibility: "private", mine: true });
    expect(await fresh.list(bob)).toEqual([]);
  });
});

describe("uninstalling a plugin's skills", () => {
  it("removes a library skill only when it came from that marketplace", async () => {
    const { installLibrarySkill, listLibrarySkills, removeLibrarySkillFrom } = await import("../skills/skill-library.ts");
    const root = join(dir, "library");
    expect("error" in installLibrarySkill({ name: "release-notes", instructions: SKILL, source: "demo-harbor", root })).toBe(false);
    expect(removeLibrarySkillFrom("release-notes", "other", root)).toEqual({ removed: false });
    expect(listLibrarySkills(root).map((skill) => skill.name)).toEqual(["release-notes"]);
    expect(removeLibrarySkillFrom("release-notes", "demo-harbor", root)).toEqual({ removed: true });
    expect(listLibrarySkills(root)).toEqual([]);
  });
});

describe("#3636: a pull never loses a record written while it runs", () => {
  function slowStore(source: string) {
    let release: () => void = () => undefined;
    let cloning: () => void = () => undefined;
    const started = new Promise<void>((resolve) => { cloning = resolve; });
    let hold = false;
    const markets = new PluginMarketplaces({
      dataDir: join(dir, "data"),
      gitEnvironment: () => ({}),
      policy: () => undefined,
      git: async (args) => {
        if (hold) {
          cloning();
          await new Promise<void>((resolve) => { release = resolve; });
        }
        cpSync(source, args.at(-1)!, { recursive: true });
      },
    });
    return { markets, started, hold: () => { hold = true; }, release: () => release() };
  }

  it("an install recorded while a pull is in flight survives the pull's write", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const slow = slowStore(source);
    await slow.markets.add({ source: "acme/marketplace" }, undefined);
    slow.hold();
    const pulling = slow.markets.pull("demo-harbor", undefined);
    await slow.started;
    const recording = slow.markets.recordInstall("demo-harbor", "notes", { version: "1.2.0", servers: ["notes"], skills: [] });
    slow.release();
    await Promise.all([pulling, recording]);
    expect(slow.markets.installed().map((plugin) => plugin.key)).toEqual(["notes@demo-harbor"]);
  });

  it("an uninstall recorded while a pull is in flight stays uninstalled", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const slow = slowStore(source);
    await slow.markets.add({ source: "acme/marketplace" }, undefined);
    await slow.markets.recordInstall("demo-harbor", "notes", { version: "1.2.0", servers: ["notes"], skills: [] });
    slow.hold();
    const pulling = slow.markets.pull("demo-harbor", undefined);
    await slow.started;
    const removing = slow.markets.recordUninstall("demo-harbor", "notes");
    slow.release();
    await Promise.all([pulling, removing]);
    expect(slow.markets.installed()).toEqual([]);
  });

  it("a marketplace taken in while a pull is in flight (no queue) survives the pull's write", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const slow = slowStore(source);
    await slow.markets.add({ source: "acme/marketplace" }, undefined);
    slow.hold();
    const pulling = slow.markets.pull("demo-harbor", undefined);
    await slow.started;
    slow.markets.adopt({ name: "other", record: { source: "acme/other", url: "https://github.com/acme/other.git", addedAt: 1, updatedAt: 1 } });
    slow.release();
    await pulling;
    expect(slow.markets.names()).toEqual(["demo-harbor", "other"]);
  });
});

describe("#3636: the date of the clone in hand", () => {
  it("is the last pull, not a visibility change", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const day = 24 * 60 * 60_000;
    let clock = day;
    const markets = new PluginMarketplaces({
      dataDir: join(dir, "data"), gitEnvironment: () => ({}), policy: () => undefined, now: () => clock,
      git: async (args) => { cpSync(source, args.at(-1)!, { recursive: true }); },
    });
    await markets.add({ source: "acme/marketplace" }, undefined);
    clock = 10 * day;
    await markets.setVisibility("demo-harbor", "org");
    expect(markets.record("demo-harbor")!.updatedAt).toBe(10 * day);
    expect(markets.clonedAt("demo-harbor")).toBe(day);
  });

  it("falls back to the clone folder's date for a record from before, never to updatedAt", async () => {
    const source = join(dir, "repo");
    marketplaceRepo(source);
    const markets = new PluginMarketplaces({
      dataDir: join(dir, "data"), gitEnvironment: () => ({}), policy: () => undefined, now: () => 5,
      git: async (args) => { cpSync(source, args.at(-1)!, { recursive: true }); },
    });
    await markets.add({ source: "acme/marketplace" }, undefined);
    const file = join(dir, "data", "marketplaces", "state.json");
    const state = JSON.parse(readFileSync(file, "utf8")) as { marketplaces: Record<string, Record<string, unknown>> };
    delete state.marketplaces["demo-harbor"]!.pulledAt;
    writeFileSync(file, JSON.stringify(state));
    expect(markets.clonedAt("demo-harbor")).toBe(Math.floor(statSync(markets.repoPath("demo-harbor")).mtimeMs));
    expect(markets.clonedAt("demo-harbor")).not.toBe(5);
  });
});
