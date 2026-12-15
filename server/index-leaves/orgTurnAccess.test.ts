// #4410: the reader that hands pi a person's Claude sign-in. It runs the
// real single-flight renewal (ensureClaudeSubscriptionFresh) against a fake
// login folder, so a renamed host member or a broken renew turns red here
// instead of quietly refusing the person's turn.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RenewInput, SubscriptionAccess } from "../cloud-agents/subscription-access.ts";
import { ensureClaudeSubscriptionFresh, resetClaudeSubscriptionRefreshForTests } from "../engines/claude-subscription-refresh.ts";
import { resolveEngineAccess, type EngineCredentialInput } from "../engines/engine-credentials.ts";
import { createOrgEngineRefusal } from "./orgEngineRefusal.ts";
import { claudeSignInToken, codexSignInToken, createOrgTurnAccess, grokSignInToken } from "./orgTurnAccess.ts";

const PRIMARY = "/fake/principals/p1/claude";

function fakeHost(options: { stored: SubscriptionAccess | null; renewTo?: SubscriptionAccess | null; cli?: boolean }) {
  let stored = options.stored;
  const calls = { loginDirs: [] as unknown[][], renews: [] as RenewInput[], ensured: [] as string[] };
  const read = async (dir: string) => (dir === PRIMARY ? stored : null);
  const host = {
    engineLogins: {
      loginDir: (...args: unknown[]) => {
        calls.loginDirs.push(args);
        return PRIMARY;
      },
    },
    subscriptionCli: (engine: string) => (options.cli === false || engine !== "claude-code" ? null : { cli: "claude", environment: {} }),
    // the real renewal, with the folder and the CLI faked
    ensureClaudeSubscriptionFresh: (input: Parameters<typeof ensureClaudeSubscriptionFresh>[0]) => {
      calls.ensured.push(input.loginDir);
      return ensureClaudeSubscriptionFresh({
        ...input,
        read,
        renew: async (renewInput) => {
          calls.renews.push(renewInput);
          if (options.renewTo !== undefined) stored = options.renewTo;
        },
      });
    },
    readSubscriptionAccess: async (engine: string, dir: string) => (engine === "claude-code" ? read(dir) : null),
  };
  return { host, calls };
}

const access = (accessToken: string, expiresAt: number | null): SubscriptionAccess => ({ provider: "anthropic", accessToken, expiresAt });

afterEach(() => resetClaudeSubscriptionRefreshForTests());

describe("claudeSignInToken (#4410)", () => {
  it("renews a token near its end through ensureClaudeSubscriptionFresh on the primary Claude folder", async () => {
    const { host, calls } = fakeHost({ stored: access("old-token", Date.now() + 5 * 60_000), renewTo: access("new-token", Date.now() + 3_600_000) });
    const signIn = await claudeSignInToken(host, "p1");
    expect(calls.loginDirs).toEqual([["p1", "claudeAgent", "primary"]]);
    expect(calls.ensured).toEqual([PRIMARY]);
    expect(calls.renews).toHaveLength(1);
    expect(calls.renews[0]).toMatchObject({ engine: "claude-code", cli: "claude", loginDir: PRIMARY });
    expect(signIn).toEqual({ accessToken: "new-token" });
  });

  it("returns null when the renewal fails", async () => {
    const { host, calls } = fakeHost({ stored: access("old-token", Date.now() - 1_000), renewTo: access("old-token", Date.now() - 1_000) });
    expect(await claudeSignInToken(host, "p1")).toBeNull();
    expect(calls.renews).toHaveLength(1);
  });

  it("returns null when the sign-in is gone after the renewal", async () => {
    const { host } = fakeHost({ stored: access("old-token", Date.now() - 1_000), renewTo: null });
    expect(await claudeSignInToken(host, "p1")).toBeNull();
  });

  it("returns null for a token ending within 60 s", async () => {
    // no CLI to renew with: the token is read as it is
    const { host, calls } = fakeHost({ stored: access("short-token", Date.now() + 30_000), cli: false });
    expect(await claudeSignInToken(host, "p1")).toBeNull();
    expect(calls.ensured).toEqual([]);
  });

  it("returns a fresh token, and only the access token, without renewing", async () => {
    const stored = { ...access("fresh-token", Date.now() + 3_600_000), refreshToken: "never-handed-over" } as SubscriptionAccess;
    const { host, calls } = fakeHost({ stored });
    const signIn = await claudeSignInToken(host, "p1");
    expect(signIn).toEqual({ accessToken: "fresh-token" });
    expect(Object.keys(signIn ?? {})).toEqual(["accessToken"]);
    expect(calls.ensured).toEqual([PRIMARY]);
    expect(calls.renews).toEqual([]);
  });

  it("returns null when the server keeps no sign-ins", async () => {
    const { host } = fakeHost({ stored: access("fresh-token", Date.now() + 3_600_000) });
    expect(await claudeSignInToken({ ...host, engineLogins: undefined }, "p1")).toBeNull();
  });

  it("the server's leaf host still exposes every member the reader calls", () => {
    // orgTurnAccess.ts is @ts-nocheck: a renamed member would only throw at
    // dispatch, where materializeEngineAccess turns it into a refused turn
    const source = readFileSync(join(import.meta.dirname, "..", "index.ts"), "utf8");
    for (const member of ["engineLogins", "subscriptionCli", "ensureClaudeSubscriptionFresh", "readSubscriptionAccess", "grokLiveAccessOf"]) {
      expect(source).toContain(`get ${member}() { return ${member}; }`);
    }
  });
});

