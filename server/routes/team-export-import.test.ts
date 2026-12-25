import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { BotRecord } from "../store.ts";
import { createPluginTeamImporter, createTeamExportImportRoutes, type TeamExportImportRouteDeps } from "./team-export-import.ts";
import { PASS, type RouteContext } from "./table.ts";
import { anyWorkingFolder } from "../testing/any-working-folder.ts";

// I1: the plugin import's package and options, seen where the importer gets them.
const imports = vi.hoisted(() => ({ calls: [] as Array<{ document: any; options: any }> }));
vi.mock("../packages/package-import.ts", async (original) => {
  const actual = await original<typeof import("../packages/package-import.ts")>();
  return {
    ...actual,
    importPackageDocument: (document: any, options: any, importDeps: any) => {
      if (!importDeps?.__capture) return actual.importPackageDocument(document, options, importDeps);
      imports.calls.push({ document, options });
      return { name: document.package.team.name, section: document.package.team.name, bots: [], groups: [], group: null, routines: [], offeredSkills: [], connections: [], skipped: [], notes: [] };
    },
  };
});

const owner = { kind: "loopback", trust: "owner", scopes: ["admin"] } as unknown as RequestAuth;
const member = {
  kind: "session",
  scopes: ["client"],
  session: { id: "s1", principalId: "p1" },
} as unknown as RequestAuth;
const bot = { id: "b1", name: "Ada", hidden: false, color: "blue" } as BotRecord;

function deps(over: Partial<TeamExportImportRouteDeps> = {}): TeamExportImportRouteDeps {
  return {
    profileName: () => "Pat",
    bots: () => [bot],
    groups: () => [],
    sections: () => ["Ops"],
    sectionKey: (section) => section ?? "",
    listRoutines: () => [],
    mcpServers: () => ({}),
    readSectionContext: () => ({ text: "" }),
    readPublishedLibrary: () => null,
    writePublishedLibrary: () => undefined,
    readPublishedTeam: () => null,
    writePublishedTeam: () => undefined,
    defaultsPresetFor: () => ({ preset: null, skipped: [] }),
    collectTeamSkills: () => ({ ok: true, all: true, skillsByBot: new Map(), skipped: [], available: [] }),
    starterNotes: () => [],
    checkedExportSkillNames: () => ({ ok: true, names: [] }),
    collectExportSkills: () => new Map(),
    createBackup: (name) => ({ format: "openmaus.backup", name }),
    isPerspicax: () => false,
    workingFolder: anyWorkingFolder,
    creatingBotOwnerId: () => "p1",
    botCreationAllowed: () => true,
    personBotsReadOnly: () => false,
    botsReadOnlyRefusal: () => ({ error: "read-only", code: "org_bots_read_only" }),
    ownerChosenVisibility: (_auth, visibility) => visibility,
    memberImportReset: () => ({}),
    defaultSelection: async () => ({ instanceId: "i1", model: "m" }),
    packageImportDeps: () => ({}) as never,
    store: {
      bot: (id) => (id === "b1" ? bot : null),
      patchBot: () => bot,
      patchGroup: () => null,
    },
    importBackup: () => ({ bots: [], groups: [] }),
    sectionChannels: null,
    publicBot: (row) => row,
    groupWithThread: (group) => group,
    broadcast: () => undefined,
    viewerForApproval: () => ({}),
    projectBotTranscript: (row) => row,
    projectGroupTranscript: (group) => group,
    ...over,
  };
}

