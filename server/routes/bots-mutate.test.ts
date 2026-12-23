import { clearEngineRefusal, noteEngineRefusal } from "../engines/engine-refusals.ts";
import { holdForModel } from "../../shared/account-hold.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { describe, expect, it, vi } from "vitest";
import { createBotsMutateRoutes, type BotsMutateRouteDeps } from "./bots-mutate.ts";
import { PASS, dispatchRoutes, type RouteContext } from "./table.ts";
import { buildBotPatchProfile } from "./bots-mutate-patch-build-profile.ts";
import { buildBotPatchAccess } from "./bots-mutate-patch-build-access.ts";
import { commitBotPatch } from "./bots-mutate-patch-commit.ts";
import { createBotPatchState, type BotPatchState, type BotsMutateEnv } from "./bots-mutate-helpers.ts";
import type { EngineCredentialInput } from "../engines/engine-credentials.ts";
import { forgetToolKeepInMemory, readToolKeep, setToolAlwaysListed, toolKeepTurn } from "../tools/tool-keep.ts";
import { OUTBOUND_DEFAULT_CAP, normalizeOutboundPolicy } from "../../shared/outbound.ts";

function context(path: string, method = "GET", body: unknown = {}, headers: Record<string, string> = {}) {
  const json = vi.fn();
  const url = new URL(`http://fixture${path}`);
  const ctx = {
    req: { headers }, res: { setHeader: vi.fn() }, url, path: url.pathname, method,
    auth: { kind: "loopback", scopes: ["client", "admin"], trust: "owner" },
    json, readBody: vi.fn(async () => body),
  } as unknown as RouteContext;
  return { ctx, json };
}

const bot = {
  id: "osprey", name: "Osprey", threadId: "thread-1", busy: false,
  modelSelection: { instanceId: "xai", model: "grok", auto: false },
  alwaysAllow: [],
};

function baseDeps(overrides: Partial<BotsMutateRouteDeps> = {}): BotsMutateRouteDeps {
  return {
    ADMIN_APPROVAL_REQUIRED: { error: "admin" },
    BOTS_READ_ONLY: { error: "org_bots_read_only", message: "read only" },
    COMMAND_ALLOWLIST_ADD_REFUSAL: "add refused",
    COMMAND_ALLOWLIST_DRIVERS: new Set(["xai"]),
    DESKTOP_MANAGED: false,
    IDENTITY: { kind: "personal" },
    MAX_MCP_SERVERS: 20,
    MAX_WORKSPACE_BOTS: 100,
    MEMBER_AUTO_NOT_ALLOWED: { error: "auto refused" },
    MEMBER_BOT_FULL_ACCESS: { error: "full refused", code: "member_bot_full_access" },
    MY_CHROME_PROFILE: "my-chrome",
    store: {
      bot: vi.fn((id: string) => id === "osprey" ? bot : null),
      bots: [bot],
      tasks: vi.fn(() => [{ threadId: "thread-1" }]),
      patchBot: vi.fn((_id: string, patch: Record<string, unknown>) => ({ ...bot, ...patch })),
      patchTask: vi.fn(),
      messagesFor: vi.fn(() => []),
      projectBotForTask: vi.fn(() => bot),
      taskByThread: vi.fn(() => ({ threadId: "thread-1", unread: true })),
      groups: [],
      sections: [],
      setPrimaryBot: vi.fn(() => []),
      clearAutoSurfacePins: vi.fn(),
      isConfidentialThread: vi.fn(() => false),
    },
    wireBot: vi.fn((b: typeof bot) => b),
    broadcast: vi.fn(),
    requestedTaskBot: vi.fn(() => bot),
    ownerSettingsForbidden: vi.fn(() => null),
    checkedModelSelection: vi.fn((raw: unknown) => ({ ok: true, selection: raw ?? bot.modelSelection })),
    selectionOnMachine: vi.fn(() => null),
    sessionPrincipal: vi.fn(() => "pr_osprey"),
    activeGroupTurnForBot: vi.fn(() => null),
    threadBusy: vi.fn(() => false),
    hostedModels: null,
    speakerFor: vi.fn(() => ({})),
    autoEnginesFor: vi.fn(() => []),
    autoPayerKey: vi.fn(() => "payer"),
    autoRefusalsFor: vi.fn(() => []),
    limitFailover: { autoExcluded: vi.fn(() => new Set()) },
    autoPickForTurn: vi.fn(() => null),
    autoModelRecord: vi.fn(),
    explainPick: vi.fn(() => ""),
    botRecoveryBackups: vi.fn(() => []),
    personalProviderInstances: { visible: vi.fn(() => true) },
    engineDisplayName: vi.fn(() => "xAI"),
    registry: { get: vi.fn(() => ({ driverKind: "xai", models: { options: [] }, displayName: "xAI" })) },
    canManageCommandAllowlist: vi.fn(() => true),
    computerOwner: vi.fn(() => true),
    ownerOrAdminOf: vi.fn(() => true),
    commandAllowlistResponse: vi.fn(() => ({ rules: [] })),
    commandAllowlistCandidate: vi.fn(() => null),
    commandAllowlist: { add: vi.fn(), remove: vi.fn() },
    settingsStepUpGate: vi.fn(() => null),
    ruleManager: vi.fn(() => "pr_osprey"),
    approvalOwnerId: vi.fn(() => "pr_osprey"),
    memberOwnsBot: vi.fn(() => true),
    deleteBotWithLifecycle: vi.fn(async () => ({ status: 200, body: { ok: true } })),
    pushHub: { noteRead: vi.fn() },
    actorPrincipalId: vi.fn(() => "pr_osprey"),
    readCursor: vi.fn(() => ({})),
    threadsShownTo: vi.fn((_bot: unknown, tasks: unknown[]) => tasks),
    scopedThreadViewer: vi.fn(() => null),
    isAgentConversation: vi.fn(() => false),
    z: { string: () => ({ regex: () => ({}) }), object: () => ({ strict: () => ({ safeParse: () => ({ success: false }) }) }), array: () => ({ max: () => ({ safeParse: () => ({ success: false }) }) }) },
    ...overrides,
  };
}

