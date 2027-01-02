// Characterization: provider instance routes extracted from server/index.ts (#1388 P5).
import { describe, expect, it, vi } from "vitest";

import { instanceConfigs, type AppConfig } from "../config.ts";
import { HOSTED_PROVIDER_SETTINGS_ERROR } from "../models/hosted-models.ts";
import { permissionRefusal } from "../../shared/permissions.ts";
import { createInstancesRoutes, type InstancesRouteDeps } from "./instances.ts";
import { PASS } from "./table.ts";

function harness(overrides: Partial<InstancesRouteDeps> = {}) {
  const cfg: AppConfig = {
    instances: {
      claude: { driver: "claudeAgent", displayName: "Claude" },
      mistral: { driver: "mistral", displayName: "Mistral" },
      "claude-extra": { driver: "claudeAgent", displayName: "Work", config: { configDir: "/tmp/claude-extra" } },
    },
  };
  let busy = false;
  const changing = new Set<string>();
  const updates = new Set<string>();
  const instancesList = [{ instanceId: "claude", driverKind: "claudeAgent" }, { instanceId: "mistral", driverKind: "mistral" }];
  const deps: InstancesRouteDeps = {
    cfg,
    dataDir: "/tmp/sagax-test-data",
    hostedModels: false,
    identityKind: () => "solo",
    callerCan: () => false,
    adminOrDelegate: () => false,
    resetPathCache: vi.fn(),
    instancesForViewer: vi.fn(async () => instancesList),
    memberInstanceView: (instance) => ({ ...(instance as object), member: true }),
    clientInstanceView: (instance) => ({ ...(instance as object), readOnly: true }),
    registry: {
      get: (id) => id === "claude" || id === "mistral"
        ? { instanceId: id, driverKind: id === "claude" ? "claudeAgent" : "mistral" } as never
        : null,
      knowsDriver: (driverKind) => driverKind === "claudeAgent" || driverKind === "mistral",
      refreshModels: vi.fn(async () => true),
      installRuntime: vi.fn(async () => true),
      forgetSnapshots: vi.fn(),
      cliTarget: (id) => id === "claude" ? { driverKind: "claudeAgent", cli: "/usr/bin/claude" } : null,
    },
    providerAccounts: { list: vi.fn(async () => ({ keys: [] })), setKey: vi.fn(async () => ({ keys: [] })) },
    providerAccountOwner: () => undefined,
    providerAuthSessions: {
      status: vi.fn(async () => ({ phase: "waiting" })),
      start: vi.fn(async () => ({ phase: "waiting" })),
      signOut: vi.fn(async () => undefined),
      complete: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      revokeOwner: vi.fn(),
    },
    sessionsIsLive: () => true,
    saveConfig: vi.fn(),
    loadConfig: () => cfg,
    broadcast: vi.fn(),
    configStatus: () => ({ xai: { configured: false } }),
    providerConfigs: () => (cfg.instances ?? {}) as never,
    getProviderConfigBusy: () => busy,
    setProviderConfigBusy: (value) => { busy = value; },
    providerInstancesChanging: { add: (id) => changing.add(id), delete: (id) => changing.delete(id) },
    claudeUpdatesInFlight: { has: (cli) => updates.has(cli), add: (cli) => updates.add(cli), delete: (cli) => updates.delete(cli) },
    persistProviderInstance: vi.fn(async (_id, next) => { cfg.instances = next; }),
    reloadProviders: vi.fn(async () => undefined),
    selfCheckedEngine: () => null,
    cliProbeEnvironment: () => ({ ...process.env }),
    updateClaudeCli: vi.fn(async () => ({ version: "1.0.0" })),
    bots: () => [],
    tasks: () => [],
    threadBusy: () => false,
    botForThread: () => null,
    activeGroupTurnForBot: () => false,
    isProxied: () => false,
    isLoopbackHost: () => true,
    ...overrides,
  };
  const route = createInstancesRoutes(deps);
  const call = async (method: string, path: string, opts: {
    body?: unknown;
    auth?: { kind?: string; scopes?: string[]; session?: { id: string; principalId?: string } };
    contentType?: string | null;
    search?: string;
  } = {}) => {
    const sent: Array<{ status: number; body: unknown }> = [];
    const headers = new Map<string, string>();
    const auth = {
      kind: opts.auth?.kind ?? "loopback",
      scopes: opts.auth?.scopes ?? ["admin"],
      ...(opts.auth?.session ? { session: opts.auth.session } : {}),
    };
    const contentType = opts.contentType === null ? undefined : (opts.contentType ?? "application/json");
    const out = await route({
      req: {
        headers: contentType ? { "content-type": contentType } : {},
        socket: { remoteAddress: "127.0.0.1" },
      } as never,
      res: { setHeader: (k: string, v: string) => headers.set(k, v) } as never,
      url: new URL(`http://localhost${path}${opts.search ?? ""}`),
      path,
      method,
      auth: auth as never,
      json: ((_res: unknown, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as never,
      readBody: (async () => opts.body ?? {}) as never,
    });
    return { out, sent: sent[0], headers, deps, cfg };
  };
  return { call, deps, cfg, instancesList };
}

describe("instances routes", () => {
  it("passes foreign paths including cli-candidates and cli-test", async () => {
    const { call } = harness();
    expect((await call("GET", "/api/cli-candidates")).out).toBe(PASS);
    expect((await call("POST", "/api/cli-test", { body: { cli: "claude" } })).out).toBe(PASS);
    expect((await call("GET", "/api/bots")).out).toBe(PASS);
    expect((await call("GET", "/api/instances/openai-compat-servers")).out).toBe(PASS);
    expect((await call("POST", "/api/instances/antigravity-accounts", { body: {} })).out).toBe(PASS);
  });

  it("lists instances for an admin and rescan PATH", async () => {
    const { call, deps, instancesList } = harness();
    const result = await call("GET", "/api/instances");
    expect(result.out).toBeUndefined();
    expect(result.sent).toEqual({ status: 200, body: { instances: instancesList } });
    expect(deps.resetPathCache).toHaveBeenCalled();
  });

  it("narrows the list for a client session on a solo server", async () => {
    const { call } = harness();
    const result = await call("GET", "/api/instances", {
      auth: { kind: "session", scopes: ["client"], session: { id: "s1", principalId: "pr_1" } },
    });
    expect(result.sent?.status).toBe(200);
    expect((result.sent!.body as { instances: unknown[] }).instances).toEqual([
      { instanceId: "claude", driverKind: "claudeAgent", readOnly: true },
      { instanceId: "mistral", driverKind: "mistral", readOnly: true },
    ]);
  });

  it("gives a Perspicax engines.manage caller the full list", async () => {
    const { call, instancesList } = harness({
      identityKind: () => "perspicax",
      callerCan: (_auth, key) => key === "engines.manage",
    });
    const result = await call("GET", "/api/instances", {
      auth: { kind: "session", scopes: ["client"], session: { id: "s1", principalId: "pr_1" } },
    });
    expect(result.sent).toEqual({ status: 200, body: { instances: instancesList } });
  });

  it("refuses non-GET instance writes on a hosted workspace", async () => {
    const { call } = harness({ hostedModels: true });
    for (const [method, path, body] of [
      ["POST", "/api/instances/claude-accounts", { displayName: "A" }],
      ["PATCH", "/api/instances/claude", { displayName: "Renamed" }],
      ["DELETE", "/api/instances/claude-extra"],
      ["POST", "/api/instances/claude/refresh-models", {}],
    ] as const) {
      const result = await call(method, path, { body });
      expect(result.sent).toEqual({ status: 403, body: { error: HOSTED_PROVIDER_SETTINGS_ERROR } });
    }
    // GET still works
    expect((await call("GET", "/api/instances")).sent?.status).toBe(200);
  });

  it("holds the engine and its executable while Settings installs it (#5699)", async () => {
    const changing = new Set<string>();
    const updates = new Set<string>();
    const seen: Array<{ changing: string[]; updates: string[] }> = [];
    const registry = harness().deps.registry;
    const { call } = harness({
      providerInstancesChanging: { add: (id) => changing.add(id), delete: (id) => changing.delete(id) },
      claudeUpdatesInFlight: { has: (cli) => updates.has(cli), add: (cli) => updates.add(cli), delete: (cli) => updates.delete(cli) },
      registry: {
        ...registry,
        installRuntime: vi.fn(async () => {
          seen.push({ changing: [...changing], updates: [...updates] });
          return true;
        }),
      },
    });
    expect((await call("POST", "/api/instances/claude/install")).sent?.status).toBe(200);
    // no turn starts on it and the tested-version pass leaves it while npm runs
    expect(seen).toEqual([{ changing: ["claude"], updates: ["/usr/bin/claude"] }]);
    expect(changing.size).toBe(0);
    expect(updates.size).toBe(0);
    // the pass or the page's Update is on this executable: no second npm run
    updates.add("/usr/bin/claude");
    const refused = await call("POST", "/api/instances/claude/install");
    expect(refused.sent?.status).toBe(409);
    expect(seen).toHaveLength(1);
  });

  it("refuses company account mutations", async () => {
    const { call } = harness();
    const result = await call("PATCH", "/api/instances/company.acme", { body: { displayName: "Nope" } });
    expect(result.sent).toEqual({
      status: 403,
      body: { error: "Company accounts are read-only here. Manage this connection in desktop Settings." },
    });
  });

  it("refuses a CLI/configDir patch without host.shell", async () => {
    const { call } = harness();
    const result = await call("PATCH", "/api/instances/claude", {
      body: { cli: "/opt/claude" },
      auth: { kind: "session", scopes: ["client"], session: { id: "s1", principalId: "pr_1" } },
    });
    expect(result.sent).toEqual({
      status: 403,
      body: { ...permissionRefusal("host.shell"), field: "cli" },
    });
  });

  it("patches displayName when the caller may manage engines", async () => {
    const { call, deps } = harness({
      adminOrDelegate: () => true,
    });
    // displayName alone does not need host.shell; admin scope also skips the check
    const result = await call("PATCH", "/api/instances/claude-extra", {
      body: { displayName: "Work Claude" },
      auth: { kind: "session", scopes: ["admin"], session: { id: "s1", principalId: "pr_1" } },
    });
    expect(result.sent?.status).toBe(200);
    expect(deps.persistProviderInstance).toHaveBeenCalled();
  });

  it("renames any account, not only Claude's (#4376); the folder stays a Claude setting", async () => {
    const { call, cfg, deps } = harness({ adminOrDelegate: () => true });
    const admin = { kind: "session", scopes: ["admin"], session: { id: "s1", principalId: "pr_1" } };
    const renamed = await call("PATCH", "/api/instances/mistral", { body: { displayName: "Team plan" }, auth: admin });
    expect(renamed.sent?.status).toBe(200);
    expect(deps.persistProviderInstance).toHaveBeenCalledWith("mistral", expect.objectContaining({ mistral: expect.objectContaining({ displayName: "Team plan" }) }));
    expect(cfg.instances?.mistral?.displayName).toBe("Team plan");
    const folder = await call("PATCH", "/api/instances/mistral", { body: { configDir: "/tmp/x" }, auth: admin });
    expect(folder.sent).toEqual({ status: 400, body: { error: "The configuration folder is a setting of Claude accounts only." } });
  });

  it("refuses renaming an entry whose driver this server does not have and leaves it untouched (#4391)", async () => {
    const { call, cfg, deps } = harness({ adminOrDelegate: () => true });
    cfg.instances!.ghost = { driver: "not-a-real-driver", displayName: "Preserved shadow" };
    const admin = { kind: "session", scopes: ["admin"], session: { id: "s1", principalId: "pr_1" } };
    const refused = await call("PATCH", "/api/instances/ghost", { body: { displayName: "Renamed" }, auth: admin });
    expect(refused.sent?.status).toBe(400);
    expect(deps.persistProviderInstance).not.toHaveBeenCalled();
    expect(cfg.instances?.ghost?.displayName).toBe("Preserved shadow");
  });

  it("removes a provider's first account while it keeps another one, and never brings it back (#4426)", async () => {
    const { call, cfg, deps } = harness();
    // Claude's first account beside an added one, connected or not: one gesture
    expect((await call("DELETE", "/api/instances/claude")).sent?.status).toBe(200);
    expect(cfg.instances?.claude).toBeUndefined();
    expect(cfg.instances?.["claude-extra"]).toBeDefined();
    // the ChatGPT plan is a built-in engine a product fleet picks up on every load
    cfg.instances!.codex = { driver: "codex", displayName: "Codex" };
    expect((await call("DELETE", "/api/instances/chatgpt")).sent?.status).toBe(200);
    expect(cfg.removedInstances).toEqual(["claude", "chatgpt"]);
    expect(deps.saveConfig).toHaveBeenLastCalledWith({ removedInstances: ["claude", "chatgpt"] });
    expect(instanceConfigs(cfg).chatgpt, "removed stays removed").toBeUndefined();
    expect(instanceConfigs(cfg).cursor?.driver, "other built-ins still arrive").toBe("cursorAgent");
  });

  it("refuses a provider's only account: its row is where to sign in (#4426)", async () => {
    const { call, cfg } = harness();
    expect((await call("DELETE", "/api/instances/mistral")).sent).toEqual({
      status: 400,
      body: { error: "A provider's only account cannot be removed." },
    });
    expect((await call("DELETE", "/api/instances/claude-extra")).sent?.status).toBe(200);
    // the first one is now the only Claude account
    expect((await call("DELETE", "/api/instances/claude")).sent?.status).toBe(400);
    expect(cfg.instances?.claude).toBeDefined();
  });

  it("never takes the organization's account away while the only one left is a member's own (#4426)", async () => {
    const { call, cfg } = harness();
    cfg.instances!["claude-extra"]!.ownerPrincipalId = "member@example.com";
    expect((await call("DELETE", "/api/instances/claude")).sent?.status).toBe(400);
    expect(cfg.instances?.claude).toBeDefined();
    // the member's own account is theirs to remove
    expect((await call("DELETE", "/api/instances/claude-extra")).sent?.status).toBe(200);
  });

  it("removes an added account of any provider, not Claude's only (#4415)", async () => {
    const { call, cfg } = harness();
    const id = "chatgpt-00000001-aaaa-4bbb-8ccc-dddddddddddd";
    cfg.instances![id] = { driver: "codex", displayName: "Side plan", config: { authMode: "chatgpt-plan" } };
    expect((await call("DELETE", `/api/instances/${id}`)).sent?.status).toBe(200);
    expect(cfg.instances?.[id]).toBeUndefined();
  });

  it("moves the bots on an account, then removes it, never a refusal (2026-11-18)", async () => {
    const id = "chatgpt-00000002-aaaa-4bbb-8ccc-dddddddddddd";
    const bots = [
      { id: "b1", name: "Scout", modelSelection: { instanceId: id, model: "m" } },
      { id: "b2", name: "Atlas", modelSelection: { instanceId: "claude", model: "m" }, fallback: [{ instanceId: id, model: "m" }] },
    ];
    const plan = { moves: [{ botId: "b1", name: "Scout", via: "default" as const, to: { instanceId: "claude", model: "m" } }], noEngine: false };
    const order: string[] = [];
    const accountMoves = {
      plan: vi.fn(async () => { order.push("plan"); return plan; }),
      apply: vi.fn(() => { order.push("apply"); }),
    };
    const { call, cfg, deps } = harness({ bots: () => bots, accountMoves });
    cfg.instances![id] = { driver: "codex", displayName: "Side plan", config: { authMode: "chatgpt-plan" } };
    vi.mocked(deps.persistProviderInstance).mockImplementation(async (_id, next) => { order.push("persist"); cfg.instances = next; });
    // the confirmation reads the plan first
    const preview = await call("GET", `/api/instances/${id}/moves`);
    expect(preview.sent).toEqual({ status: 200, body: plan });
    // the built-in ChatGPT plan is the other account of the same tool
    expect(accountMoves.plan).toHaveBeenLastCalledWith({ person: null, leaving: [id], sameProvider: ["chatgpt"], moveDefault: true });
    order.length = 0;
    const removed = await call("DELETE", `/api/instances/${id}`);
    expect(removed.sent?.status).toBe(200);
    expect(removed.sent?.body).toMatchObject({ moved: plan.moves, noEngine: false });
    expect(cfg.instances?.[id]).toBeUndefined();
    expect(accountMoves.apply).toHaveBeenCalledWith(plan, [id], { forget: true, moveDefault: true });
    expect(order).toEqual(["plan", "apply", "persist"]);
  });

  it("offers every other account of the same provider: the plan keeps each bot within its own person's (2026-11-19)", async () => {
    const accountMoves = { plan: vi.fn(async () => ({ moves: [], noEngine: false })), apply: vi.fn() };
    const { call, cfg } = harness({ accountMoves });
    cfg.instances!["claude-other"] = { driver: "claudeAgent", displayName: "Theirs", ownerPrincipalId: "member@example.com" };
    await call("GET", "/api/instances/claude-extra/moves");
    expect(accountMoves.plan).toHaveBeenLastCalledWith(expect.objectContaining({ sameProvider: ["claude", "claude-other"] }));
  });

  it("a sign-out from any app moves the bots first, no flag needed, and says what moved (2026-11-19)", async () => {
    const plan = { moves: [{ botId: "b1", name: "Scout", via: "default" as const, to: { instanceId: "chatgpt", model: "m" } }], noEngine: false };
    const accountMoves = { plan: vi.fn(async () => plan), apply: vi.fn() };
    const { call, deps } = harness({ accountMoves });
    // the Claude and Codex account settings send no body at all
    const bare = await call("POST", "/api/instances/claude/auth/sign-out");
    expect(bare.sent?.status).toBe(200);
    expect(bare.sent?.body).toMatchObject({ moved: plan.moves, noEngine: false });
    expect(accountMoves.apply).toHaveBeenCalledTimes(1);
    expect(accountMoves.apply).toHaveBeenLastCalledWith(plan, ["claude"], { forget: false, moveDefault: true });
    // the providers page still sends { move: true }: the same
    expect((await call("POST", "/api/instances/claude/auth/sign-out", { body: { move: true } })).sent?.status).toBe(200);
    expect(accountMoves.apply).toHaveBeenCalledTimes(2);
    expect(deps.providerAuthSessions.signOut).toHaveBeenCalledTimes(2);
  });

  it("removes an added Claude account when unused", async () => {
    const { call, cfg } = harness();
    const result = await call("DELETE", "/api/instances/claude-extra");
    expect(result.sent?.status).toBe(200);
    expect(cfg.instances?.["claude-extra"]).toBeUndefined();
  });
});

it("gives each added MiniMax account a separate data directory and only reuses the CLI", async () => {
  const { call, cfg } = harness();
  cfg.instances!.minimaxCode = { driver: "minimaxCodeAgent", config: { cli: "demo-cli" }, environment: { MINIMAX_DATA_DIR: "primary" } };
  const dirs = new Set<string>();
  for (const displayName of ["Studio", "Lab"]) {
    const result = await call("POST", "/api/instances/minimax-accounts", { body: { displayName } });
    expect(result.sent?.status).toBe(201);
    const { instanceId } = result.sent!.body as { instanceId: string };
    const added = cfg.instances![instanceId]!;
    expect(added).toMatchObject({ displayName, driver: "minimaxCodeAgent", config: { cli: "demo-cli" } });
    expect(added.environment?.MINIMAX_DATA_DIR).toContain(instanceId);
    dirs.add(added.environment!.MINIMAX_DATA_DIR!);
  }
  expect(dirs.size).toBe(2);
});

it("refuses MiniMax accounts that cannot be signed in on an organization server", async () => {
  const { call, cfg } = harness({ identityKind: () => "perspicax" });
  const result = await call("POST", "/api/instances/minimax-accounts", { body: { displayName: "Studio" } });
  expect(result.sent?.status).toBe(403);
  expect(Object.keys(cfg.instances!).some((id) => id.startsWith("minimaxCode-"))).toBe(false);
});