function ctx(path: string, method: string, body: unknown = null, auth: RequestAuth = owner, query = "") {
  const sent: Array<{ status: number; body: unknown }> = [];
  const context = {
    req: {} as IncomingMessage,
    res: {} as ServerResponse,
    url: new URL(`http://x${path}${query}`),
    path,
    method,
    auth,
    json: ((_res: unknown, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as RouteContext["json"],
    readBody: (async () => body) as RouteContext["readBody"],
  } satisfies RouteContext;
  return { context, sent };
}

describe("createTeamExportImportRoutes", () => {
  it("passes foreign paths", async () => {
    const route = createTeamExportImportRoutes(deps());
    expect(await route(ctx("/api/team-library/catalog", "GET").context)).toBe(PASS);
    expect(await route(ctx("/api/team-map", "GET").context)).toBe(PASS);
    expect(await route(ctx("/api/groups", "POST").context)).toBe(PASS);
  });

  it("exports a legacy manifest", async () => {
    const route = createTeamExportImportRoutes(deps());
    const call = ctx("/api/teams/export", "POST", { name: "Mine" });
    await route(call.context);
    expect(call.sent[0]?.status).toBe(200);
    expect(call.sent[0]?.body).toMatchObject({ team: { name: "Mine" } });
  });

  it("exports a backup through the injected helper", async () => {
    const createBackup = vi.fn((name: string) => ({ format: "openmaus.backup", name }));
    const route = createTeamExportImportRoutes(deps({ createBackup }));
    const call = ctx("/api/teams/export", "POST", { format: "backup" });
    await route(call.context);
    expect(createBackup).toHaveBeenCalledWith("Pat's Team");
    expect(call.sent[0]?.status).toBe(200);
  });

  it("refuses scout without a folder", async () => {
    const route = createTeamExportImportRoutes(deps());
    const call = ctx("/api/teams/scout", "GET", null, owner, "");
    await route(call.context);
    expect(call.sent[0]?.status).toBe(400);
  });

  it("refuses replace import mode", async () => {
    const route = createTeamExportImportRoutes(deps());
    const call = ctx("/api/teams/import", "POST", {}, owner, "?mode=replace");
    await route(call.context);
    expect(call.sent[0]?.status).toBe(400);
    expect((call.sent[0]?.body as { error: string } | undefined)?.error).toMatch(/no longer supported/);
  });

  it("refuses a read-only member import", async () => {
    const route = createTeamExportImportRoutes(deps({
      botCreationAllowed: () => false,
      personBotsReadOnly: () => true,
    }));
    const call = ctx("/api/teams/import", "POST", { format: "team" }, member, "?mode=add");
    await route(call.context);
    expect(call.sent[0]?.status).toBe(403);
    expect(call.sent[0]?.body).toMatchObject({ code: "org_bots_read_only" });
  });

  it("refuses member backup restore (admin only)", async () => {
    const route = createTeamExportImportRoutes(deps());
    const call = ctx("/api/teams/import", "POST", { format: "openmaus.backup" }, member, "?mode=add");
    await route(call.context);
    expect(call.sent[0]).toEqual({
      status: 403,
      body: { error: "Restoring a backup stays an admin's. Import a bot or a team file instead.", code: "admin_only" },
    });
  });

  it("#2045: export sees only the caller's team; another person's same name is 404", async () => {
    const aliceBot = { id: "a1", name: "Aria", hidden: false, section: "Ops", ownerUserId: "alice" } as BotRecord;
    const bobBot = { id: "b1", name: "Boris", hidden: false, section: "Ops", ownerUserId: "p1", color: "blue" } as BotRecord;
    const route = createTeamExportImportRoutes(deps({
      isPerspicax: () => true,
      bots: () => [aliceBot, bobBot],
      sections: () => ["Ops"],
      sectionsFor: () => ["Ops"],
      ownsBot: (row, auth) => (row.ownerUserId ?? "").toLowerCase() === (auth.kind === "session" ? auth.session.principalId : ""),
      readSectionContextFor: () => ({ text: "Bob brief" }),
    }));
    const foreign = ctx("/api/teams/export", "POST", { format: "package", version: 2, team: "AliceOnly" }, member);
    await route(foreign.context);
    expect(foreign.sent[0]?.status).toBe(404);

    const own = ctx("/api/teams/export", "POST", { format: "package", version: 2, team: "Ops", dryRun: true }, member);
    await route(own.context);
    expect(own.sent[0]?.status).toBe(200);
    const document = (own.sent[0]?.body as { document?: { package?: { agents?: Array<{ name?: string }> } } } | undefined)?.document;
    const names = document?.package?.agents?.map((agent) => agent.name) ?? [];
    expect(names).toContain("Boris");
    expect(names).not.toContain("Aria");
  });

  describe("I1: POST /api/teams/import-plugin", () => {
    const AGENT = "---\nname: px-architect\ndescription: Designs.\nmodel: claude-fable-5-1\ntools: Read, Grep\n---\nYou design.";
    const claude = {
      instanceId: "claude", driverKind: "claudeAgent",
      snapshot: { status: "ready", installed: true, auth: { status: "authenticated" } },
      models: { default: "claude-fable-5-1", options: [{ id: "claude-fable-5-1" }, { id: "claude-sonnet-5-5" }] },
    } as never;

    it("is absent where the server reads no plugins", async () => {
      const { context, sent } = ctx("/api/teams/import-plugin", "POST", { marketplace: "pulsatrix", plugin: "pulsatrix-dev" });
      await createTeamExportImportRoutes(deps())(context);
      expect(sent[0]!.status).toBe(404);
    });

    it("asks for the marketplace and the plugin", async () => {
      const route = createTeamExportImportRoutes(deps({ readPlugin: vi.fn(), engines: vi.fn() }));
      const { context, sent } = ctx("/api/teams/import-plugin", "POST", { marketplace: "pulsatrix" });
      await route(context);
      expect(sent[0]!.status).toBe(400);
    });

    it("refuses a plugin with no agents (422)", async () => {
      const route = createTeamExportImportRoutes(deps({
        readPlugin: async () => ({ plan: { agents: [], skipped: [] }, manifest: {} }),
        engines: async () => ({ instances: [] }),
      }));
      const { context, sent } = ctx("/api/teams/import-plugin", "POST", { marketplace: "pulsatrix", plugin: "empty" });
      await route(context);
      expect(sent[0]).toMatchObject({ status: 422, body: { code: "no_agents" } });
    });

    it("imports the agents as one team with each agent's model (claude-fable-5-1)", async () => {
      const seen: unknown[] = [];
      const readPlugin = vi.fn(async () => ({ plan: { agents: [{ file: "px-architect.md", text: AGENT }], skipped: ["agent huge.md (too big)", "skill broken (no frontmatter)"] }, manifest: { displayName: "Pulsatrix Dev" } }));
      const route = createTeamExportImportRoutes(deps({
        readPlugin,
        engines: async (auth) => { seen.push(auth); return { instances: [claude] }; },
        packageImportDeps: () => ({ __capture: true }) as never,
      }));
      const { context, sent } = ctx("/api/teams/import-plugin", "POST", { marketplace: "pulsatrix", plugin: "pulsatrix-dev" });
      await route(context);
      expect(readPlugin).toHaveBeenCalledWith("pulsatrix", "pulsatrix-dev", owner);
      expect(seen).toEqual([owner]);
      const call = imports.calls.at(-1)!;
      expect(call.document.package.team).toEqual({ name: "Pulsatrix Dev" });
      expect(call.document.package.agents.map((agent: { key: string }) => agent.key)).toEqual(["px-architect"]);
      expect(call.options).toMatchObject({ mode: "add", trust: "file", models: { "px-architect": { instanceId: "claude", model: "claude-fable-5-1" } } });
      expect(sent[0]).toMatchObject({ status: 201, body: { name: "Pulsatrix Dev", skipped: [{ part: "plugin", reason: "agent huge.md (too big)" }, { part: "plugin", reason: expect.stringContaining("Read, Grep stay a guideline") }] } });
    });

    // #2669: the Teams dialog and the bot tool preview before importing.
    it("#2669: previews the bots, their model and tools without importing", async () => {
      const before = imports.calls.length;
      const route = createTeamExportImportRoutes(deps({
        readPlugin: async () => ({ plan: { agents: [{ file: "px-architect.md", text: AGENT }], skipped: [] }, manifest: { displayName: "Pulsatrix Dev" } }),
        engines: async () => ({ instances: [claude] }),
        packageImportDeps: () => ({ __capture: true }) as never,
      }));
      const { context, sent } = ctx("/api/teams/import-plugin", "POST", { marketplace: "pulsatrix", plugin: "pulsatrix-dev", team: "Architects", preview: true }, member);
      await route(context);
      expect(imports.calls.length).toBe(before);
      expect(sent[0]).toMatchObject({ status: 200, body: { team: "Architects", bots: [{ name: "px-architect", modelAsked: "claude-fable-5-1", model: "claude-fable-5-1", tools: ["Read", "Grep"], toolsEnforced: false }] } });
      expect(JSON.stringify(sent[0]!.body)).not.toContain("claude/");
    });

    it("#2669: frontmatter tools become the bot's tool selection on Pi", async () => {
      const pi = { instanceId: "pi", driverKind: "piAgent", snapshot: { status: "ready", installed: true, auth: { status: "authenticated" } }, models: { default: "m", options: [{ id: "m" }] } } as never;
      const route = createTeamExportImportRoutes(deps({
        readPlugin: async () => ({ plan: { agents: [{ file: "px-architect.md", text: AGENT.replace("model: claude-fable-5-1\n", "") }], skipped: [] }, manifest: {} }),
        engines: async () => ({ instances: [pi] }),
        defaultSelection: async () => ({ instanceId: "pi", model: "m" }),
        packageImportDeps: () => ({ __capture: true }) as never,
      }));
      const { context } = ctx("/api/teams/import-plugin", "POST", { marketplace: "pulsatrix", plugin: "pulsatrix-dev", team: "Ops" }, member);
      await route(context);
      const call = imports.calls.at(-1)!;
      expect(call.document.package.team).toEqual({ name: "Ops" });
      expect(call.options.toolScopes["px-architect"].allow).toEqual(expect.arrayContaining(["native:read", "native:grep", "mcp:agents:*"]));
    });

    it("#2669: a member imports on behalf of the Primary Bot without the bot-creation gate", async () => {
      const route = createPluginTeamImporter(deps({
        readPlugin: async () => ({ plan: { agents: [{ file: "px-architect.md", text: AGENT }], skipped: [] }, manifest: {} }),
        engines: async () => ({ instances: [claude] }),
        botCreationAllowed: () => false,
        packageImportDeps: () => ({ __capture: true }) as never,
      }));
      const refused = await route(member, { marketplace: "pulsatrix", plugin: "pulsatrix-dev" });
      expect(refused.status).toBe(403);
      const done = await route(member, { marketplace: "pulsatrix", plugin: "pulsatrix-dev" }, { ownerPrincipalId: "p1" });
      expect(done.status).toBe(201);
    });
  });
});

describe("a backup restore past the bot limit", () => {
  it("answers 409 with the limit's sentence", async () => {
    const route = createTeamExportImportRoutes(deps({
      importBackup: () => { throw Object.assign(new Error("this workspace is limited to 100 bots"), { status: 409 }); },
    }));
    const call = ctx("/api/teams/import", "POST", { format: "openmaus.backup" });
    await route(call.context);
    expect(call.sent[0]).toMatchObject({ status: 409, body: { error: "this workspace is limited to 100 bots" } });
  });
});