describe("bots-mutate routes", () => {
  it("bounds a bot's chosen MCP list at 20 names, shared or own, as main did (server/mcp/mcp-server-cap.ts)", async () => {
    // As the previous wiring left it (owners of bot-carrying servers only, no stored map): main's bound needs neither.
    const run = async (mcpServers: string[]) => {
      const json = vi.fn();
      const env = new Proxy({ json, res: {}, auth: { kind: "loopback" }, MAX_MCP_SERVERS: 100, mcpServerNameError: () => null, mcpServerOwners: () => new Map() } as Record<string, unknown>,
        { get: (target, key: string) => key in target ? target[key] : vi.fn(() => undefined) });
      const state = { ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray), body: { mcpServers }, existingBot: bot } as unknown as BotPatchState;
      const stopped = await buildBotPatchAccess(env as unknown as BotsMutateEnv, state);
      return { stopped, json };
    };
    const names = (count: number) => [...Array(count)].map((_, i) => `shared${i}`);
    const refused = await run(names(21));
    expect(refused.stopped).toBe(true);
    expect(refused.json).toHaveBeenCalledWith({}, 400, { error: "Select at most 20 MCP servers." });
    expect((await run([...names(20), "shared0"])).stopped, "a name sent twice counts once").toBe(false);
  });

  it("keeps every peer of the bots already there when the bot limit is lower (SAGAX_MAX_BOTS)", async () => {
    const run = async (existing: number, sent: number) => {
      const env = new Proxy({ json: vi.fn(), res: {}, auth: { kind: "loopback" }, MAX_WORKSPACE_BOTS: 10, store: { bots: Array(existing).fill(bot), sections: [] } } as Record<string, unknown>,
        { get: (target, key: string) => key in target ? target[key] : vi.fn(() => undefined) });
      const state = { ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray), body: { peers: Array.from({ length: sent }, (_, i) => `b${i}`) }, existingBot: bot } as unknown as BotPatchState;
      await buildBotPatchAccess(env as unknown as BotsMutateEnv, state);
      return (state.patch as { peers?: string[] }).peers?.length;
    };
    expect(await run(101, 15)).toBe(15);
    expect(await run(150, 149)).toBe(149);
  });

  it("#4359: a products patch merges this bot's switches and refuses anything but product ids with booleans", async () => {
    const run = async (body: Record<string, unknown>, existing: Record<string, unknown> = { products: { psa: false } }) => {
      const json = vi.fn();
      const env = new Proxy({ json, res: {}, auth: { kind: "loopback" } } as Record<string, unknown>, { get: (target, key: string) => key in target ? target[key] : vi.fn(() => undefined) });
      const state = { ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray), body, existingBot: { ...bot, ...existing } } as unknown as BotPatchState;
      const stopped = await buildBotPatchAccess(env as unknown as BotsMutateEnv, state);
      return { stopped, patch: state.patch as Record<string, unknown>, json };
    };
    const merged = await run({ products: { EDR: false } });
    expect(merged.stopped).toBe(false);
    expect(merged.patch.products).toEqual({ psa: false, edr: false });
    expect((await run({ products: { psa: true } })).patch.products).toEqual({ psa: true });
    const refused = await run({ products: { psa: "off" } });
    expect(refused.stopped).toBe(true);
    expect(refused.json).toHaveBeenCalledWith({}, 400, expect.objectContaining({ error: expect.stringContaining("true or false") }));
    expect((await run({})).patch.products).toBeUndefined();
  });

  it("Always allow from a linked root card saves only its exact source bot's grant", async () => {
    const worker = { ...bot, id: "worker", threadId: "work" };
    const original = { card: { requestId: "provider-request", allowKey: "mcp:read" } };
    const mirror = { card: { requestId: "origin:card", allowKey: "origin:card" } };
    const deps = baseDeps({
      originApprovals: { sourceFor: () => ({ threadId: "work", requestId: "provider-request" }) },
      requestedTaskBot: vi.fn((_id: string, threadId: string) => threadId === "work" ? worker : bot),
      requirePinnedClientThread: vi.fn(), memberOwnedInOrg: () => false,
      approvalAnswerRefusal: vi.fn(() => null), cardAnswerRefusal: vi.fn(() => null),
      alwaysAllowStepUpGate: vi.fn(() => null), directTurnBots: new Map(),
    });
    deps.store.messagesFor = (threadId: string) => [threadId === "work" ? original : mirror];
    deps.store.botByThread = () => worker;
    deps.store.bot = () => worker;
    deps.store.taskByThread = () => ({ threadId: "work", alwaysAllow: ["library:read", "library:search"] });
    const { ctx, json } = context("/api/bots/osprey/always-allow", "POST", { threadId: "thread-1", allowKey: "origin:card" });
    await createBotsMutateRoutes(deps)(ctx);
    expect(json).toHaveBeenCalledWith(ctx.res, 200, expect.anything());
    expect(deps.approvalAnswerRefusal).toHaveBeenCalledWith(ctx.auth, "work", "provider-request");
    expect(deps.alwaysAllowStepUpGate).toHaveBeenCalledWith("pr_osprey", "worker", "work", "provider-request", "mcp:read", undefined);
    expect(deps.store.patchTask).toHaveBeenCalledOnce();
    expect(deps.store.patchTask).toHaveBeenCalledWith("worker", "work", { alwaysAllow: ["library:read", "library:search", "mcp:read"] });
  });

  it("appends the room approval to the latest bot grants", async () => {
    const key = "library:export";
    const before = { ...bot, alwaysAllow: ["library:read"] };
    const fresh = { ...bot, alwaysAllow: ["library:read", "library:search"] };
    const pending = { bot, threadId: "room-thread", card: { requestId: "demo-request", allowKey: key } };
    const patchBot = vi.fn((_id: string, patch: object) => ({ ...fresh, ...patch }));
    const deps = baseDeps({ alwaysAllowStepUpGate: vi.fn(() => null), pendingApprovalCards: () => [pending] });
    const { ctx, json } = context("/api/bots/osprey", "PATCH", { alwaysAllow: { add: key } }, { origin: "http://fixture" });
    const known: Record<string, unknown> = { ...deps, ...ctx, store: { ...deps.store, bot: () => fresh, patchBot } };
    const env = new Proxy(known, { get: (target, name: string) => name in target ? target[name] : vi.fn(() => undefined) }) as BotsMutateEnv;
    const state = {
      ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray),
      body: { alwaysAllow: { add: key } }, existingBot: before, profile: { patch: {} },
    };
    expect(await buildBotPatchAccess(env, state)).toBe(false);
    await commitBotPatch(env, state);
    expect(deps.alwaysAllowStepUpGate).toHaveBeenCalledWith("pr_osprey", bot.id, pending.threadId, pending.card.requestId, key, undefined);
    expect(patchBot).toHaveBeenCalledWith(bot.id, { alwaysAllow: ["library:read", "library:search", key] }, expect.anything());
    expect(json).toHaveBeenCalledWith(ctx.res, 200, expect.anything());
  });

  // M-20261129-059 (2026-11-29): a bot moved from This computer to Auto
  // while its turn waited on the server environment; every turn of the bot was
  // stopped and ended with no words. Auto keeps this computer: nothing stops.
  it("leaving This computer for Auto stops no turn; Off or another fixed place stops them with the reason", async () => {
    const run = async (computer: string | null) => {
      const interruptAllDirectThreads = vi.fn(async () => undefined);
      const existing = { ...bot, computer: "local" };
      const known: Record<string, unknown> = {
        json: vi.fn(), res: {}, req: { headers: {} }, auth: { kind: "session", scopes: ["client"], session: { id: "s1" } },
        interruptAllDirectThreads,
        routines: { activeBotRunForBot: () => null },
        store: { bot: () => existing, bots: [existing], patchBot: (_id: string, patch: Record<string, unknown>) => ({ ...existing, ...patch }),
          groups: [], setPrimaryBot: () => [], clearAutoSurfacePins: vi.fn() },
      };
      const env = new Proxy(known, { get: (target, key: string) => key in target ? target[key] : vi.fn(() => undefined) });
      const requested = computer === null ? undefined : computer;
      const state = {
        ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray),
        body: { computer }, patch: { computer: requested }, existingBot: existing, profile: { patch: {} },
        computerSpecified: true, requestedComputer: requested,
      } as unknown as BotPatchState;
      await commitBotPatch(env as unknown as BotsMutateEnv, state);
      return interruptAllDirectThreads;
    };
    expect(await run(null)).not.toHaveBeenCalled();
    expect(await run("local")).not.toHaveBeenCalled();
    expect(await run("off")).toHaveBeenCalledWith("osprey", "This turn stopped: the bot's Works on changed from This computer to Off while it ran. Send your message again.");
    expect(await run("cloud")).toHaveBeenCalledWith("osprey", expect.stringContaining("to the cloud computer"));
  });

  it("passes unrelated requests to the next route", async () => {
    expect(await createBotsMutateRoutes(baseDeps())(context("/api/unrelated").ctx)).toBe(PASS);
  });

  it("refuses a model change when owner settings forbid it", async () => {
    const deps = baseDeps({ ownerSettingsForbidden: vi.fn(() => ({ error: "forbidden", code: "bot_model_owner_only" })) });
    const { ctx, json } = context("/api/bots/osprey/model", "PATCH", { instanceId: "xai", model: "grok" });
    await createBotsMutateRoutes(deps)(ctx);
    expect(json).toHaveBeenCalledWith(ctx.res, 403, expect.objectContaining({ code: "bot_model_owner_only" }));
    expect(deps.store.patchBot).not.toHaveBeenCalled();
  });

  it("#3033: a bot-wide model change from the agent API needs no conversation; the app still names one", async () => {
    const run = async (body: Record<string, unknown>) => {
      const known: Record<string, unknown> = {
        store: { bot: () => bot, tasks: () => [{ threadId: "thread-1" }, { threadId: "thread-2" }] },
        auth: { kind: "session", scopes: ["client"] }, req: { headers: {} },
        threadsShownTo: (_bot: unknown, tasks: unknown[]) => tasks, scopedThreadViewer: () => null,
        isAgentConversation: () => false, json: vi.fn(),
      };
      const env = new Proxy(known, { get: (target, key: string) => key in target ? target[key] : vi.fn(() => undefined) });
      const state = { ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray), body } as unknown as BotPatchState;
      try { await buildBotPatchProfile(env as unknown as BotsMutateEnv, state); return null; } catch (error) { return error as { code?: string; status?: number }; }
    };
    const selection = { instanceId: "xai", model: "grok-2" };
    expect(await run({ modelSelection: selection })).toMatchObject({ code: "thread_required", status: 409 });
    expect((await run({ modelSelection: selection, botWide: true }))?.code).not.toBe("thread_required");
  });

  it("#3423: a change of the proactive switch records who set it", async () => {
    const known: Record<string, unknown> = {
      store: { bot: () => bot, tasks: () => [{ threadId: "thread-1" }] },
      auth: { kind: "session", scopes: ["client"] }, req: { headers: {} },
      parseBotProfilePatch: () => ({ ok: true, patch: {} }), lockedLookRefusal: () => null,
      isProactiveMode: (value: unknown) => value === "off" || value === "proactive",
      normalizeProactiveMode: (value: unknown) => value === "off" ? "off" : "proactive",
      sessionPrincipal: () => "pr_osprey", json: vi.fn(),
    };
    const env = new Proxy(known, { get: (target, key: string) => key in target ? target[key] : vi.fn(() => undefined) });
    const state = { ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray), body: { proactiveMode: "off" } } as unknown as BotPatchState;
    const before = Date.now();
    expect(await buildBotPatchProfile(env as unknown as BotsMutateEnv, state)).toBe(false);
    expect(state.patch).toMatchObject({ proactiveMode: "off", proactiveModeSet: { principalId: "pr_osprey" } });
    expect((state.patch as { proactiveModeSet: { at: number } }).proactiveModeSet.at).toBeGreaterThanOrEqual(before);
  });

  // #4417: the bot's context size, kept like its model; null goes back to the default
  it("saves the bot's context size, clears it with null and refuses a non-size", async () => {
    const run = async (contextWindow: unknown) => {
      const json = vi.fn();
      const known: Record<string, unknown> = {
        store: { bot: () => bot, tasks: () => [{ threadId: "thread-1" }] },
        auth: { kind: "session", scopes: ["client"] }, req: { headers: {} },
        parseBotProfilePatch: () => ({ ok: true, patch: {} }), lockedLookRefusal: () => null, json,
      };
      const env = new Proxy(known, { get: (target, key: string) => key in target ? target[key] : vi.fn(() => undefined) });
      const state = { ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray), body: { contextWindow } } as unknown as BotPatchState;
      const stopped = await buildBotPatchProfile(env as unknown as BotsMutateEnv, state);
      return { stopped, patch: state.patch as Record<string, unknown>, json };
    };
    const set = await run(200_000);
    expect(set.stopped).toBe(false);
    expect(set.patch.contextWindow).toBe(200_000);
    const cleared = await run(null);
    expect("contextWindow" in cleared.patch && cleared.patch.contextWindow === undefined).toBe(true);
    const refused = await run("1M");
    expect(refused.stopped).toBe(true);
    expect(refused.json).toHaveBeenCalledWith(expect.anything(), 400, expect.objectContaining({ error: expect.stringContaining("contextWindow") }));
  });

  // upstream #4676: the daily cap limited nothing (the server never enforced
  // it, the count only counts), so a save asks for a policy alone and never
  // refuses over the number an older client still sends.
  it("saves the sending policy alone and never refuses over a cap number", async () => {
    const run = async (outbound: unknown) => {
      const json = vi.fn();
      const known: Record<string, unknown> = {
        store: { bot: () => bot, tasks: () => [{ threadId: "thread-1" }] },
        auth: { kind: "session", scopes: ["client"] }, req: { headers: {} },
        normalizeOutboundPolicy, parseBotProfilePatch: () => ({ ok: true, patch: {} }), lockedLookRefusal: () => null, json,
      };
      const env = new Proxy(known, { get: (target, key: string) => key in target ? target[key] : vi.fn(() => undefined) });
      const state = { ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray), body: { outbound }, existingBot: bot } as unknown as BotPatchState;
      const stopped = await buildBotPatchProfile(env as unknown as BotsMutateEnv, state);
      return { stopped, patch: state.patch as Record<string, unknown>, json };
    };
    const allowed = await run({ policy: "allow" });
    expect(allowed.stopped).toBe(false);
    expect(allowed.patch.outbound).toEqual({ policy: "allow", dailyCap: OUTBOUND_DEFAULT_CAP });
    for (const dailyCap of [0, 2.5, 5000]) {
      const older = await run({ policy: "allow", dailyCap });
      expect(older.stopped).toBe(false);
      expect(older.patch.outbound).toEqual({ policy: "allow", dailyCap: OUTBOUND_DEFAULT_CAP });
    }
    const refused = await run({ policy: "sometimes" });
    expect(refused.stopped).toBe(true);
    expect(refused.json).toHaveBeenCalledWith(expect.anything(), 400, { error: "outbound must be { policy: ask | allow }" });
  });

  // upstream #4676: with the cap gone, keeping "allow" is no loosening, even
  // when the bot still stores a smaller number from before.
  it("keeping a bot on allow is no loosening, whatever number it stored before", async () => {
    const run = async (before: { policy: "ask" | "allow"; dailyCap: number }) => {
      const json = vi.fn();
      const existing = { ...bot, outbound: before };
      const known: Record<string, unknown> = {
        json, res: {}, req: { headers: {} }, auth: { kind: "loopback", scopes: ["client"] }, DESKTOP_MANAGED: false,
        store: { bot: () => existing, bots: [existing, { ...bot, id: "busy", busy: true }],
          patchBot: (_id: string, patch: Record<string, unknown>) => ({ ...existing, ...patch }), groups: [], setPrimaryBot: () => [], clearAutoSurfacePins: vi.fn() },
      };
      const env = new Proxy(known, { get: (target, key: string) => key in target ? target[key] : vi.fn(() => undefined) });
      const outbound = { policy: "allow", dailyCap: OUTBOUND_DEFAULT_CAP };
      const state = {
        ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray),
        body: { outbound }, patch: { outbound }, existingBot: existing, profile: { patch: {} },
      } as unknown as BotPatchState;
      await commitBotPatch(env as unknown as BotsMutateEnv, state);
      return json;
    };
    expect(await run({ policy: "allow", dailyCap: 7 })).not.toHaveBeenCalledWith(expect.anything(), 409, expect.anything());
    // turning sending on is still a loosening, refused through the bare local API while a bot works
    expect(await run({ policy: "ask", dailyCap: OUTBOUND_DEFAULT_CAP })).toHaveBeenCalledWith(expect.anything(), 409, expect.anything());
  });

  it("marks the open conversation read", async () => {
    const deps = baseDeps();
    const { ctx, json } = context("/api/bots/osprey/read", "POST", { threadId: "thread-1" });
    await createBotsMutateRoutes(deps)(ctx);
    // #4187: the flip from unread to read is announced (one bot frame)
    expect(deps.store.patchTask).toHaveBeenCalledWith("osprey", "thread-1", expect.objectContaining({ unread: false }), { announce: true });
    expect(deps.pushHub.noteRead).toHaveBeenCalledWith("pr_osprey", "thread-1");
    expect(json).toHaveBeenCalledWith(ctx.res, 200, expect.objectContaining({ bot: expect.anything() }));
  });

  it("refuses delete for a bot another person owns", async () => {
    const deps = baseDeps({
      memberOwnsBot: vi.fn(() => false),
    });
    const { ctx, json } = context("/api/bots/osprey", "DELETE");
    ctx.auth = { kind: "session", scopes: ["client"], session: { principalId: "pr_wren" } } as never;
    await createBotsMutateRoutes(deps)(ctx);
    expect(json).toHaveBeenCalledWith(ctx.res, 403, expect.objectContaining({ code: "bot_delete_owner_only" }));
    expect(deps.deleteBotWithLifecycle).not.toHaveBeenCalled();
  });

  it("deletes when the owner asks", async () => {
    const deps = baseDeps();
    const { ctx, json } = context("/api/bots/osprey", "DELETE");
    await createBotsMutateRoutes(deps)(ctx);
    expect(deps.deleteBotWithLifecycle).toHaveBeenCalledWith("osprey");
    expect(json).toHaveBeenCalledWith(ctx.res, 200, { ok: true });
  });

  it("preserves each request's scope across asynchronous route dispatch", async () => {
    const scope = new AsyncLocalStorage<string>();
    const seen: string[] = [];
    const deps = baseDeps({
      deleteBotWithLifecycle: vi.fn(async () => {
        await Promise.resolve();
        seen.push(scope.getStore()!);
        return { status: 200, body: { ok: true } };
      }),
    });
    const route = createBotsMutateRoutes(deps);
    await Promise.all(["pr_osprey", "pr_wren"].map((person) =>
      scope.run(person, () => dispatchRoutes([route], context("/api/bots/osprey", "DELETE").ctx))));
    expect(seen.sort()).toEqual(["pr_osprey", "pr_wren"]);
  });
});

