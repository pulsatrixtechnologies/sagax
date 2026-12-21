// The events route on a real server: a member session reaches it, an event
// or a field outside the catalog is refused, and while the productInsights
// flag is off nothing is written (server/insights CAPTURE-PLAN, lot A3).
// The rows themselves are sealed at rest on a real server, so what this
// checks is the clear projection the store keeps for the purge, and that
// nothing else is readable: the row schema is tested in events-store.test.ts.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startOrgServer, type OrgServer } from "../testing/org-server-harness.ts";

const owner = { sub: "insights-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const member = { sub: "insights-member-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

describe.skipIf(process.platform === "win32")("POST /api/insights/events on a real server", () => {
  let org: OrgServer;
  let ownerAuth: { cookie: string };
  let memberAuth: { cookie: string };

  beforeAll(async () => {
    org = await startOrgServer({
      user: owner, directory: [owner, member], prefix: "insights-e2e-",
      env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key" },
      // an engine whose turn never ends by itself: only a stop ends it
      instances: {
        claude: {
          driver: "claudeAgent", access: "api", environment: { FAKE_CLAUDE_MODE: "hang" },
          config: { cli: fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url)), fullAuto: false, requireApiKey: true },
        },
      },
    });
    ownerAuth = await org.signIn(owner);
    memberAuth = await org.signIn(member);
  });

  afterAll(async () => {
    await org.close();
  });

  const monthFiles = (): string[] => {
    const dir = join(org.home, ".sagax", "events");
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((name) => /^\d{4}-\d{2}\.jsonl$/.test(name));
  };
  const lines = (): Array<Record<string, unknown>> =>
    monthFiles().flatMap((name) => readFileSync(join(org.home, ".sagax", "events", name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>));
  const rawText = (): string => monthFiles().map((name) => readFileSync(join(org.home, ".sagax", "events", name), "utf8")).join("\n");

  it("reports the flag through GET /api/config, so the client learns it without a page reload", async () => {
    // The client never reads the store directly: src/lib/insights.ts sends
    // events only after configureInsights sees features.productInsights in
    // the real GET /api/config answer. A flag the projection omits would
    // silence the client on a server that records.
    const before = await org.api("GET", "/api/config", memberAuth);
    expect(before.status).toBe(200);
    // off means "not on": the flag reads falsy until an admin turns it on
    expect((before.body as { features?: { productInsights?: unknown } }).features?.productInsights).not.toBe(true);
    const turned = await org.api("PUT", "/api/config", ownerAuth, { features: { productInsights: true } });
    expect(turned.status, JSON.stringify(turned.body)).toBe(200);
    const after = await org.api("GET", "/api/config", memberAuth);
    expect(after.status).toBe(200);
    expect((after.body as { features?: { productInsights?: unknown } }).features?.productInsights).toBe(true);
    // back off for the tests below: while it is on the store writes, and the
    // store is module state on the server (it does not follow an off write)
    const off = await org.api("PUT", "/api/config", ownerAuth, { features: { productInsights: false } });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
  });

  it("writes nothing while the flag is off, for a member session too", async () => {
    const off = await org.api("POST", "/api/insights/events", memberAuth, { events: [{ n: "feature.used", s: "web", d: { name: "settings" } }] });
    expect(off.status).toBe(200);
    // the directory appears (the sealed log registers it at boot); no month
    // file may exist: while the flag is off no row is ever written
    expect(monthFiles()).toHaveLength(0);
  });

  it("classifies unknown events and fields, keeping only the projection clear", async () => {
    const turned = await org.api("PUT", "/api/config", ownerAuth, { features: { productInsights: true } });
    expect(turned.status, JSON.stringify(turned.body)).toBe(200);
    const sent = await org.api("POST", "/api/insights/events", memberAuth, {
      events: [
        { n: "thread.opened", d: { name: "settings" } },
        { n: "feature.used", d: { name: "settings" }, threadId: "t1" },
        { n: "feature.used", d: { name: "secret-page-42" } },
        { n: "feature.used", s: "web", v: "0.8.214", d: { name: "voice" } },
      ],
    });
    expect(sent.status).toBe(200);
    const stored = lines();
    // one accepted event, the three refusals gone
    expect(stored).toHaveLength(1);
    // the row is sealed: only the projection (name and rounded time) is clear
    expect(typeof stored[0]!.sealed).toBe("string");
    const projection = stored[0]!.p as Array<Record<string, unknown>>;
    expect(projection).toHaveLength(1);
    expect(projection[0]!.n).toBe("feature.used");
    expect(Date.parse(String(projection[0]!.t)) % (5 * 60_000)).toBe(0);
    // nothing of the refused events, no session id and no cookie rides along
    for (const forbidden of ["thread.opened", "secret-page-42", "threadId", "settings", memberAuth.cookie.slice(0, 12)]) {
      expect(rawText()).not.toContain(forbidden);
    }
  });

  it("refuses a body over the route's 256 KiB ceiling", async () => {
    const huge = await org.api("POST", "/api/insights/events", memberAuth, { events: [{ n: "answer.copied" }], pad: "x".repeat(300 * 1024) });
    expect(huge.status).toBe(413);
  });

  it("refuses a malformed batch", async () => {
    const bad = await org.api("POST", "/api/insights/events", memberAuth, { events: [] });
    expect(bad.status).toBe(400);
    const wide = await org.api("POST", "/api/insights/events", memberAuth, { events: [{ n: "answer.copied" }], person: "p1" });
    expect(wide.status).toBe(400);
  });

  it("counts a stop of a running turn, and none of an idle bot", async () => {
    const turned = await org.api("PUT", "/api/config", ownerAuth, { features: { productInsights: true } });
    expect(turned.status, JSON.stringify(turned.body)).toBe(200);
    const model = { modelSelection: { instanceId: "claude", model: "fake-model" } };
    const bot = (await org.api("POST", "/api/bots", ownerAuth, { name: "Scout", ...model })).body.bot as { id: string; threadId: string };
    expect((await org.api("PATCH", `/api/bots/${bot.id}`, ownerAuth, model)).status).toBe(200);
    const busy = async () => ((await org.api("GET", "/api/bots", ownerAuth)).body.bots as Array<{ id: string; busy?: boolean }>).find((row) => row.id === bot.id)?.busy === true;
    const stop = async () => {
      const answer = await org.api("POST", `/api/bots/${bot.id}/interrupt`, ownerAuth, {});
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    };
    const stops = () => lines().filter((line) => (line.p as Array<{ n?: string }>)[0]?.n === "turn.stopped").length;
    const runAndStop = async () => {
      const sent = await org.api("POST", `/api/bots/${bot.id}/messages`, ownerAuth, { threadId: bot.threadId, sendId: randomUUID(), text: "Draft the harbor survey" });
      expect(sent.status, JSON.stringify(sent.body)).toBe(202);
      await expect.poll(busy, { timeout: 30_000 }).toBe(true);
      await stop();
      await expect.poll(busy, { timeout: 30_000 }).toBe(false);
    };

    // The count after each real stop also shows the idle stops before it:
    // a row they wrote would have landed long before this one.
    expect(await busy()).toBe(false);
    await stop();
    await runAndStop();
    await expect.poll(stops, { timeout: 30_000 }).toBe(1);
    await stop();
    await runAndStop();
    await expect.poll(stops, { timeout: 30_000 }).toBe(2);
    // the sealed rows leave nothing of the conversation in the clear
    for (const forbidden of [bot.threadId, "harbor"]) expect(rawText()).not.toContain(forbidden);
  }, 180_000);
});
