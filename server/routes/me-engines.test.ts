import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import { createMeEnginesRoutes, myEngineAccess, personSignInState } from "./me-engines.ts";
import { PASS, type RouteContext } from "./table.ts";

const auth = { kind: "loopback", trust: "owner" } as unknown as RequestAuth;

function ctx(path: string, method: string, body: unknown = null) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const headers: Record<string, string> = {};
  const context = {
    req: { headers: { "content-type": "application/json" } } as IncomingMessage,
    res: {
      setHeader: (k: string, v: string) => { headers[k] = v; },
    } as unknown as ServerResponse,
    url: new URL(`http://x${path}`),
    path,
    method,
    auth,
    json: ((_res: unknown, status: number, payload: unknown) => {
      sent.push({ status, body: payload });
    }) as RouteContext["json"],
    readBody: (async () => body) as RouteContext["readBody"],
  } satisfies RouteContext;
  return { context, sent, headers };
}

describe("createMeEnginesRoutes", () => {
  it("passes foreign paths", async () => {
    const route = createMeEnginesRoutes({
      localPrincipalId: () => "pr_1",
      isPrincipalId: () => true,
      principals: { byId: () => null },
      IDENTITY: { issuer: "iss" },
    });
    expect(await route(ctx("/api/bots", "GET").context)).toBe(PASS);
  });

  it("refuses a caller who is not a person", async () => {
    const route = createMeEnginesRoutes({
      localPrincipalId: () => "",
      isPrincipalId: () => false,
      principals: { byId: () => null },
      IDENTITY: { issuer: "iss" },
    });
    const call = ctx("/api/me/engines", "GET");
    await route(call.context);
    expect(call.sent[0]).toEqual({ status: 403, body: { error: "sign in as a person first" } });
  });

  it("lists engines for a person", async () => {
    const route = createMeEnginesRoutes({
      localPrincipalId: () => "pr_1",
      isPrincipalId: (id: string) => id === "pr_1",
      principals: { byId: () => ({ id: "pr_1", subject: { iss: "iss", sub: "s" } }) },
      IDENTITY: { issuer: "iss" },
      providerAccountOwner: () => null,
      syncPersonalProviders: vi.fn(),
      orgOfferedEngines: () => [{ instanceId: "e1", live: { driverKind: "openai" } }],
      registry: {
        entries: () => [{ instanceId: "e1", live: { driverKind: "openai" } }],
        get: () => ({ displayName: "E1" }),
      },
      personalProviderInstances: { visible: () => true, get: () => null },
      consoleEngineAllowed: () => true,
      engineInstalled: () => true,
      isLoginDriver: () => false,
      keyOnlyInstance: () => true,
      providersOfInstance: () => [],
      perspicaxDirectory: { providerKeys: () => [] },
      fileKeyConfigured: () => false,
      DATA_DIR: "/tmp",
      driverKeyBacked: () => false,
      cfg: {},
      serverEngineAllowedFor: () => false,
      engineNotAvailableReason: () => undefined,
      engineNameForPerson: (_i: string, name: string) => name,
      engineDisplayName: () => "E1",
      secondLoginSupported: () => false,
      grokAccountsFor: () => [],
      perspicaxKeysUrl: () => undefined,
      subscriptionDriver: () => false,
      loginSlotOf: () => "primary",
      logins: {},
      sessions: {},
    });
    const call = ctx("/api/me/engines", "GET");
    await route(call.context);
    expect(call.sent[0]?.status).toBe(200);
    expect((call.sent[0]?.body as { engines: unknown[] } | undefined)?.engines).toHaveLength(1);
  });

  it("keeps a person's own name for one of their accounts, and only for an account they reach (#4376)", async () => {
    const set = vi.fn();
    const route = createMeEnginesRoutes({
      localPrincipalId: () => "pr_1",
      isPrincipalId: (id: string) => id === "pr_1",
      principals: { byId: () => ({ id: "pr_1" }) },
      IDENTITY: { issuer: "iss" },
      orgOfferedEngines: () => [{ instanceId: "codex" }],
      registry: { entries: () => [{ instanceId: "codex" }, { instanceId: "hidden" }] },
      personalProviderInstances: { visible: () => true },
      accountNames: { set },
    });
    const renamed = ctx("/api/me/engines/codex/name", "PUT", { name: "  Work plan " });
    await route(renamed.context);
    expect(renamed.sent[0]).toEqual({ status: 200, body: { ok: true, displayName: "Work plan" } });
    expect(set).toHaveBeenCalledWith("pr_1", "codex", "Work plan");
    const cleared = ctx("/api/me/engines/codex/name", "PUT", { name: "" });
    await route(cleared.context);
    expect(cleared.sent[0]).toEqual({ status: 200, body: { ok: true } });
    const other = ctx("/api/me/engines/hidden/name", "PUT", { name: "Mine" });
    await route(other.context);
    expect(other.sent[0]).toEqual({ status: 404, body: { error: "unknown account" } });
    const long = ctx("/api/me/engines/codex/name", "PUT", { name: "x".repeat(81) });
    await route(long.context);
    expect(long.sent[0]?.status).toBe(400);
    expect(set).toHaveBeenCalledTimes(2);
  });

  const personDeps = (over: Record<string, unknown> = {}) => ({
    localPrincipalId: () => "pr_1",
    isPrincipalId: (id: string) => id === "pr_1",
    principals: { byId: () => ({ id: "pr_1" }) },
    IDENTITY: { issuer: "iss" },
    providerAccountOwner: () => null,
    orgOfferedEngines: () => [
      { instanceId: "codex", live: { driverKind: "codex" } },
      { instanceId: "chatgpt", live: { driverKind: "codex" } },
      { instanceId: "chatgpt-00000001-aaaa-4bbb-8ccc-dddddddddddd", live: { driverKind: "codex" } },
    ],
    registry: { entries: () => [], get: () => null },
    personalProviderInstances: { visible: () => true, get: () => null },
    consoleEngineAllowed: () => true,
    engineInstalled: () => true,
    isLoginDriver: () => true,
    keyOnlyInstance: () => false,
    providersOfInstance: () => [],
    fileKeyConfigured: () => false,
    DATA_DIR: "/tmp",
    driverKeyBacked: () => false,
    cfg: {},
    serverEngineAllowedFor: () => false,
    engineNotAvailableReason: () => undefined,
    engineNameForPerson: (_i: string, name: string) => name,
    engineDisplayName: () => "E",
    secondLoginSupported: () => false,
    perspicaxKeysUrl: () => undefined,
    // the person's one Codex folder, and an added account's own
    logins: {
      loginDir: (_p: string, _d: string, _s: string, id: string) => (id.includes("-0000") ? `/data/accounts/${id}/codex` : "/data/codex"),
      signedIn: () => true,
      expired: () => false,
      signOut: vi.fn(async () => undefined),
    },
    accountNames: { removed: () => false, remove: vi.fn() },
    ...over,
  });

  it("says when an engine reads the same sign-in as one listed before it: one account (#4415)", async () => {
    const route = createMeEnginesRoutes(personDeps());
    const call = ctx("/api/me/engines", "GET");
    await route(call.context);
    const engines = (call.sent[0]!.body as { engines: Array<{ instanceId: string; sharesSignInWith?: string }> }).engines;
    expect(engines.map((engine) => [engine.instanceId, engine.sharesSignInWith ?? null])).toEqual([
      ["codex", null], ["chatgpt", "codex"], ["chatgpt-00000001-aaaa-4bbb-8ccc-dddddddddddd", null],
    ]);
  });

  it("takes an added account off the person's own list and signs them out of it (#4415)", async () => {
    const deps = personDeps();
    const route = createMeEnginesRoutes(deps);
    const id = "chatgpt-00000001-aaaa-4bbb-8ccc-dddddddddddd";
    const removed = ctx(`/api/me/engines/${id}`, "DELETE");
    await route(removed.context);
    expect(removed.sent[0]).toEqual({ status: 200, body: { ok: true } });
    expect(deps.logins.signOut).toHaveBeenCalledWith("pr_1", id, "loopback");
    expect(deps.accountNames.remove).toHaveBeenCalledWith("pr_1", id);
    expect(deps.accountNames.remove).toHaveBeenCalledTimes(1);
  });

  it("removes the first of several accounts, connected, in one gesture: every engine on its sign-in goes and it is signed out (#4426)", async () => {
    const deps = personDeps();
    const route = createMeEnginesRoutes(deps);
    const first = ctx("/api/me/engines/chatgpt", "DELETE");
    await route(first.context);
    expect(first.sent[0]).toEqual({ status: 200, body: { ok: true } });
    // Codex and the ChatGPT plan read the person's one folder: one account
    expect(deps.accountNames.remove.mock.calls).toEqual([["pr_1", "codex"], ["pr_1", "chatgpt"]]);
    expect(deps.logins.signOut).toHaveBeenCalledWith("pr_1", "chatgpt", "loopback");
    expect(deps.logins.signOut).toHaveBeenCalledTimes(1);
  });

  // #4426 refused a provider's only account (the row where to sign in); no
  // decision carried that limit and M-20261215-005 lifts it: the person takes
  // it off their own list, connected or not, and the engine stays for everyone
  // else. A key engine is still removed with its key, never as an account.
  it("takes a provider's only account off the person's own list, connected or not (M-20261215-005)", async () => {
    for (const signedIn of [true, false]) {
      const base = personDeps();
      const deps = personDeps({
        orgOfferedEngines: () => [{ instanceId: "codex", live: { driverKind: "codex" } }, { instanceId: "chatgpt", live: { driverKind: "codex" } }],
        logins: { ...base.logins, signedIn: () => signedIn, signOut: vi.fn(async () => undefined) },
      });
      const route = createMeEnginesRoutes(deps);
      const only = ctx("/api/me/engines/codex", "DELETE");
      await route(only.context);
      expect(only.sent[0]).toEqual({ status: 200, body: { ok: true } });
      expect(deps.accountNames.remove.mock.calls).toEqual([["pr_1", "codex"], ["pr_1", "chatgpt"]]);
      expect(deps.logins.signOut).toHaveBeenCalledTimes(signedIn ? 1 : 0);
    }
    const key = personDeps({ keyOnlyInstance: () => true });
    const refused = ctx("/api/me/engines/codex", "DELETE");
    await createMeEnginesRoutes(key)(refused.context);
    expect(refused.sent[0]?.status).toBe(400);
    expect(key.accountNames.remove).not.toHaveBeenCalled();
  });

  it("offers a removed account in Add a provider and brings it back when the person picks it or signs in to it again (M-20261215-004)", async () => {
    const gone = new Set(["claude"]);
    const accountNames = {
      removed: (_p: string, id: string) => gone.has(id),
      remove: vi.fn((_p: string, id: string) => { gone.add(id); }),
      restore: vi.fn((_p: string, id: string) => { gone.delete(id); }),
    };
    const offered = [{ instanceId: "claude", live: { driverKind: "claudeAgent" } }, { instanceId: "codex", live: { driverKind: "codex" } }];
    const base = personDeps();
    const deps = personDeps({
      orgOfferedEngines: () => offered,
      registry: { entries: () => offered, get: () => ({}) },
      engineDisplayName: () => "Claude",
      subscriptionDriver: () => true,
      loginSlotOf: (value: string | null) => (value === "second" ? "second" : "primary"),
      accountNames,
      logins: { ...base.logins, loginDir: (_p: string, driver: string) => `/data/${driver}`, signedIn: () => false, status: vi.fn(async () => ({ phase: "succeeded" })) },
    });
    const route = createMeEnginesRoutes(deps);
    const list = async () => {
      const call = ctx("/api/me/engines", "GET");
      await route(call.context);
      return call.sent[0]!.body as { engines: Array<{ instanceId: string }>; removedAccounts?: Array<{ instanceId: string; driver: string; displayName: string }> };
    };
    // off the person's list, still offered where they sign in
    let body = await list();
    expect(body.engines.map((engine) => engine.instanceId)).toEqual(["codex"]);
    expect(body.removedAccounts).toEqual([{ instanceId: "claude", driver: "claudeAgent", displayName: "Claude" }]);
    // picked in Add a provider: back on the list
    const picked = ctx("/api/me/engines/claude/restore", "POST", {});
    await route(picked.context);
    expect(picked.sent[0]).toEqual({ status: 200, body: { ok: true } });
    expect(accountNames.restore).toHaveBeenCalledWith("pr_1", "claude");
    body = await list();
    expect(body.engines.map((engine) => engine.instanceId)).toEqual(["claude", "codex"]);
    expect(body.removedAccounts).toBeUndefined();
    // removed again, then signed in to again: back on the list
    gone.add("claude");
    const signedIn = ctx("/api/me/engines/claude/login/status", "GET");
    await route(signedIn.context);
    expect(signedIn.sent[0]).toEqual({ status: 200, body: { auth: { phase: "succeeded" } } });
    expect((await list()).engines.map((engine) => engine.instanceId)).toEqual(["claude", "codex"]);
    // an account the person does not reach is not theirs to bring back
    const unknown = ctx("/api/me/engines/nobody/restore", "POST", {});
    await route(unknown.context);
    expect(unknown.sent[0]?.status).toBe(404);
  });

  it("never offers back a removed account of a provider the organization hid (D-20261126-018, M-20261215-004)", async () => {
    const offered = [{ instanceId: "claude", live: { driverKind: "claudeAgent" } }, { instanceId: "codex", live: { driverKind: "codex" } }];
    const removedOffered = async (hidden: string[]) => {
      const deps = personDeps({
        orgOfferedEngines: () => offered,
        registry: { entries: () => offered, get: () => ({}) },
        accountNames: { removed: () => true, remove: vi.fn(), restore: vi.fn() },
        orgEngineHidden: (id: string) => hidden.includes(id),
      });
      const call = ctx("/api/me/engines", "GET");
      await createMeEnginesRoutes(deps)(call.context);
      const body = call.sent[0]!.body as { removedAccounts?: Array<{ instanceId: string }> };
      return (body.removedAccounts ?? []).map((account) => account.instanceId);
    };
    // removed and hidden: not offered; removed and not hidden: offered
    expect(await removedOffered(["claude"])).toEqual(["codex"]);
    expect(await removedOffered([])).toEqual(["claude", "codex"]);
  });

  it("moves the person's bots on the account, then removes it, and lists no removed account (2026-11-18)", async () => {
    const id = "chatgpt-00000001-aaaa-4bbb-8ccc-dddddddddddd";
    const remove = vi.fn();
    const plan = { moves: [{ botId: "b1", name: "Scout", via: "account", to: { instanceId: "codex", model: "m" } }], noEngine: false };
    const accountMoves = { plan: vi.fn(async () => plan), apply: vi.fn() };
    const route = createMeEnginesRoutes(personDeps({ accountMoves, accountNames: { removed: () => false, remove } }));
    const preview = ctx(`/api/me/engines/${id}/moves`, "GET");
    await route(preview.context);
    expect(preview.sent[0]).toEqual({ status: 200, body: plan });
    // its own sign-in folder: one engine; Codex and the ChatGPT plan are the other account
    expect(accountMoves.plan).toHaveBeenLastCalledWith({ person: "pr_1", leaving: [id], sameProvider: ["codex", "chatgpt"], moveDefault: false });
    const removed = ctx(`/api/me/engines/${id}`, "DELETE");
    await route(removed.context);
    expect(removed.sent[0]).toEqual({ status: 200, body: { ok: true, moved: plan.moves, noEngine: false } });
    expect(accountMoves.apply).toHaveBeenCalledWith(plan, [id], { forget: true, moveDefault: false });
    expect(remove).toHaveBeenCalledWith("pr_1", id);
    const hidden = createMeEnginesRoutes(personDeps({ accountNames: { removed: (_p: string, instanceId: string) => instanceId === id, remove } }));
    const listed = ctx("/api/me/engines", "GET");
    await hidden(listed.context);
    expect((listed.sent[0]!.body as { engines: Array<{ instanceId: string }> }).engines.map((engine) => engine.instanceId)).toEqual(["codex", "chatgpt"]);
  });

  it("moves the bots before every sign-out, from any app, no flag needed (2026-11-19)", async () => {
    const plan = { moves: [], noEngine: true };
    const accountMoves = { plan: vi.fn(async () => plan), apply: vi.fn() };
    const deps = personDeps({
      accountMoves,
      subscriptionDriver: () => true,
      loginSlotOf: () => "primary",
      registry: { entries: () => [{ instanceId: "codex", live: { driverKind: "codex" } }], get: () => null },
    });
    const route = createMeEnginesRoutes(deps);
    // the iOS app and the engine cards send an empty body
    const plain = ctx("/api/me/engines/codex/login/sign-out", "POST", {});
    await route(plain.context);
    expect(plain.sent[0]).toEqual({ status: 200, body: { ok: true, moved: [], noEngine: true } });
    // Codex and the ChatGPT plan read one sign-in: both leave together
    expect(accountMoves.apply).toHaveBeenCalledWith(plan, ["codex", "chatgpt"], { forget: false, moveDefault: false });
    const moved = ctx("/api/me/engines/codex/login/sign-out", "POST", { move: true });
    await route(moved.context);
    expect(moved.sent[0]).toEqual({ status: 200, body: { ok: true, moved: [], noEngine: true } });
    expect(accountMoves.apply).toHaveBeenCalledTimes(2);
    expect(deps.logins.signOut).toHaveBeenCalledTimes(2);
  });

});