// M-20261126-101: the menu's preview reads the limits as the turn's pick does
describe("GET /api/bots/:id/auto-model", () => {
  it.each([
    { name: "the same subscription", refusedVia: "subscription", refusedPayer: "pr_owner", refusedSlot: "primary", access: "subscription", held: true },
    { name: "another person's subscription", refusedVia: "subscription", refusedPayer: "pr_colleague", refusedSlot: "primary", access: "subscription", held: false },
    { name: "another sign-in slot", refusedVia: "subscription", refusedPayer: "pr_owner", refusedSlot: "second", access: "subscription", held: false },
    { name: "a subscription replaced by a personal key", refusedVia: "subscription", refusedPayer: "pr_owner", refusedSlot: "primary", access: "key", held: false },
    { name: "the same subscription out of credit", refusedVia: "subscription", refusedPayer: "pr_owner", refusedSlot: "primary", access: "subscription", held: true, outOfCredits: true },
    { name: "the same personal key", refusedVia: "key", refusedPayer: "pr_owner", refusedSlot: "primary", access: "key", held: true },
    { name: "the same organization subscription", refusedVia: "org-account", refusedPayer: "organization", refusedSlot: "primary", access: "org-account", held: true },
    { name: "an organization subscription replaced by its key", refusedVia: "org-account", refusedPayer: "organization", refusedSlot: "primary", access: "org-key", held: false },
    { name: "the same organization key", refusedVia: "org-key", refusedPayer: "organization", refusedSlot: "primary", access: "org-key", held: true },
  ])("scopes the menu's refusal for $name", async ({ refusedVia, refusedPayer, refusedSlot, access, held, outOfCredits }) => {
    const instanceId = "demo-shared";
    const driverKind = "grokAgent";
    const engine = { instanceId, driverKind, displayName: "Demo provider", models: { options: [
      { id: "demo-small", label: "Demo Small" },
      { id: "demo-medium", label: "Demo Medium" },
      { id: "demo-large", label: "Demo Large" },
    ] } };
    const pick = { instanceId, model: "demo-small" };
    const modes = {
      auto: { pick }, fast: { pick }, expert: { pick }, heavy: { pick, team: [pick] },
    };
    const route = createBotsMutateRoutes(baseDeps({
      IDENTITY: { kind: "perspicax" },
      requestedTaskBot: (id: string) => ({ ...bot, id, modelSelection: { ...pick, auto: false } }),
      registry: { get: () => engine },
      autoEnginesFor: () => [engine],
      autoPayerKey: () => "pr_owner",
      personPaysEngine: () => access === "subscription" || access === "key",
      autoPickForTurn: () => ({ pick: { chain: [] }, modes }),
      refusalAccount: (via: string, payer = "organization", slot = "primary") =>
        JSON.stringify([via === "owner-key" || via === "speaker-key" ? "key" : via, payer, slot]),
      turnSlotFor: () => "primary",
      orgEngineInput: (): EngineCredentialInput => ({
        identity: "perspicax",
        owner: { principalId: "pr_owner", sub: "demo-owner" },
        speaker: { origin: "person", principalId: "pr_colleague" },
        payerMode: "owner",
        instance: { instanceId, driver: driverKind, installed: true },
        subscriptionSignedIn: () => access === "subscription",
        hasKey: () => access === "key",
        keyBacked: access === "org-key",
        ...(access === "org-account" ? { orgAccountAvailable: true, orgAccountPrincipalId: "pr_holder" } : {}),
      }),
    }));
    const account = JSON.stringify([refusedVia, refusedPayer, refusedSlot]);
    const cause = outOfCredits ? "credits" : "signed_out";
    noteEngineRefusal({ engine: instanceId, account, cause, at: Date.now() });
    const kind = cause === "signed_out" ? "subscription" : cause;
    try {
      for (const botId of ["osprey", "wren"]) {
        const { ctx, json } = context(`/api/bots/${botId}/auto-model`);
        await dispatchRoutes([route], ctx);
        const response = json.mock.calls[0]?.[2];
        if (held) {
          expect(response.holds).toEqual([{ instanceId, kind }]);
          for (const mode of Object.values(response.modes)) expect(mode).toHaveProperty("held", { kind });
        } else {
          expect(response).not.toHaveProperty("holds");
          for (const mode of Object.values(response.modes)) expect(mode).not.toHaveProperty("held");
        }
      }
    } finally {
      clearEngineRefusal(instanceId, account);
    }
  });

  const resolverPreview = (access: "subscription" | "none") => {
    const instanceId = "demo-resolver";
    const driverKind = "grokAgent";
    const engine = { instanceId, driverKind, displayName: "Demo provider", models: { options: [
      { id: "demo-small", label: "Demo Small" },
    ] } };
    const pick = { instanceId, model: "demo-small" };
    const modes = { auto: { pick }, fast: { pick }, expert: { pick }, heavy: { pick, team: [pick] } };
    const route = createBotsMutateRoutes(baseDeps({
      IDENTITY: { kind: "perspicax" },
      requestedTaskBot: (id: string) => ({ ...bot, id, modelSelection: { ...pick, auto: false } }),
      registry: { get: () => engine },
      autoEnginesFor: () => [engine],
      autoPayerKey: () => "pr_owner",
      autoPickForTurn: () => ({ pick: { chain: [] }, modes }),
      refusalAccount: (via: string, payer = "organization", slot = "primary") =>
        JSON.stringify([via === "owner-key" || via === "speaker-key" ? "key" : via, payer, slot]),
      turnSlotFor: () => "primary",
      orgEngineInput: (): EngineCredentialInput => ({
        identity: "perspicax",
        owner: { principalId: "pr_owner", sub: "demo-owner" },
        speaker: { origin: "person", principalId: "pr_colleague" },
        payerMode: "owner",
        instance: { instanceId, driver: driverKind, installed: true },
        subscriptionSignedIn: () => access === "subscription",
        hasKey: () => false,
        keyBacked: false,
      }),
    }));
    return { instanceId, route };
  };

  it("drops an account refusal when the resolver has no credential for the next turn", async () => {
    const { instanceId, route } = resolverPreview("none");
    const account = JSON.stringify(["subscription", "pr_owner", "primary"]);
    noteEngineRefusal({ engine: instanceId, account, cause: "signed_out", at: Date.now() });
    try {
      const { ctx, json } = context("/api/bots/osprey/auto-model");
      await dispatchRoutes([route], ctx);
      const response = json.mock.calls[0]?.[2];
      expect(response).not.toHaveProperty("holds");
      for (const mode of Object.values(response.modes)) expect(mode).not.toHaveProperty("held");
    } finally {
      clearEngineRefusal(instanceId, account);
    }
  });

  it("keeps a refusal that names no account when the next turn has a credential, and when the resolver has none", async () => {
    for (const access of ["subscription", "none"] as const) {
      const { instanceId, route } = resolverPreview(access);
      noteEngineRefusal({ engine: instanceId, cause: "signed_out", at: Date.now() });
      try {
        const { ctx, json } = context("/api/bots/osprey/auto-model");
        await dispatchRoutes([route], ctx);
        const response = json.mock.calls[0]?.[2];
        expect(response.holds).toEqual([{ instanceId, kind: "subscription" }]);
        for (const mode of Object.values(response.modes)) expect(mode).toHaveProperty("held", { kind: "subscription" });
      } finally {
        clearEngineRefusal(instanceId);
      }
    }
  });

  // [M-20261210-005] a model of a computer listed under an engine runs on no account of that engine: the
  // engine's sign-in or credit hold never covers it, in the modes or for any reader of `holds`
  it.each(["signed_out", "credits"] as const)("holds no model of a computer for its engine's %s refusal, and holds the cloud row", async (cause) => {
    const instanceId = "demo-engine";
    const local = "deskab12cd::demo-local-7b";
    const cloud = { instanceId, model: "demo-cloud" };
    const onComputer = { instanceId, model: local };
    const engine = { instanceId, driverKind: "claudeAgent", displayName: "Demo engine", models: { options: [
      { id: "demo-cloud", label: "Demo Cloud" },
      { id: local, label: "Demo Local", custom: true, local: true },
    ] } };
    const route = createBotsMutateRoutes(baseDeps({
      requestedTaskBot: (id: string) => ({ ...bot, id, modelSelection: { ...onComputer, auto: false } }),
      registry: { get: () => engine },
      autoEnginesFor: () => [engine],
      autoPickForTurn: () => ({ pick: { chain: [] }, modes: { auto: { pick: cloud }, fast: { pick: onComputer }, expert: { pick: cloud }, heavy: { pick: onComputer, team: [onComputer] } } }),
      refusalAccount: () => undefined,
      turnSlotFor: () => "primary",
    } as unknown as Partial<BotsMutateRouteDeps>));
    noteEngineRefusal({ engine: instanceId, cause, at: Date.now() });
    try {
      const { ctx, json } = context("/api/bots/osprey/auto-model");
      await dispatchRoutes([route], ctx);
      const response = json.mock.calls[0]?.[2];
      const kind = cause === "credits" ? "credits" : "subscription";
      expect(response.holds).toEqual([{ instanceId, kind }]);
      expect(response.modes.fast).not.toHaveProperty("held");
      expect(response.modes.heavy).not.toHaveProperty("held");
      expect(response.modes.expert).toHaveProperty("held", { kind });
      expect(holdForModel(response.holds, instanceId, local)).toBeNull();
      expect(holdForModel(response.holds, instanceId, cloud.model)).toEqual({ instanceId, kind });
    } finally {
      clearEngineRefusal(instanceId);
    }
  });

  it("lists an account whose plan the usage report shows spent as held by its limit", async () => {
    const engines = [
      { instanceId: "claude", displayName: "Claude Code", models: { options: [] } },
      { instanceId: "grok", displayName: "Grok", models: { options: [] } },
    ];
    // no turn was refused yet: only a reading of the person's usage report knows of the limit
    const autoExcluded = vi.fn((_payer: string, _engines: unknown, pick?: string) => new Set(pick === "report" ? ["claude"] : []));
    const route = createBotsMutateRoutes(baseDeps({ autoEnginesFor: vi.fn(() => engines), limitFailover: { autoExcluded } } as unknown as Partial<BotsMutateRouteDeps>));
    const { ctx, json } = context("/api/bots/osprey/auto-model");
    expect(await dispatchRoutes([route], ctx)).not.toBe(PASS);
    expect(json.mock.calls[0]?.[2]).toMatchObject({ excluded: [{ instanceId: "claude", engineLabel: "Claude Code", reason: "limit" }] });
  });

  // review M1: with every account at its limit the turn would still try its
  // list, and the preview names none of it: no pick, no sentence about one
  it("names no model as Auto's next one while every account is at its limit", async () => {
    const engines = [
      { instanceId: "claude", displayName: "Claude Code", models: { options: [{ id: "opus", label: "Claude Opus" }] } },
      { instanceId: "grok", displayName: "Grok", models: { options: [{ id: "grok-4", label: "Grok 4" }] } },
    ];
    const pick = { selection: { instanceId: "claude", model: "opus" }, chain: [{ instanceId: "claude", model: "opus" }, { instanceId: "grok", model: "grok-4" }] };
    const preview = async (spent: string[]) => {
      const autoExcluded = vi.fn((_payer: string, _engines: unknown, kind?: string) => new Set(kind === "report" ? spent : []));
      // the turn's own verdict with every account at its limit (autoPickForTurn, modesAtLimit)
      const modes = spent.length === engines.length ? { modes: { auto: { mode: "auto", pick: null, limited: { until: null } } } } : {};
      const route = createBotsMutateRoutes(baseDeps({
        autoEnginesFor: vi.fn(() => engines), limitFailover: { autoExcluded },
        autoPickForTurn: vi.fn(() => ({ pick, ...modes })), autoModelRecord: vi.fn(() => ({ instanceId: "claude", model: "opus", modelLabel: "Claude Opus" })),
        explainPick: vi.fn(() => "Claude Opus is the strongest."),
      } as unknown as Partial<BotsMutateRouteDeps>));
      const { ctx, json } = context("/api/bots/osprey/auto-model");
      await dispatchRoutes([route], ctx);
      return json.mock.calls[0]?.[2] as { pick: unknown; explanation: string };
    };
    expect(await preview(["claude"])).toMatchObject({ pick: { modelLabel: "Claude Opus" }, explanation: "Claude Opus is the strongest." });
    expect(await preview(["claude", "grok"])).toMatchObject({ pick: null, explanation: "" });
  });

  // review M1b, N1: Settings > Models reads the same answer; with every
  // account at its limit (the turn's verdict, `modes.auto.limited`) it names no
  // model as Auto's order and leaves each account out for its limit
  it("puts every account at its limit under left out, with no order of choice", async () => {
    const engines = [
      { instanceId: "claude", displayName: "Claude Code", models: { options: [{ id: "opus", label: "Claude Opus" }] } },
      { instanceId: "grok", displayName: "Grok", models: { options: [{ id: "grok-4", label: "Grok 4" }] } },
    ];
    const preview = async (spent: string[], turn: unknown) => {
      const autoExcluded = vi.fn((_payer: string, _engines: unknown, kind?: string) => new Set(kind === "report" ? spent : []));
      const route = createBotsMutateRoutes(baseDeps({
        autoEnginesFor: vi.fn(() => engines), limitFailover: { autoExcluded },
        autoPickForTurn: vi.fn(() => turn), autoModelRecord: vi.fn(() => ({ instanceId: "grok", model: "grok-4", modelLabel: "Grok 4" })),
        explainPick: vi.fn(() => "Grok 4 is the next one."),
      } as unknown as Partial<BotsMutateRouteDeps>));
      const { ctx, json } = context("/api/bots/osprey/auto-model");
      await dispatchRoutes([route], ctx);
      return json.mock.calls[0]?.[2] as { chain: unknown[]; excluded: unknown[]; modes?: { auto?: { limited?: unknown } } };
    };
    // every account spent: the turn keeps its whole list and says so in its modes
    const all = await preview(["claude", "grok"], {
      pick: { selection: { instanceId: "claude", model: "opus" }, chain: [{ instanceId: "claude", model: "opus" }, { instanceId: "grok", model: "grok-4" }] },
      modes: { auto: { mode: "auto", pick: null, limited: { until: 1_900_000_000_000 } } },
    });
    expect(all.chain).toEqual([]);
    expect(all.excluded).toEqual([
      { instanceId: "claude", engineLabel: "Claude Code", reason: "limit" },
      { instanceId: "grok", engineLabel: "Grok", reason: "limit" },
    ]);
    expect(all.modes?.auto?.limited).toEqual({ until: 1_900_000_000_000 });
    expect(all).not.toHaveProperty("limited");
    // one account with room: the turn's order (without the spent one) stays, the spent one is left out
    const one = await preview(["claude"], { pick: { selection: { instanceId: "grok", model: "grok-4" }, chain: [{ instanceId: "grok", model: "grok-4" }] } });
    expect(one.chain).toEqual([{ instanceId: "grok", model: "grok-4", engineLabel: "Grok", modelLabel: "Grok 4" }]);
    expect(one.excluded).toEqual([{ instanceId: "claude", engineLabel: "Claude Code", reason: "limit" }]);
  });
});