describe("grokSignInToken (#4410 / #5525)", () => {
  it("returns only the access token of a live Grok sign-in", async () => {
    const asked: string[] = [];
    const host = {
      grokLiveAccessOf: async (principalId: string) => {
        asked.push(principalId);
        return { ok: true as const, accessToken: "fixture-grok-live-access", expiresAt: Date.now() + 3_600_000 };
      },
    };
    expect(await grokSignInToken(host, "p1")).toEqual({ accessToken: "fixture-grok-live-access" });
    expect(asked).toEqual(["p1"]);
  });

  it("returns null when the live path has no sign-in or refuses it", async () => {
    expect(await grokSignInToken({ grokLiveAccessOf: async () => ({ ok: false as const, error: "no_sign_in" as const }) }, "p1")).toBeNull();
    expect(await grokSignInToken({ grokLiveAccessOf: async () => ({ ok: false as const, error: "sign_in_refused" as const }) }, "p1")).toBeNull();
    expect(await grokSignInToken({}, "p1")).toBeNull();
  });
});

const CODEX_PRIMARY = "/fake/principals/p1/codex";

function fakeCodexHost(options: { stored: SubscriptionAccess | null }) {
  const calls = { loginDirs: [] as unknown[][] };
  const host = {
    engineLogins: {
      loginDir: (...args: unknown[]) => {
        calls.loginDirs.push(args);
        return CODEX_PRIMARY;
      },
    },
    // no CLI: read the stored access as it is (renew is skipped)
    subscriptionCli: () => null,
    readSubscriptionAccess: async (engine: string, dir: string) => (engine === "codex" && dir === CODEX_PRIMARY ? options.stored : null),
  };
  return { host, calls };
}

describe("codexSignInToken (#5524)", () => {
  it("returns a fresh Codex access token and optional account id, never a refresh token", async () => {
    const stored: SubscriptionAccess = { provider: "openai", accessToken: "codex-access", expiresAt: Date.now() + 3_600_000, accountId: "acct_1" };
    const { host, calls } = fakeCodexHost({ stored: { ...stored, refreshToken: "never" } as SubscriptionAccess });
    const signIn = await codexSignInToken(host, "p1");
    expect(calls.loginDirs).toEqual([["p1", "codex", "primary"]]);
    expect(signIn).toEqual({ accessToken: "codex-access", accountId: "acct_1" });
    expect(JSON.stringify(signIn)).not.toContain("never");
  });

  it("returns null when the access token is missing or ending within 60 s", async () => {
    expect(await codexSignInToken(fakeCodexHost({ stored: null }).host, "p1")).toBeNull();
    expect(await codexSignInToken(fakeCodexHost({ stored: { provider: "openai", accessToken: "short", expiresAt: Date.now() + 30_000 } }).host, "p1")).toBeNull();
  });

  it("returns null when the server keeps no sign-ins", async () => {
    const { host } = fakeCodexHost({ stored: { provider: "openai", accessToken: "x", expiresAt: Date.now() + 3_600_000 } });
    expect(await codexSignInToken({ ...host, engineLogins: undefined }, "p1")).toBeNull();
  });
});

// [D-20261210-021] On an organization server a model of the person's own
// computer runs even when their sign-in to the engine it is listed under
// expired; that engine's online models keep the reconnect card. The plan is
// the real one (resolveEngineAccess), the server around it is faked.
const PERSON = "pr_00000000-0000-4000-8000-0000000000a1";
const OTHER = "pr_00000000-0000-4000-8000-0000000000a2";
// #7202: only a recognized computer host runs without an account. A
// provider-qualified cloud id also has "::" and must keep its hold.
const LOCAL_ROW = "deskdemo::demo-local-7b";
const CLOUD_ROW = "demo-cloud";

class FakeAccessLost extends Error {
  readonly refusal: { reason: string; cause?: string; payerPrincipalId?: string };
  constructor(refusal: FakeAccessLost["refusal"]) {
    super("no engine access for this turn");
    this.refusal = refusal;
  }
}

