import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import { eventsFileFor } from "./events-store.ts";
import { readInsights } from "./read.ts";

const now = Date.parse("2026-03-02T00:00:00Z");
const cutoff = now - 7 * 86_400_000;
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) removeTempDir(dir); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "insights-read-"));
  dirs.push(dir);
  function write(at: number, rows: object[]) {
    const file = eventsFileFor(dir, new Date(at));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, ["{", ...rows.map(row => JSON.stringify({ t: new Date(at).toISOString(), ...row }))].join("\n"));
  }
  return { dir, write };
}

const used = { n: "feature.used", d: { name: "voice" }, b: "demo", k: "engine-a", m: "model-b", v: "1.2.3", s: "phone" };
const sessions = ["a", "b", "c", "d", "d"].map(x => ({ ...used, x }));

it("counts events across months but thresholds distinct sessions per event and value", async () => {
  const { dir, write } = fixture();
  write(cutoff, [...sessions, { ...used, x: "old", t: new Date(cutoff - 300_000).toISOString() }]);
  write(now, [
    { ...used, x: "e" }, { ...used, x: "f", t: new Date(now + 300_000).toISOString() },
    { ...used, x: "g", userId: "private" }, { x: "a", n: "unknown" },
    { x: "a", n: "answer.copied", d: { name: "settings" } },
    { x: "a", n: "feature.used", d: { name: "private" } },
  ]);
  const small = "fewer than 5";
  for (const [group, key] of [["feature", "voice"], ["bot", "demo"], ["engine", "engine-a"], ["model", "model-b"], ["version", "1.2.3"], ["surface", "phone"]] as const) {
    expect(await readInsights(dir, group, now)).toEqual([{ key, event: used.n, count: 6 }]);
  }
  expect(await readInsights(dir, "day", now)).toEqual([
    { key: "2026-02-23", event: used.n, count: small },
    { key: "2026-03-02", event: used.n, count: small },
    { key: "2026-03-02", event: "answer.copied", count: small },
  ]);
});

it("counts a shared answer and a taken action under the five-session threshold, never per bot", async () => {
  const { dir, write } = fixture();
  write(now, [
    ...Array.from("abcdef", x => ({ n: "answer.shared", b: "demo", x })),
    ...Array.from("abc", x => ({ n: "action.taken", b: "demo", x })),
  ]);
  expect(await readInsights(dir, "bot", now)).toEqual([]);
  expect(await readInsights(dir, "product", now)).toEqual([
    { key: "product", event: "answer.shared", count: 6 },
    { key: "product", event: "action.taken", count: "fewer than 5" },
  ]);
});

it("keeps friction in product totals even when one bot spans five sessions", async () => {
  const { dir, write } = fixture();
  const events = ["turn.stopped", "turn.regenerated", "message.edited", "approval.expired"];
  write(now, events.flatMap(n => Array.from("abcde", x => ({ n, b: "demo", x }))));
  expect(await readInsights(dir, "bot", now)).toEqual([]);
  expect(await readInsights(dir, "product", now)).toEqual(events.map(event => ({ key: "product", event, count: 5 })));
});