// #4527 lot E: the person's own tools left out of a bot's list
describe("PATCH /api/bots/:id toolKeep", () => {
  /** A person's state with one tool left out (the rule's verdict, set directly). */
  const leaveOut = (person: string) => {
    toolKeepTurn({ botId: "osprey", person, threadId: `t-${person}`, prompt: true });
    setToolAlwaysListed("osprey", person, "agents/list_rooms", true);
    setToolAlwaysListed("osprey", person, "agents/list_rooms", false);
    const state = readToolKeep("osprey", person);
    state.leftOut = ["agents/run_routine"];
  };
  const org = (principal: string, level: string | null = "use") => baseDeps({
    IDENTITY: { kind: "perspicax" },
    sessionPrincipal: vi.fn(() => principal),
    viewerBotLevel: vi.fn(() => level),
    effectiveBotOwner: vi.fn(() => "pr_owner"),
  });
  const member = (ctx: RouteContext, principal: string) => { ctx.auth = { kind: "session", scopes: ["client"], session: { principalId: principal } } as never; };

  it("a member brings every tool back for their own list, with no administrator, and nobody else's moves", async () => {
    forgetToolKeepInMemory();
    leaveOut("pr_alice");
    leaveOut("pr_bob");
    const { ctx, json } = context("/api/bots/osprey", "PATCH", { toolKeep: { bringAllBack: true } });
    member(ctx, "pr_alice");
    await createBotsMutateRoutes(org("pr_alice"))(ctx);
    expect(json).toHaveBeenCalledWith(ctx.res, 200, { toolKeep: { leftOut: [], alwaysListed: [] } });
    expect(readToolKeep("osprey", "pr_alice").restoredAt).toBeGreaterThan(0);
    expect(readToolKeep("osprey", "pr_bob").leftOut).toEqual(["agents/run_routine"]);
  });

  it("keeps one tool listed always, then gives it back to the rule", async () => {
    forgetToolKeepInMemory();
    leaveOut("pr_alice");
    const on = context("/api/bots/osprey", "PATCH", { toolKeep: { tool: "agents/run_routine", alwaysListed: true } });
    member(on.ctx, "pr_alice");
    await createBotsMutateRoutes(org("pr_alice"))(on.ctx);
    expect(on.json).toHaveBeenCalledWith(on.ctx.res, 200, { toolKeep: { leftOut: [], alwaysListed: ["agents/run_routine"] } });
    const off = context("/api/bots/osprey", "PATCH", { toolKeep: { tool: "agents/run_routine", alwaysListed: false } });
    member(off.ctx, "pr_alice");
    await createBotsMutateRoutes(org("pr_alice"))(off.ctx);
    expect(off.json).toHaveBeenCalledWith(off.ctx.res, 200, { toolKeep: { leftOut: [], alwaysListed: [] } });
  });

  it("answers 404 for a bot the person cannot see, and 400 for a malformed change or one with other fields", async () => {
    const hidden = context("/api/bots/osprey", "PATCH", { toolKeep: { bringAllBack: true } });
    member(hidden.ctx, "pr_eve");
    await createBotsMutateRoutes(org("pr_eve", null))(hidden.ctx);
    expect(hidden.json).toHaveBeenCalledWith(hidden.ctx.res, 404, { error: "no such bot" });
    for (const body of [{ toolKeep: { bringAllBack: "yes" } }, { toolKeep: { tool: "list_rooms", alwaysListed: true } }, { toolKeep: { bringAllBack: true }, name: "Renamed" }]) {
      const bad = context("/api/bots/osprey", "PATCH", body);
      member(bad.ctx, "pr_alice");
      await createBotsMutateRoutes(org("pr_alice"))(bad.ctx);
      expect(bad.json).toHaveBeenCalledWith(bad.ctx.res, 400, expect.objectContaining({ error: expect.stringContaining("toolKeep") }));
    }
  });

  it("on a personal server, the bot's owner's list", async () => {
    forgetToolKeepInMemory();
    leaveOut("pr_owner");
    const { ctx, json } = context("/api/bots/osprey", "PATCH", { toolKeep: { bringAllBack: true } });
    await createBotsMutateRoutes(baseDeps({ viewerBotLevel: vi.fn(() => "owner"), effectiveBotOwner: vi.fn(() => "pr_owner") }))(ctx);
    expect(json).toHaveBeenCalledWith(ctx.res, 200, { toolKeep: { leftOut: [], alwaysListed: [] } });
    expect(readToolKeep("osprey", "pr_owner").leftOut).toEqual([]);
  });
});