function expiredOrgServer(options: { driver?: string; speaker?: string; orgKey?: boolean; disabled?: boolean; neverSignedIn?: boolean; orgEngineAllowed?: boolean; accountOwner?: string } = {}) {
  const driver = options.driver ?? "claudeAgent";
  const instance = { instanceId: "demo-engine", driverKind: driver };
  const speaker = { origin: "person" as const, principalId: options.speaker ?? PERSON };
  const engineInput = (): EngineCredentialInput => ({
    identity: "perspicax",
    speaker,
    owner: { principalId: PERSON, sub: "SUB-PERSON", ...(options.disabled ? { disabled: true } : {}) },
    instance: { instanceId: instance.instanceId, driver, installed: true, ...(options.accountOwner ? { accountOwner: options.accountOwner } : {}) },
    person: (principalId) => (principalId === OTHER ? { sub: "SUB-OTHER" } : undefined),
    // both people signed in once; both sign-ins expired since
    // ([M-20261215-007] or never signed in at all)
    subscriptionSignedIn: () => options.neverSignedIn !== true,
    subscriptionExpired: () => true,
    hasKey: () => false,
    // the organization's key is on the server, and not given to this person
    keyBacked: options.orgKey === true,
    serverEngineAllowed: () => false,
    ...(options.orgEngineAllowed === undefined ? {} : { orgEngineAllowed: options.orgEngineAllowed }),
  });
  const keyAsked: string[] = [];
  const host = {
    IDENTITY: { kind: "perspicax" },
    DATA_DIR: "/fake/data",
    resolveEngineAccess,
    orgEngineInput: engineInput,
    orgRefusalOf: (plan: { reason: string; cause?: string; payerPrincipalId?: string }) => ({ reason: plan.reason, cause: plan.cause, payerPrincipalId: plan.payerPrincipalId }),
    EngineAccessLost: FakeAccessLost,
    piLocalModel: () => false,
    piLocalKeyRefusalLifted: () => false,
    registry: { get: () => instance },
    turnSlotFor: () => "primary",
    principalLoginDir: (principalId: string, engine: string) => `/fake/data/principals/${principalId}/${engine}`,
    withPiModelServers: (access: unknown) => access,
    turnAccessByThread: new Map<string, unknown>([["demo-thread", { via: "subscription", payer: "owner", payerPrincipalId: PERSON }]]),
    // no key may be read for this turn
    principals: { list: () => { keyAsked.push("principals"); return []; } },
    providerAccountOwner: () => { keyAsked.push("owner"); return undefined; },
  };
  const bot = { id: "demo-bot", modelSelection: { instanceId: instance.instanceId, model: LOCAL_ROW } };
  const turn = (model: string) => createOrgTurnAccess(() => host)("demo-thread", bot, instance, speaker, model);
  const refusal = (model: string) => createOrgEngineRefusal(() => host)(bot, instance, speaker, model);
  return { host, turn, refusal, keyAsked };
}

describe("organization server, expired sign-in, no key [D-20261210-021]", () => {
  it("a turn on a model of the person's computer runs on it, from their own folder; an online model of the engine gets the card as before", async () => {
    const server = expiredOrgServer();
    expect(server.refusal(LOCAL_ROW)).toBeNull();
    const access = await server.turn(LOCAL_ROW);
    expect(access).toEqual({ via: "server", identity: `local:${PERSON}`, claudeConfigDir: `/fake/data/principals/${PERSON}/claudeAgent` });
    // the same engine's online model: the access card, as today
    expect(server.refusal(CLOUD_ROW)).toMatchObject({ reason: "no_access", cause: "sign_in_expired", payerPrincipalId: PERSON });
    await expect(server.turn(CLOUD_ROW)).rejects.toMatchObject({ refusal: { reason: "no_access", cause: "sign_in_expired", payerPrincipalId: PERSON } });
    expect(server.refusal("demo-desk::demo-local-7b")).toMatchObject({ reason: "no_access", cause: "sign_in_expired", payerPrincipalId: PERSON });
    // only the expired sign-in is lifted: a disabled person's turn stays refused
    const disabled = expiredOrgServer({ disabled: true });
    expect(disabled.refusal(LOCAL_ROW)).toMatchObject({ reason: "no_access", cause: "payer_disabled" });
    await expect(disabled.turn(LOCAL_ROW)).rejects.toMatchObject({ refusal: { cause: "payer_disabled" } });
  });

  it("uses no other account: no key, no environment, the speaker's own folder, nothing recorded as the account it ran on", async () => {
    // another person speaks on this person's bot, and the organization's key is on the server
    const server = expiredOrgServer({ speaker: OTHER, orgKey: true });
    const access = await server.turn(LOCAL_ROW);
    expect(access).toEqual({ via: "server", identity: `local:${OTHER}`, claudeConfigDir: `/fake/data/principals/${OTHER}/claudeAgent` });
    expect(JSON.stringify(access)).not.toContain(PERSON);
    expect(access).not.toHaveProperty("environment");
    expect(access).not.toHaveProperty("localKeyPrincipal");
    expect(server.keyAsked).toEqual([]);
    // the last turn's account is not kept as this one's
    expect(server.host.turnAccessByThread.has("demo-thread")).toBe(false);
  });

  it("each sign-in engine gets the folder it reads", async () => {
    expect(await expiredOrgServer({ driver: "codex" }).turn(LOCAL_ROW)).toEqual({ via: "server", identity: `local:${PERSON}`, codexHome: `/fake/data/principals/${PERSON}/codex` });
    expect(await expiredOrgServer({ driver: "grokAgent" }).turn(LOCAL_ROW)).toEqual({ via: "server", identity: `local:${PERSON}`, engineHome: `/fake/data/principals/${PERSON}/grokAgent` });
    expect(await expiredOrgServer({ driver: "kimiAgent" }).turn(LOCAL_ROW)).toEqual({ via: "server", identity: `local:${PERSON}`, engineHome: `/fake/data/principals/${PERSON}/kimiAgent` });
  });
});

