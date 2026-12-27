import type { ServerResponse } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { bindProductInsightsEnabled, eventsFileFor } from "../insights/events-store.ts";
import { clearInsightsTokens, drawnLaunchInsightsToken, drawnSessionInsightsToken, sessionTokenFor } from "../insights/session-tokens.ts";
import { createInsightsEventRoutes, INSIGHT_EVENTS_PER_MINUTE } from "./insights-events.ts";
import type { RouteContext } from "./table.ts";
import { PASS } from "./table.ts";

const dirs: string[] = [];
function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "insights-route-"));
  dirs.push(dir);
  return dir;
}

const member: RequestAuth = {
  kind: "session",
  via: "cookie",
  scopes: ["client"],
  session: {
    id: "s-insights-1",
    label: "web",
    scopes: ["client"],
    createdAt: 0,
    expiresAt: 0,
    lastUsedAt: 0,
  } as never,
};

function harness(dataDir: string, auth: RequestAuth = member, now?: () => number) {
  const route = createInsightsEventRoutes({ dataDir, ...(now ? { now } : {}) });
  const sent: Array<{ status: number; body: unknown }> = [];
  const limits: Array<number | undefined> = [];
  const call = async (method: string, path: string, body?: unknown, as: RequestAuth = auth) => {
    const out = await route({
      req: { headers: { "content-type": "application/json" } } as RouteContext["req"],
      res: {} as ServerResponse,
      url: new URL(`http://local${path}`),
      path,
      method,
      auth: as,
      json: ((_res, status, payload) => { sent.push({ status, body: payload }); }) as RouteContext["json"],
      readBody: (async (_incoming: RouteContext["req"], limit?: number) => { limits.push(limit); return body; }) as RouteContext["readBody"],
    });
    return { out, sent: sent[sent.length - 1] };
  };
  return { call, limits };
}

const storedRows = (dir: string): Array<Record<string, unknown>> => {
  const file = join(dir, "insights");
  if (!existsSync(file)) return [];
  const month = readdirSync(file).find((name) => /^\d{4}-\d{2}\.jsonl$/.test(name));
  if (!month) return [];
  return readFileSync(join(file, month), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
};

afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDir(dir);
  bindProductInsightsEnabled(() => false);
  clearInsightsTokens();
});

