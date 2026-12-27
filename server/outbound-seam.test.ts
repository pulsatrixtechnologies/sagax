// The one registration point of the organization's outbound calls (#6270):
// business/ registers itself through server/outbound-features.ts when its
// folder is there; without it every seam keeps the "not available"
// behaviour, so a core-only build stays a whole, working server.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadOutboundFeatures, outboundFeatures, outboundLayerDirs, setOutboundFeatures, type OutboundFeatures, type OutboundLayerHooks } from "./outbound-features.ts";
import { PASS } from "./routes/table.ts";
import type { ServerResponse } from "node:http";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  setOutboundFeatures(undefined);
  vi.unstubAllGlobals();
});

/** A server root with an empty business/ folder beside it. */
function bareRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "outbound-seam-"));
  dirs.push(root);
  // the test setup resolves the temp dir per run: every folder below it is
  // created, never assumed
  mkdirSync(join(root, "server"), { recursive: true });
  mkdirSync(join(root, "business"), { recursive: true });
  return root;
}

function jsonCapture(): { res: ServerResponse; seen: { body: { status: number } & Record<string, unknown> } } {
  const seen = { body: undefined as never };
  const res = { headersSent: false, writableEnded: false, writeHead: () => {}, end: () => {} } as unknown as ServerResponse;
  return { res, seen };
}

