// #8327: the routes that release or use a saved secret follow the verdict
// that confines a turn a trigger started (botmailRunConfined, read through
// the server's botmailConfined): a confined turn gets no secret, no
// reference and no vault request, with the refusal the other confined
// routes give. The person's own turn keeps its Always grants, and a guest's
// turn is refused as before.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";

import { vaultHandle } from "../../shared/credential-vault.ts";
import type { SecretRequestCardData } from "../../shared/wire.ts";
import { createCustomSecretVault } from "../host/custom-secrets.ts";
import { BOTMAIL_CONFINED_SECRET_REFUSED } from "../mail/bot-inbound-mail.ts";
import { createCredentialVaultInternalRoutes } from "../routes/credential-vault-internal.ts";
import { dispatchInternalRoutes } from "../routes/internal-route.ts";
import { PASS } from "../routes/table.ts";
import { CredentialVault } from "../vault/credential-vault.ts";
import { createRunInternal } from "./run-internal.ts";

// Fake values only.
const VALUE = "fake-confined-secret-8327";
const ADA = "pr_ada";
const GUEST = "pr_guest";
const MAIL_THREAD = "t-mail";
const OWN_THREAD = "t-own";
const GUEST_THREAD = "t-guest";

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

function server() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-secret-confined-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const vault = new CredentialVault(dir, () => ({ kind: "key", key: Buffer.alloc(32, 3) }));
  const deliveries = createCustomSecretVault({ dataDir: dir, savedAt: () => null, threadExists: () => true });
  const cards: SecretRequestCardData[] = [];
  const asked: unknown[] = [];
  // Who each conversation's turn speaks for: Ada in her own chat and in the
  // run her email trigger started, a guest in theirs.
  const speakers: Record<string, string> = { [MAIL_THREAD]: ADA, [OWN_THREAD]: ADA, [GUEST_THREAD]: GUEST };
  const routes = [createCredentialVaultInternalRoutes({
    vault,
    principalForThread: (threadId) => speakers[threadId] ?? null,
    botName: (botId) => (botId === "bot-a" ? "Nimbus" : null),
    postCard: (_botId, _threadId, secret) => { cards.push(secret); return `m${cards.length}`; },
    give: ({ botId, threadId, key, label, value, delivery }) => deliveries.storeByName({ botId, threadId }, key, label, value, delivery, { host: join(dir, botId), shown: join(dir, botId) }),
  })];
  const host = {
    PORT: 0,
    harnessMcpHttpKind: () => null,
    authorizedInternalCapability: (header: string | undefined) => {
      const threadId = header?.startsWith("Bearer ") ? header.slice(7) : "";
      return threadId in speakers ? { kind: "agents", threadId, botId: "bot-a", depth: 0, generation: 1 } : undefined;
    },
    store: { bot: (id: string) => ({ id, name: "Nimbus", color: "#000" }), bots: [], isConfidentialThread: () => false, groupByThread: () => undefined, appendMessage: () => undefined },
    // The server's one verdict: only the run the email trigger started is confined.
    // The guest's own turn is not, but what it asks for follows a confined one (setOff reads more than the verdict).
    botmailConfined: Object.assign((threadId: string) => threadId === MAIL_THREAD, {
      setOff: (by: { threadId?: string; confined?: boolean }) => by.confined || by.threadId === GUEST_THREAD ? { confined: true } : {},
    }),
    EXTERNAL_RUNTIME_GENERATION: -1,
    externalRuntimeMayCall: () => true,
    CONFIDENTIAL_GATED_MCP_PATHS: new Set<string>(),
    internalCapabilityIsActive: () => true,
    internalAgentApiTool: (_method: string, path: string) => path.startsWith("/api/internal/agent-api/") ? path.slice("/api/internal/agent-api/".length) : null,
    connectorThread: () => ({}), agentApiBotScopes: () => new Set(), turnRoutineLineage: new Set(), turnSpeakerPrincipals: new Map(),
    agentApi: { call: async (caller: { confined?: true }, tool: string) => { asked.push([tool, caller.confined]); return { status: 200, body: {} }; } },
    cloudAgentInternalAction: () => null,
    readAndDraft: { refusesRoute: () => false },
    waitsBoot: { routes: async ({ path, res, json }: { path: string; res: unknown; json: (...answer: unknown[]) => void }) => path === "/api/internal/waits" ? json(res, 201, {}) : PASS },
    savedSteps: { journalRoutes: () => async () => PASS },
    requestSignIn: () => undefined,
    INTERNAL_ROUTES: routes,
    dispatchInternalRoutes,
  };
  const post = async (threadId: string, path: string, body: unknown) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: { authorization: `Bearer ${threadId}` }, method: "POST" });
    const reply: { status: number; body: string } = { status: 0, body: "" };
    const res = {
      headersSent: false, writableEnded: false,
      setHeader() {}, getHeader() { return undefined; }, once() { return this; }, on() { return this; },
      writeHead(status: number) { reply.status = status; this.headersSent = true; return this; },
      end(data?: string) { reply.body = data ?? ""; this.writableEnded = true; },
    };
    const url = new URL(`http://127.0.0.1${path}`);
    await createRunInternal(() => host)(req, res, url, url.pathname, "POST", {});
    return { status: reply.status, body: JSON.parse(reply.body) as Record<string, unknown> };
  };
  return { vault, deliveries, cards, asked, post };
}