describe("POST /api/insights/events", () => {
  it("writes a catalog event with the server's time and the session token", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const { call } = harness(dir);
    const { out, sent } = await call("POST", "/api/insights/events", {
      events: [{ n: "feature.used", s: "desktop", v: "0.8.214", d: { name: "settings" } }],
    });
    expect(out).not.toBe(PASS);
    expect(sent?.status).toBe(200);
    const rows = storedRows(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.n).toBe("feature.used");
    expect(rows[0]!.s).toBe("desktop");
    expect(rows[0]!.v).toBe("0.8.214");
    expect(rows[0]!.d).toEqual({ name: "settings" });
    // the time is the server's, floored to 5 minutes, never the client's
    expect(Date.parse(String(rows[0]!.t)) % (5 * 60_000)).toBe(0);
    // the token is the session's random one, and never in the answer
    expect(rows[0]!.x).toBe(sessionTokenFor("s-insights-1"));
    expect(JSON.stringify(sent?.body)).not.toContain(String(rows[0]!.x));
  });

  it("refuses an event name outside the catalog", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const { call } = harness(dir);
    await call("POST", "/api/insights/events", {
      events: [
        { n: "thread.opened", d: { name: "settings" } },
        // a name outside the catalog with no payload: the catalog name check
        // in the route is the only thing that refuses it (no field, no
        // payload to refuse on), so the test goes green without it
        { n: "thread.opened" },
        { n: "feature.used", d: { name: "voice" } },
      ],
    });
    const rows = storedRows(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.n).toBe("feature.used");
  });

  it("refuses a field outside the catalog, on the event and on the batch", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const { call } = harness(dir);
    // a person, a thread or a text on the event
    await call("POST", "/api/insights/events", {
      events: [
        { n: "feature.used", d: { name: "voice" }, threadId: "t1" },
        { n: "feature.used", d: { name: "voice" }, person: "p1" },
      ],
    });
    expect(storedRows(dir)).toHaveLength(0);
    // an envelope field outside the catalog: the whole batch is refused
    const refused = await call("POST", "/api/insights/events", { events: [], sessionId: "s1" });
    expect(refused.sent?.status).toBe(400);
    expect(storedRows(dir)).toHaveLength(0);
  });

  it("refuses a feature name outside the catalog and a payload on answer.copied", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const { call } = harness(dir);
    await call("POST", "/api/insights/events", {
      events: [
        { n: "feature.used", d: { name: "secret-page-42" } },
        { n: "answer.copied", d: { text: "hello" } },
        { n: "answer.copied" },
      ],
    });
    const rows = storedRows(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.n).toBe("answer.copied");
    expect(rows[0]!.d).toBeUndefined();
  });

  it("writes answer.shared and action.taken with the server's time and no payload", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const { call } = harness(dir);
    const { sent: answer } = await call("POST", "/api/insights/events", {
      events: [
        { n: "answer.shared", s: "web", v: "0.8.215" },
        { n: "action.taken" },
        // a payload on either is outside the catalog: never conversation text
        { n: "answer.shared", d: { text: "hello" } },
        { n: "action.taken", d: { kind: "delete" } },
      ],
    });
    expect(answer?.status).toBe(200);
    const rows = storedRows(dir);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.n)).toEqual(["answer.shared", "action.taken"]);
    expect(rows[0]!.s).toBe("web");
    expect(rows[0]!.v).toBe("0.8.215");
    for (const row of rows) {
      expect(row.d).toBeUndefined();
      expect(row.x).toBe(sessionTokenFor("s-insights-1"));
      expect(Date.parse(String(row.t)) % (5 * 60_000)).toBe(0);
    }
  });

  it("writes nothing of the new names while the flag is off", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => false);
    const { call } = harness(dir);
    const off = await call("POST", "/api/insights/events", {
      events: [{ n: "answer.shared" }, { n: "action.taken" }],
    });
    expect(off.sent?.status).toBe(200);
    expect(existsSync(join(dir, "insights"))).toBe(false);
  });

  it("draws no token while the flag is off", async () => {
    const dir = tempDataDir();
    clearInsightsTokens();
    bindProductInsightsEnabled(() => false);
    const { call } = harness(dir);
    const off = await call("POST", "/api/insights/events", {
      events: [{ n: "feature.used", s: "desktop", v: "0.8.215", d: { name: "settings" } }],
    });
    expect(off.sent?.status).toBe(200);
    expect(drawnSessionInsightsToken("s-insights-1")).toBeUndefined();
    expect(drawnLaunchInsightsToken()).toBeNull();
  });

  it("keeps an app version or dev, and drops any other word", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const { call } = harness(dir);
    await call("POST", "/api/insights/events", {
      events: [
        { n: "answer.copied", v: "not-a-version" },
        { n: "answer.copied", v: "dev" },
        { n: "feature.used", s: "desktop", v: "0.8.215", d: { name: "voice" } },
      ],
    });
    expect(storedRows(dir).map((row) => row.v)).toEqual(["dev", "0.8.215"]);
  });

  it("writes nothing while the flag is off, and answers the same", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => false);
    const { call } = harness(dir);
    const off = await call("POST", "/api/insights/events", {
      events: [{ n: "feature.used", d: { name: "settings" } }],
    });
    expect(off.sent?.status).toBe(200);
    expect(existsSync(join(dir, "insights"))).toBe(false);
    bindProductInsightsEnabled(() => true);
    const on = await call("POST", "/api/insights/events", {
      events: [{ n: "feature.used", d: { name: "settings" } }],
    });
    expect(JSON.stringify(on.sent?.body)).toBe(JSON.stringify(off.sent?.body));
    expect(storedRows(dir)).toHaveLength(1);
  });

  it("keeps the session token out of the disk except in the row's x", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const { call } = harness(dir);
    await call("POST", "/api/insights/events", {
      events: [{ n: "answer.copied" }],
    });
    const token = sessionTokenFor("s-insights-1");
    // the only file is the month file; no session-token store exists beside
    expect(readdirSync(dir)).toEqual(["insights"]);
    expect(existsSync(eventsFileFor(dir, new Date()))).toBe(true);
    // and the token itself appears only as the row's anonymous x
    const text = readFileSync(eventsFileFor(dir, new Date()), "utf8");
    expect(text.split(token)).toHaveLength(2);
    expect(text).not.toContain("s-insights-1");
  });

  it("caps the request body at its own 256 KiB ceiling", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const { call, limits } = harness(dir);
    await call("POST", "/api/insights/events", { events: [{ n: "answer.copied" }] });
    // the route reads its body under its own limit, never the shared send
    // ceiling: over 256 KiB the harness's readBody answers 413 before the
    // body is buffered (server/harness/http.ts).
    expect(limits).toEqual([256 * 1024]);
  });

  it("bounds the batch and answers PASS on other routes", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const { call } = harness(dir);
    const big = await call("POST", "/api/insights/events", { events: Array.from({ length: 51 }, () => ({ n: "answer.copied" })) });
    expect(big.sent?.status).toBe(400);
    const other = await call("GET", "/api/insights/events");
    expect(other.out).toBe(PASS);
  });

  it("refuses the events of a session past its minute's count, and counts again a minute later (#10638)", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    let clock = 1_000_000;
    const first = harness(dir, member, () => clock);
    const batch = (size: number) => ({ events: Array.from({ length: size }, () => ({ n: "answer.copied" })) });
    const full = INSIGHT_EVENTS_PER_MINUTE / 50;
    for (let sent = 0; sent < full; sent += 1) expect((await first.call("POST", "/api/insights/events", batch(50))).sent).toEqual({ status: 200, body: { ok: true } });
    expect(storedRows(dir)).toHaveLength(INSIGHT_EVENTS_PER_MINUTE);
    // one more event that minute: refused whole, nothing of it written
    clock += 59_000;
    expect((await first.call("POST", "/api/insights/events", batch(1))).sent).toEqual({ status: 429, body: { error: "too many events, try again in a minute", code: "insights_rate" } });
    expect(storedRows(dir)).toHaveLength(INSIGHT_EVENTS_PER_MINUTE);
    // a minute after its first event the session sends again
    clock += 1_000;
    expect((await first.call("POST", "/api/insights/events", batch(1))).sent?.status).toBe(200);
    expect(storedRows(dir)).toHaveLength(INSIGHT_EVENTS_PER_MINUTE + 1);
  });

  it("counts each session on its own, and nothing while the flag is off (#10638)", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const clock = () => 5_000_000;
    const route = harness(dir, member, clock);
    const other = { ...member, session: { ...(member as { session: object }).session, id: "s-insights-2" } } as RequestAuth;
    const batch = { events: Array.from({ length: 50 }, () => ({ n: "answer.copied" })) };
    for (let sent = 0; sent < INSIGHT_EVENTS_PER_MINUTE / 50; sent += 1) await route.call("POST", "/api/insights/events", batch);
    expect((await route.call("POST", "/api/insights/events", batch)).sent?.status).toBe(429);
    // another session, on the same server, still sends
    expect((await route.call("POST", "/api/insights/events", batch, other)).sent?.status).toBe(200);
    expect(storedRows(dir)).toHaveLength(INSIGHT_EVENTS_PER_MINUTE + 50);
    // a refused event counts too: a batch of events outside the catalog still uses the minute
    const refused = harness(tempDataDir(), member, clock);
    for (let sent = 0; sent < INSIGHT_EVENTS_PER_MINUTE / 50; sent += 1) await refused.call("POST", "/api/insights/events", { events: Array.from({ length: 50 }, () => ({ n: "not.in.catalog" })) });
    expect((await refused.call("POST", "/api/insights/events", { events: [{ n: "answer.copied" }] })).sent?.status).toBe(429);
    // off: answered the same as ever, never counted, never refused
    bindProductInsightsEnabled(() => false);
    const off = harness(tempDataDir(), member, clock);
    for (let sent = 0; sent < INSIGHT_EVENTS_PER_MINUTE / 50 + 2; sent += 1) expect((await off.call("POST", "/api/insights/events", batch)).sent).toEqual({ status: 200, body: { ok: true } });
  });

  it("gives two sessions of one person unlinkable tokens", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const first = harness(dir);
    const otherAuth = { ...member, session: { ...(member.session as object), id: "s-insights-2" } } as RequestAuth;
    const second = harness(dir, otherAuth);
    await first.call("POST", "/api/insights/events", { events: [{ n: "answer.copied" }] });
    await second.call("POST", "/api/insights/events", { events: [{ n: "answer.copied" }] });
    const rows = storedRows(dir);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.x).not.toBe(rows[1]!.x);
    expect(String(rows[0]!.x)).toBe(sessionTokenFor("s-insights-1"));
    expect(String(rows[1]!.x)).toBe(sessionTokenFor("s-insights-2"));
  });
});