// [M-20261215-007] "i have local Ai setup but they arent showing up": the
// person has no account at all on the engine their computer's models ride
// on (never signed in, or the organization's key not given to them). A turn
// on such a model runs from their own folder of the engine, on no account and
// with no key: the computer's model takes the endpoint the turn names. The
// plan is the real one; no provider is called.
describe("organization server, no account on the engine at all [M-20261215-007]", () => {
  const DESK_ROW = "deskdemo::demo-local-35b";

  it("a turn on a model of the person's computer runs from their own folder; the engine's cloud model still asks for the account", async () => {
    for (const orgKey of [false, true]) {
      const server = expiredOrgServer({ driver: "grokAgent", neverSignedIn: true, orgKey });
      const cause = orgKey ? "server_engine_not_allowed" : "no_credentials";
      expect(server.refusal(DESK_ROW)).toBeNull();
      const access = await server.turn(DESK_ROW);
      expect(access).toEqual({ via: "server", identity: `local:${PERSON}`, engineHome: `/fake/data/principals/${PERSON}/grokAgent` });
      expect(access).not.toHaveProperty("environment");
      expect(server.keyAsked).toEqual([]);
      expect(server.refusal(CLOUD_ROW)).toMatchObject({ reason: "no_access", cause, payerPrincipalId: PERSON });
      await expect(server.turn(CLOUD_ROW)).rejects.toMatchObject({ refusal: { reason: "no_access", cause } });
    }
    expect(await expiredOrgServer({ driver: "codex", neverSignedIn: true }).turn(DESK_ROW)).toEqual({ via: "server", identity: `local:${PERSON}`, codexHome: `/fake/data/principals/${PERSON}/codex` });
    expect(await expiredOrgServer({ driver: "claudeAgent", neverSignedIn: true }).turn(DESK_ROW)).toEqual({ via: "server", identity: `local:${PERSON}`, claudeConfigDir: `/fake/data/principals/${PERSON}/claudeAgent` });
    // it lifts nothing else: a loopback row, an engine without a folder of
    // the person's, the organization's list, another person's account
    const neverSignedIn = expiredOrgServer({ driver: "grokAgent", neverSignedIn: true });
    // the server's own machine is shared by every member (#1422)
    expect(neverSignedIn.refusal(LOCAL_ROW.replace("deskdemo", "ollama"))).toMatchObject({ cause: "no_credentials" });
    expect(expiredOrgServer({ driver: "openai-compat", neverSignedIn: true }).refusal(DESK_ROW)).toMatchObject({ cause: "no_credentials" });
    const outsideList = expiredOrgServer({ driver: "grokAgent", neverSignedIn: true, orgKey: true, orgEngineAllowed: false });
    expect(outsideList.refusal(DESK_ROW)).toMatchObject({ cause: "server_engine_not_allowed" });
    await expect(outsideList.turn(DESK_ROW)).rejects.toMatchObject({ refusal: { cause: "server_engine_not_allowed" } });
    const othersAccount = expiredOrgServer({ driver: "grokAgent", neverSignedIn: true, accountOwner: OTHER });
    expect(othersAccount.refusal(DESK_ROW)).toMatchObject({ cause: "no_credentials" });
    await expect(othersAccount.turn(DESK_ROW)).rejects.toMatchObject({ refusal: { cause: "no_credentials" } });
  });
});