/** Ada's API key, allowed Always for her bot, sent by Sagax to its site. */
function alwaysKey(vault: CredentialVault) {
  const item = vault.create(ADA, { kind: "apiKey", name: "Stripe key", apiKey: VALUE, domains: ["api.example.com"], injection: { mode: "bearer" } });
  return vault.grant(ADA, item.id, { botId: "bot-a", mode: "always" });
}

describe("secret routes follow the confinement of a turn a trigger started (#8327)", () => {
  it("refuses a confined turn on every route that releases or uses a secret, an Always grant included", async () => {
    const { vault, cards, post } = server();
    const item = alwaysKey(vault);
    for (const [path, body] of [
      ["/api/internal/credentials/secret", { name: "Stripe key", delivery: "ref" }],
      ["/api/internal/credentials/secret", { name: "Stripe key", delivery: "file" }],
      ["/api/internal/credentials/request", { name: "Stripe key" }],
      ["/api/internal/credentials/request", { domain: "unknown.example.com" }],
      ["/api/internal/credentials/http", { handle: vaultHandle(item.id), url: "https://api.example.com/v1/charges" }],
      ["/api/internal/request-credential", { label: "Stripe key", reason: "To bill.", delivery: "ref" }],
      ["/api/internal/openapi", { name: "openapi_charge", arguments: {} }],
    ] as const) {
      const refused = await post(MAIL_THREAD, path, body);
      expect(refused, path).toEqual({ status: 403, body: { error: BOTMAIL_CONFINED_SECRET_REFUSED, code: "botmail_confined" } });
    }
    expect(cards).toEqual([]);
    expect(vault.item(ADA, item.id)?.lastUsedAt).toBeUndefined();
  });

  it("keeps the person's own turn exactly as before: her Always grant gives the reference and the handle", async () => {
    const { vault, deliveries, cards, post } = server();
    const item = alwaysKey(vault);
    const given = await post(OWN_THREAD, "/api/internal/credentials/secret", { name: "Stripe key", delivery: "ref" });
    expect(given.status).toBe(200);
    const ref = given.body.secretRef as string;
    expect(ref).toMatch(/^secret-ref:[0-9a-f]{32}$/);
    expect(JSON.stringify(given)).not.toContain(VALUE);
    const redeemed = deliveries.redeem({ env: { TOKEN: ref } }, { botId: "bot-a", threadId: OWN_THREAD }, () => true, "test");
    expect(redeemed.ok && redeemed.value.env.TOKEN).toBe(VALUE);
    const login = await post(OWN_THREAD, "/api/internal/credentials/request", { name: "Stripe key" });
    expect(login).toMatchObject({ status: 200, body: { granted: [{ handle: vaultHandle(item.id), name: "Stripe key", sentBySagax: true }] } });
    expect(cards).toEqual([]);
  });

  it("refuses a guest's turn as before: no item of the owner by name, and a card for the guest's own vault", async () => {
    const { vault, cards, post } = server();
    alwaysKey(vault);
    const refused = await post(GUEST_THREAD, "/api/internal/credentials/secret", { name: "Stripe key", delivery: "ref" });
    expect(refused.status).toBe(200);
    expect(refused.body).toMatchObject({ isError: true });
    expect(refused.body.secretRef).toBeUndefined();
    expect(String(refused.body.text)).toContain("request_credential");
    const asked = await post(GUEST_THREAD, "/api/internal/credentials/request", { name: "Stripe key" });
    expect(asked).toEqual({ status: 201, body: { messageId: "m1" } });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ vault: { principalId: GUEST, name: "Stripe key" } });
  });
});

it("the agents' API is told that the turn that asks is confined, and serves it no agent of its own", async () => {
  const s = server();
  for (const threadId of [MAIL_THREAD, OWN_THREAD, GUEST_THREAD]) expect((await s.post(threadId, "/api/internal/agent-api/send_prompt", {})).status).toBe(200);
  expect(s.asked).toEqual([["send_prompt", true], ["send_prompt", undefined], ["send_prompt", true]]);
  expect(await s.post(MAIL_THREAD, "/api/internal/agent-api/create_agent", {})).toMatchObject({ status: 403, body: { code: "botmail_confined" } });
  expect(s.asked).toHaveLength(3);
});

it("a wait with a follow-up is refused to a confined turn, one that only tells is not", async () => {
  const s = server();
  const wait = (threadId: string, body: unknown) => s.post(threadId, "/api/internal/waits", body);
  expect(await wait(MAIL_THREAD, { kind: "time_reached", follow_up: "File it." })).toMatchObject({ status: 403, body: { code: "botmail_confined" } });
  expect((await wait(MAIL_THREAD, { kind: "time_reached" })).status).toBe(201);
  expect((await wait(OWN_THREAD, { kind: "time_reached", follow_up: "File it." })).status).toBe(201);
});