// M-20261129-085: one verdict for "is this engine connected for this
// person", read by GET /api/me/engines and by GET /api/instances.
describe("a person's access to one engine, one verdict (M-20261129-085)", () => {
  const deps = (over: Record<string, unknown> = {}) => ({
    principals: { byId: () => ({ id: "pr_1", subject: { iss: "iss", sub: "s" } }) },
    IDENTITY: { issuer: "iss" },
    consoleEngineAllowed: () => true,
    engineInstalled: () => true,
    isLoginDriver: () => true,
    keyOnlyInstance: () => false,
    logins: { signedIn: () => false, expired: () => false },
    perspicaxDirectory: { providerKeys: () => [] },
    providersOfInstance: () => ["anthropic"],
    fileKeyConfigured: () => false,
    DATA_DIR: "/tmp",
    driverKeyBacked: () => false,
    cfg: {},
    serverEngineAllowedFor: () => true,
    personalProviderInstances: { get: () => null },
    ...over,
  });
  const entry = { instanceId: "claude-2", live: { driverKind: "claudeAgent" } };
  const state = (over: Record<string, unknown> = {}) => {
    const access = myEngineAccess(deps(over), "pr_1", entry);
    return { myTurns: access.myTurns, signIn: personSignInState(access) };
  };

  it("is connected by the account's own sign-in, the person's key, then the organization's key", () => {
    const signedIn = vi.fn(() => true);
    expect(state({ logins: { signedIn, expired: () => false } })).toEqual({ myTurns: "subscription", signIn: true });
    // #2373: each account's own sign-in, never the first account's
    expect(signedIn).toHaveBeenCalledWith("pr_1", "claudeAgent", "primary", "claude-2");
    expect(state({ perspicaxDirectory: { providerKeys: () => ["anthropic"] } })).toEqual({ myTurns: "key", signIn: true });
    expect(state({ driverKeyBacked: () => true })).toEqual({ myTurns: "org-key", signIn: true });
  });

  it("asks for a sign-in when nothing pays, or when the provider refused the sign-in since", () => {
    expect(state()).toEqual({ myTurns: "none", signIn: false });
    expect(state({ logins: { signedIn: () => true, expired: () => true } })).toEqual({ myTurns: "expired", signIn: false });
    // the organization's key is not given to this person
    expect(state({ driverKeyBacked: () => true, serverEngineAllowedFor: () => false })).toEqual({ myTurns: "none", signIn: false });
  });

  it("makes no sign-in claim for a key engine with no key", () => {
    expect(state({ isLoginDriver: () => false })).toEqual({ myTurns: "none", signIn: undefined });
  });
});