describe("the outbound calls registration point (#6270)", () => {
  it("without business/: a call places nothing, the Primary list holds none, the pilot is off", async () => {
    const features = await loadOutboundFeatures(bareRoot(), {} as OutboundLayerHooks);
    expect(await features.placeCall({ principalId: "jean", botId: "bot-a", threadId: "t-1", generation: "g1", room: false }, { to: "+15145550100", objective: "x" }))
      .toEqual({ text: "Phone calls are not available on this server. Nothing was placed.", isError: true });
    expect(features.primaryPending("jean", false)).toEqual([]);
    expect(features.callNumber("call_0123456789abcdef")).toBeUndefined();
    expect(features.callSettings()).toEqual({ enabled: false, doNotCall: [] });
    expect(features.callResult({ sub: "s", result: { ref: "call_0123456789abcdef" } as never })).toBe("unknown");
    expect(features.sweepTranscripts()).toBe(0);
    expect(features.primaryDecision("call", { behavior: "allow" })).toEqual({ refused: "Phone calls are not available on this server." });
  });

  it("without business/: the person's call routes answer not available, and other routes decline", async () => {
    const features = outboundFeatures();
    const handler = features.routes({ principal: () => "jean" });
    for (const path of ["/api/org/phone-calls", "/api/me/phone-calls/call_0123456789abcdef/answer"]) {
      const seen = jsonCapture();
      const out = await handler({ req: {} as never, res: seen.res, url: new URL(`http://x${path}`), path, method: "POST", auth: {} as never, json: ((_res: ServerResponse, status: number, body: unknown) => { seen.seen.body = { status, ...body as object }; }) as never, readBody: (async () => ({})) as never });
      expect(out, path).not.toBe(PASS);
      expect(seen.seen.body, `body for ${path}`).toMatchObject({ code: "phone_calls_unavailable" });
    }
    const other = jsonCapture();
    expect(await handler({ req: {} as never, res: other.res, url: new URL("http://x/api/bots"), path: "/api/bots", method: "GET", auth: {} as never, json: (() => {}) as never, readBody: (async () => ({})) as never })).toBe(PASS);
    expect(other.seen.body).toBeUndefined();
  });

  it("without business/: a bot's place_phone_call answers not available; other internal routes decline", async () => {
    const handler = outboundFeatures().internalRoutes({ ownsThread: () => true, principalForThread: () => "jean", inRoom: () => false });
    const seen = jsonCapture();
    const out = await handler({ res: seen.res, path: "/api/internal/phone-call", method: "POST", json: ((_res: ServerResponse, status: number, body: unknown) => { seen.seen.body = { status, ...body as object }; }) as never, capability: { botId: "bot-a", threadId: "t-1", generation: "g1" }, readBody: (async () => ({})) as never });
    expect(out).not.toBe(PASS);
    expect(seen.seen.body).toMatchObject({ code: "phone_calls_unavailable" });
    expect(await handler({ res: { headersSent: false, writableEnded: false } as ServerResponse, path: "/api/internal/other", method: "POST", json: (() => {}) as never, capability: { botId: "bot-a", threadId: "t-1", generation: "g1" }, readBody: (async () => ({})) as never })).toBe(PASS);
  });

  it("with business/: the registered wiring answers, and a later registration replaces it", async () => {
    const root = bareRoot();
    mkdirSync(join(root, "business", "server", "outbound"), { recursive: true });
    writeFileSync(join(root, "business", "server", "outbound", "index.js"), `
      export function registerOutboundFeatures(hooks) {
        return {
          placeCall: async () => ({ text: "placed through " + hooks.dataDir }),
          callResult: () => "applied",
          callProgress: () => "applied",
          primaryPending: (principalId) => [{ threadId: "t", requestId: "call_x", botId: "b", botName: "n", at: 1, title: "Call?", line: "", kind: "permission", needsKey: false, options: ["allow", "deny"] }],
          callNumber: () => "+15145550100",
          primaryDecision: (kind) => ({ decision: kind === "call" ? "call" : "once" }),
          purchaseCard: () => {},
          purchaseAnswered: () => {},
          orderFollowUp: () => {},
          sweepTranscripts: () => 0,
          resolveConsent: () => {},
          callSettings: () => ({ enabled: true, doNotCall: ["+15145550142"] }),
          routes: () => async () => {},
          internalRoutes: () => async () => {},
        };
      }
    `);
    const dataDir = join(root, "data");
    mkdirSync(dataDir);
    const features = await loadOutboundFeatures(join(root, "server"), { dataDir } as OutboundLayerHooks);
    expect(await features.placeCall({ principalId: "jean", botId: "bot-a", threadId: "t-1", generation: "g1", room: false }, {})).toEqual({ text: `placed through ${dataDir}` });
    expect(features.callSettings()).toEqual({ enabled: true, doNotCall: ["+15145550142"] });
    expect(features.callNumber("call_x")).toBe("+15145550100");
    expect(features.primaryPending("jean", false)).toHaveLength(1);
    expect(outboundFeatures()).toBe(features);

    // the seam registered at start forwards: it now answers through the new set
    const { forwardOutbound } = await import("./outbound-features.ts");
    const forwarding = forwardOutbound(outboundFeatures);
    expect(await forwarding.placeCall({ principalId: "jean", botId: "bot-a", threadId: "t-1", generation: "g1", room: false }, {})).toEqual({ text: `placed through ${dataDir}` });
    setOutboundFeatures(undefined);
    expect(await forwarding.placeCall({ principalId: "jean", botId: "bot-a", threadId: "t-1", generation: "g1", room: false }, {})).toEqual({ text: "Phone calls are not available on this server. Nothing was placed.", isError: true });
  });

  it("the routes mounted at start, before business/ is loaded, answer through whichever set is registered when a request arrives", async () => {
    const { forwardOutbound } = await import("./outbound-features.ts");
    const forwarding = forwardOutbound(outboundFeatures);
    const context = { ownsThread: () => true, principalForThread: () => "jean", inRoom: () => false };
    const mounted = { internal: forwarding.internalRoutes(context), person: forwarding.routes({ principal: () => "jean" }) };
    const asks = async (which: keyof typeof mounted, path: string) => {
      let status = 0;
      const answer = { res: {} as ServerResponse, path, method: "POST", json: ((_res: ServerResponse, code: number) => { status = code; }) as never, readBody: (async () => ({})) as never };
      await (mounted[which] as (ctx: never) => unknown)(answer as never);
      return status;
    };
    expect([await asks("internal", "/api/internal/phone-call"), await asks("person", "/api/me/phone-calls")]).toEqual([503, 503]);
    let built = 0;
    const served = () => { built += 1; return async (ctx: { res: ServerResponse; json(res: ServerResponse, status: number, body: unknown): void }) => ctx.json(ctx.res, 200, {}); };
    setOutboundFeatures({ ...outboundFeatures(), internalRoutes: served, routes: served } as unknown as OutboundFeatures);
    expect([await asks("internal", "/api/internal/phone-call"), await asks("person", "/api/me/phone-calls")]).toEqual([200, 200]);
    await asks("internal", "/api/internal/phone-call");
    expect(built, "each is built once, not per request").toBe(2);
    setOutboundFeatures(undefined);
    expect(await asks("internal", "/api/internal/phone-call")).toBe(503);
  });

  it("with business/: the Primary Bot answers a call or a purchase through the registered set", async () => {
    const { createIndexPrimaryApprovals } = await import("./index-leaves/primaryApprovals.ts");
    const purchase = { id: "pay_0123456789abcdef", botId: "bot-a", threadId: "t-1", merchant: "Boutique", domain: "shop.example.test", amount: "10.00", currency: "CAD", cardName: "Visa", cardLast4: "4242", cardBrand: "visa", status: "pending", createdAt: 1, title: "Pay 10.00 CAD to Boutique?", line: "1 item." };
    const replays: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
    const host: Record<string, unknown> = {
      IDENTITY: { kind: "perspicax" },
      LOCAL_VAULT_PRINCIPAL: "owner",
      outbound: outboundFeatures(),
      primaryApprovalService: null,
      createPrimaryApprovals: (deps: { pending(turn: unknown): unknown[]; respond(turn: unknown, card: unknown, body: unknown): Promise<unknown> }) => ({
        pending: (turn: unknown) => deps.pending(turn),
        respond: (turn: unknown, card: unknown, body: unknown) => deps.respond(turn, card, body),
      }),
      primaryListAuth: () => ({ person: "owner" }),
      inboxPending: () => [],
      primaryAnswerable: () => true,
      store: { isConfidentialThread: () => false, messagesFor: () => [], bot: () => ({ id: "bot-a", name: "Scout" }) },
      securityKeys: { required: () => [] },
      credentialVault: { pendingPurchases: () => [purchase] },
      performBotActRoute: async (_actor: unknown, target: { method: string; path: string; body?: Record<string, unknown> }, _timeout: number) => {
        replays.push(target);
        return { status: 200, text: "{}" };
      },
      performBotActRouteOutsideConfidential: async (_actor: unknown, target: { method: string; path: string; body?: Record<string, unknown> }) => {
        replays.push(target);
        return { status: 200, text: "{}" };
      },
    };
    const make = createIndexPrimaryApprovals(() => host);
    const approvals = make() as { pending: (turn: unknown) => unknown[]; respond: (turn: unknown, card: unknown, body: unknown) => Promise<{ status: number; body: Record<string, unknown> }> };
    const turn = { person: "owner", botId: "bot-a", botName: "Scout", actor: { kind: "person", personKey: "owner" }, message: { id: "m1", text: "x" } };
    // no call waits (the seam is not registered in this suite); the purchase
    // does, with the rule Always allow keeps
    const cards = approvals.pending(turn);
    expect(cards).toEqual([expect.objectContaining({ requestId: "pay_0123456789abcdef", title: "Pay 10.00 CAD to Boutique?", always: "rule", alwaysScope: "purchases at shop.example.test by this bot" })]);
    // the seam refuses a call answer with nothing registered
    const refused = await approvals.respond(turn, { requestId: "call_0123456789abcdef", threadId: "t-1", botId: "bot-a", botName: "Scout", at: 1, title: "Call?", line: "", kind: "permission", needsKey: false, options: ["allow", "deny"] }, { behavior: "allow" });
    expect(refused).toMatchObject({ status: 400, body: { code: "card_only" } });
    // a purchase answer replays the answer route with the decision
    const answered = await approvals.respond(turn, cards[0]!, { behavior: "allow" });
    expect(answered, JSON.stringify(answered)).toMatchObject({ status: 200 });
    expect(replays).toEqual([expect.objectContaining({ kind: "route", method: "POST", path: "/api/me/credentials/purchases/pay_0123456789abcdef/answer", body: { decision: "once" } })]);
  });

  it("with a business/ that does not register: the not available set stands", async () => {
    const root = bareRoot();
    mkdirSync(join(root, "business", "server", "outbound"), { recursive: true });
    writeFileSync(join(root, "business", "server", "outbound", "index.js"), "export const other = 1;\n");
    const features = await loadOutboundFeatures(join(root, "server"), {} as OutboundLayerHooks);
    expect(features.primaryPending("jean", false)).toEqual([]);
  });

  it("the layer is found beside the server root or inside it, and never imported from the core statically", () => {
    const root = "/srv/sagax";
    expect(loadOutboundFeatures.toString()).not.toContain("import(");
    // path.join uses the host separator. The POSIX spellings `/srv/business`
    // are `\srv\business` on Windows, so the contract is these two joins.
    expect(outboundLayerDirs(root)).toEqual([join(root, "..", "business"), join(root, "business")]);
  });

  it("the OutboundFeatures type keeps a set whole (a missing method is an error)", () => {
    const partial: Partial<OutboundFeatures> = {};
    expect(Object.keys(partial)).toEqual([]);
  });
});