// #4527 review: isolation between people, and a card that says what the engine leaves out
describe("PATCH /api/bots/:id toolKeep, review", () => {
  const leaveOut = (person: string, ids: string[]) => {
    toolKeepTurn({ botId: "osprey", person, threadId: `t-${person}`, prompt: true });
    readToolKeep("osprey", person).leftOut = [...ids];
  };
  const org = (principal: string | null, driverKind = "codex") => baseDeps({
    IDENTITY: { kind: "perspicax" },
    sessionPrincipal: vi.fn(() => principal),
    viewerBotLevel: vi.fn(() => "use"),
    effectiveBotOwner: vi.fn(() => "pr_owner"),
    registry: { get: vi.fn(() => ({ driverKind, models: { options: [] }, displayName: "Engine" })) },
  });

  it("on an organization server, a caller who is no signed-in person changes nobody's list, the owner's included", async () => {
    forgetToolKeepInMemory();
    leaveOut("pr_owner", ["agents/run_routine"]);
    const { ctx, json } = context("/api/bots/osprey", "PATCH", { toolKeep: { bringAllBack: true } });
    ctx.auth = { kind: "loopback", trust: "service", scopes: ["admin"] } as never;
    await createBotsMutateRoutes(org(null))(ctx);
    expect(json).toHaveBeenCalledWith(ctx.res, 403, expect.objectContaining({ error: expect.stringContaining("toolKeep") }));
    expect(readToolKeep("osprey", "pr_owner").leftOut).toEqual(["agents/run_routine"]);
  });

  it("shows as left out only what this bot's engine leaves out up front", async () => {
    // #4527 lot D: a connector's tools too, but on Grok, whose own tool search serves them
    const both = ["agents/run_routine", "crm/old_report"];
    for (const [driverKind, shown] of [["codex", both], ["grokAgent", ["agents/run_routine"]], ["museCode", both], ["openai-compat", both], ["claudeAgent", both]] as const) {
      forgetToolKeepInMemory();
      leaveOut("pr_alice", ["agents/run_routine", "crm/old_report"]);
      const { ctx, json } = context("/api/bots/osprey", "PATCH", { toolKeep: { tool: "agents/list_bots", alwaysListed: false } });
      ctx.auth = { kind: "session", scopes: ["client"], session: { principalId: "pr_alice" } } as never;
      await createBotsMutateRoutes(org("pr_alice", driverKind))(ctx);
      expect(json).toHaveBeenCalledWith(ctx.res, 200, { toolKeep: { leftOut: shown, alwaysListed: [] } });
    }
  });
});

it("saves the person's work rules, clears the action limit and rejects invalid settings", async () => {
  const run = async (body: Record<string, unknown>) => {
    const env = new Proxy({ json: vi.fn(), res: {}, auth: { kind: "loopback" } } as Record<string, unknown>,
      { get: (target, key: string) => key in target ? target[key] : vi.fn(() => undefined) });
    const state = { ...createBotPatchState(["/api/bots/osprey", "osprey"] as unknown as RegExpMatchArray), body, existingBot: bot } as BotPatchState;
    const stopped = await buildBotPatchAccess(env as unknown as BotsMutateEnv, state);
    return { stopped, patch: state.patch };
  };
  for (const maxReplyActions of [1, 4500, null]) {
    const body = { maxReplyActions, skillEditors: "primary" };
    expect(await run(body)).toMatchObject({ stopped: false, patch: body });
  }
  for (const body of [{ maxReplyActions: 0 }, { maxReplyActions: 1.5 }, { skillEditors: "stranger" }]) {
    expect((await run(body)).stopped).toBe(true);
  }
});
