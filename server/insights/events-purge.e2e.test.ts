// The 7-day purge of the insight rows on a real server whose content is
// sealed at rest (#10638): rows written through the route at two ages, then
// the purge the server runs by itself shortly after it starts.
//
// On a real server every event is appended as a block of its own (one row,
// one line: the at-rest migration gathers only the conversations' logs), so
// this is the path that exists today: the old rows leave the file, sealed
// text and clear time, and the fresh ones still stand. A block that holds
// rows of different ages is pinned in events-store.test.ts.
//
// The server's clock is moved by a file it reads (a preload), only while the
// old rows are written.
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer, type OrgServer } from "../testing/org-server-harness.ts";

const owner = { sub: "insights-purge-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const DAY_MS = 24 * 60 * 60_000;

describe.skipIf(process.platform === "win32")("the 7-day purge of insight rows on a real server", () => {
  let org: OrgServer | undefined;
  let clockDir = "";
  afterEach(async () => {
    await org?.close();
    org = undefined;
    if (clockDir) removeTempDir(clockDir);
  });

  it("drops the rows past 7 days and keeps the fresh ones, each sealed in its own block", async () => {
    clockDir = mkdtempSync(join(tmpdir(), "insights-purge-clock-"));
    const clockFile = join(clockDir, "ahead-ms");
    /** Moves the server's clock; resolves once the server reads the new value. */
    const setClock = async (aheadMs: number) => {
      writeFileSync(clockFile, String(aheadMs));
      await new Promise((resolve) => setTimeout(resolve, 300));
    };
    writeFileSync(clockFile, "0");
    const preload = join(clockDir, "clock.mjs");
    writeFileSync(preload, `import { readFileSync } from "node:fs";
const Real = Date;
// read at most every 100 ms: a start asks the time thousands of times
let kept = 0;
let readAt = -Infinity;
const ahead = () => {
  const at = Real.now();
  if (at - readAt < 100) return kept;
  readAt = at;
  try { kept = Number(readFileSync(${JSON.stringify(clockFile)}, "utf8")) || 0; } catch { kept = 0; }
  return kept;
};
class Moved extends Real {
  constructor(...args) { if (args.length === 0) super(Real.now() + ahead()); else super(...args); }
  static now() { return Real.now() + ahead(); }
}
globalThis.Date = Moved;
`);
    org = await startOrgServer({
      user: owner, directory: [owner], prefix: "insights-purge-e2e-",
      env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key", NODE_OPTIONS: `--import ${pathToFileURL(preload).href}` },
    });
    const server = org;
    const auth = await server.signIn(owner);
    expect((await server.api("PUT", "/api/config", auth, { features: { productInsights: true } })).status).toBe(200);

    const dir = join(server.home, ".sagax", "insights");
    type Line = { sb: string; n: number; sealed: string; p: Array<{ n: string; t: string }> };
    const lines = (): Line[] => !existsSync(dir) ? [] : readdirSync(dir).filter((name) => /^\d{4}-\d{2}\.jsonl$/.test(name))
      .flatMap((name) => readFileSync(join(dir, name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line));
    const rawText = (): string => !existsSync(dir) ? "" : readdirSync(dir).map((name) => readFileSync(join(dir, name), "utf8")).join("\n");
    const send = async (events: unknown[]) => {
      const sent = await server.api("POST", "/api/insights/events", auth, { events });
      expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    };

    // two rows 8 days ago, as the server's clock had it then
    await setClock(-8 * DAY_MS);
    await send([{ n: "answer.copied" }, { n: "feature.used", d: { name: "settings" } }]);
    await setClock(0);
    // and two rows now
    await send([{ n: "answer.copied" }, { n: "feature.used", d: { name: "voice" } }]);

    const before = lines();
    expect(before).toHaveLength(4);
    // each row is its own sealed block: one line, one row, its clear time beside it
    for (const line of before) {
      expect(typeof line.sealed).toBe("string");
      expect(line.n).toBe(1);
      expect(line.p).toHaveLength(1);
    }
    const age = (line: Line) => Date.now() - Date.parse(line.p[0]!.t);
    const old = before.filter((line) => age(line) > 7 * DAY_MS);
    const fresh = before.filter((line) => age(line) < DAY_MS);
    expect(old).toHaveLength(2);
    expect(fresh).toHaveLength(2);

    // the purge runs by itself a few seconds after a start
    await server.restart("SIGTERM");
    await expect.poll(() => lines().length, { timeout: 60_000, interval: 500 }).toBe(2);
    const after = lines();
    expect(after.map((line) => line.sb).sort()).toEqual(fresh.map((line) => line.sb).sort());
    expect(after.map((line) => line.sealed).sort()).toEqual(fresh.map((line) => line.sealed).sort());
    const text = rawText();
    for (const line of old) {
      expect(text).not.toContain(line.sb);
      expect(text).not.toContain(line.sealed.slice(0, 48));
      expect(text).not.toContain(line.p[0]!.t);
    }
  }, 240_000);
});
