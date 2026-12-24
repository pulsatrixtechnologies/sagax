/** Invented answers of the server for the page of the message bar's rings
 * (#10385): the plan report, the limit report, who can serve, the last turn's
 * sizes and servers. The real components read them. */
import type { EngineLimit } from "../../shared/limit-reset";
import type { ContextBucketsInput } from "../components/dev-pods/context-breakdown";
import type { PlanRow, PlanWindow } from "../lib/plan-usage";

/** The context's levels (low to full), then the plan's (near, back, held), then what is not known, shared, or taken over,
 * and what a reading can be: one account's failed (unread), the whole report under way (reading) or failed (failed). */
export const STATES = ["low", "mid", "warn", "high", "full", "near", "back", "held", "new", "none", "multi", "relay", "unread", "reading", "failed"] as const;
export type MeterState = (typeof STATES)[number];

const H = 3_600_000;
export const NOW = Date.now();
/** Next Saturday, 9 PM, always ahead by a day at least. */
const saturday = (() => {
  const at = new Date(NOW);
  at.setHours(21, 0, 0, 0);
  do at.setDate(at.getDate() + 1); while (at.getDay() !== 6);
  return at.getTime();
})();
/** Later today or tomorrow, on the hour. */
const session = Math.ceil((NOW + 2 * H) / H) * H;

const iso = (at: number) => new Date(at).toISOString();
const window_ = (used: number | null, at: number): PlanWindow => ({
  available: used !== null, usedPercent: used, remainingPercent: used === null ? null : 100 - used, resetsAt: used === null ? null : iso(at), hours: 5,
});
const plan = (id: string, name: string, driver: string, label: string, fiveHour: number | null, weekly: number, weekAt = saturday): PlanRow => ({
  id, name, driver, plan: label, state: "windows", access: "subscription", instanceId: id, instanceIds: [id], message: null,
  fiveHour: window_(fiveHour, session), weekly: window_(weekly, weekAt), extra: [], models: [],
});

const ADA = (fiveHour: number, weekly: number) => [plan("claude", "ada@acme.example", "claude", "max", fiveHour, weekly)];
const MANY: PlanRow[] = [
  plan("claude", "ada@acme.example", "claude", "max", 62, 71),
  plan("claude-2", "ops@acme.example", "claude", "max", 38, 100),
  plan("codex", "ada@acme.example", "codex", "business", null, 55, saturday + 2 * 24 * H),
];
/** Two of the three accounts with no figure: one read failed, one provider gives none. */
const UNREAD: PlanRow[] = [
  MANY[0]!,
  { ...plan("claude-2", "ops@acme.example", "claude", "", null, 0), plan: null, state: "error", weekly: window_(null, 0), message: "x" },
  { ...plan("codex", "ada@acme.example", "codex", "business", null, 0), state: "no-windows", weekly: window_(null, 0) },
];
const PLANS: Record<MeterState, PlanRow[]> = {
  low: ADA(9, 21), mid: ADA(20, 44), warn: ADA(24, 47), high: ADA(29, 52), full: ADA(33, 55),
  near: ADA(38, 91), back: ADA(38, 100), held: ADA(96, 72),
  new: ADA(20, 44), none: [],
  multi: MANY,
  relay: [
    plan("claude", "ada@acme.example", "claude", "max", 38, 100),
    plan("claude-2", "ops@acme.example", "claude", "max", 12, 34),
    plan("codex", "ada@acme.example", "codex", "business", null, 55, saturday + 2 * 24 * H),
  ],
  unread: UNREAD, reading: MANY, failed: MANY,
};
const WINDOW = 200_000;
const TOKENS: Record<MeterState, number | null> = {
  low: 32_000, mid: 116_000, warn: 156_000, high: 184_000, full: 200_000, near: 62_000, back: 62_000, held: 62_000, new: null, none: null, multi: 116_000, relay: 116_000,
  unread: 116_000, reading: 116_000, failed: 116_000,
};

/** Sizes in bytes, as server/context/context-buckets.ts measures them; the messages fill the rest. */
function bucketsFor(tokens: number): ContextBucketsInput {
  const fixed = { prompt: 45_600, tools: 27_200, memory: 8_800, skills: 12_400, agents: 9_600 };
  const engine = 6_100;
  const rest = tokens - engine - (fixed.prompt + fixed.tools + fixed.agents) / 4;
  return { ...fixed, messages: Math.max(2, Math.round(rest / 2_100)), messageBytes: Math.round(rest * 4) };
}

export function usageReport(state: MeterState) {
  return { fetchedAt: iso(NOW), providers: PLANS[state].map((row) => row.state === "error"
    ? { ...row, ok: false, error: "x", failure: { kind: "timeout", seconds: 8 } } : { ...row, ok: true, error: null }) };
}
export function limitsOf(state: MeterState): EngineLimit[] {
  // a provider's refusal, with room left in the windows: the one case "Try again now" can end
  if (state === "held") return [{ engine: "claude", name: "Claude", driver: "claude", window: "5-hour", usedPercent: 96, resetsAt: session, blocked: true, held: true }];
  return PLANS[state].filter((row) => state !== "reading" && state !== "failed" && (row.weekly.usedPercent ?? 0) >= 90).map((row) => ({
    engine: row.id, name: row.driver === "codex" ? "Codex" : "Claude", driver: row.driver as EngineLimit["driver"], window: "weekly",
    usedPercent: row.weekly.usedPercent, resetsAt: saturday, blocked: row.weekly.usedPercent! >= 100,
  }));
}
export const servesOf = (state: MeterState) => PLANS[state].map((row) => row.id);
export function taskUsage(state: MeterState) {
  const tokens = TOKENS[state];
  // an engine that answers without ever giving its context's size
  if (state === "none") return { turns: 3, input: 40_000, output: 2_000, costUsd: null };
  return tokens === null ? undefined : { turns: 21, input: 940_000, output: 38_000, costUsd: null, context: { tokens, window: WINDOW, buckets: bucketsFor(tokens) } };
}
/** The MCP servers of the last turn, and the receipt of a compaction the person asked for. */
export const connectorsOf = (state: MeterState) => TOKENS[state] === null ? undefined
  : { at: NOW, connectors: ["Calendar", "Tickets", "Wiki"].map((name) => ({ name, source: "server" as const, state: "connected" as const })) };
export const compactedAtOf = (state: MeterState) => TOKENS[state] === null || state === "low" ? null : NOW - 13 * H - 20 * 60_000;
