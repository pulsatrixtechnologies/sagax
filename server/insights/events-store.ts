// The product insights event store: anonymous product-usage events, one
// line each, month by month under <data>/insights/ (deliberately outside
// usage/, which is the billing record and carries the person). A row says
// what the PRODUCT did, never who: no person, no thread, no message text,
// no exact time (server/insights CAPTURE-PLAN C1/C2). The row shape is
// {n, t, b, k, m, v, s, x, d} and nothing else: a field outside this
// catalog is refused by the code, not by convention. Raw rows are kept 7
// days (P3), purged by atomic rewrite. A sealed block that holds rows of
// different ages (the at-rest migration gathers rows into blocks) is
// written again without its old rows: their sealed text and their clear
// time leave the file with them, not when the newest row turns 7 days old.
//
// Sealed at rest like the decision log (server/encryption/content-at-rest.ts):
// registerSealedLog + prepareLogAppend, with the clear projection reduced to the
// event name and the (rounded) time, which is all the purge filters on.
//
// Off unless explicitly enabled (the productInsights feature flag,
// server/config-features.ts): while it is off nothing is captured, nothing
// is written and no file is created.
import { readFileSync, readdirSync, unlinkSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DATA_DIR, loadConfig } from "../config.ts";
import { productInsightsEnabled } from "../config-features.ts";
import { appendLog, logContext, LogReader, registerSealedLog, sealingKey, prepareLogAppend, withLogFileLock } from "../encryption/content-at-rest.ts";
import { BLOCK_ID_CHARS, BLOCK_PREFIX, PLACEHOLDER_LENGTH, sealBlock } from "../encryption/content-file-crypto.ts";
import { WORKSPACE_OWNER } from "../encryption/content-keys.ts";
import { writeFileAtomic } from "../atomic.ts";
import { monthKey } from "../usage/usage-ledger.ts";
import type { Notification } from "../../shared/notification.ts";

const DIR = "insights";
/** The month files' earlier folder: its rows are still purged. */
const PREVIOUS_DIR = "events";
const MONTH_FILE = /^(\d{4})-(\d{2})\.jsonl$/;
/** The suffix of a month file's atomic-rewrite temporary: a purge stopped
 * before its rename leaves one of these beside the file it rewrites. */
const TEMP_SUFFIX = ".tmp";
/** Raw rows are deleted after 7 days (P3, C2). */
export const INSIGHT_RETENTION_DAYS = 7;
const DAY_MS = 24 * 60 * 60_000;
/** Times are floored to 5 minutes before they are stored. Flooring only
 * puts the instant on a 5-minute edge: it does not keep a row from lining
 * up with a billing row in the same window. */
const ROUND_MS = 5 * 60_000;
/** The device surfaces a row may name (an enumeration, never a device id). */
const SURFACES = new Set(["desktop", "phone", "watch", "web", "voice", "room", "routine", "app"]);
const NAME_MAX = 64;
const LABEL_MAX = 128;
const PAYLOAD_KEYS_MAX = 12;
const PAYLOAD_BYTES_MAX = 512;

/** One event row: the name from the catalog, the time floored to 5 minutes,
 * the bot, engine, model, app version and surface it concerns, the session
 * token (random, never an identity, P2) and a small catalog payload. */
export interface InsightEventRow {
  n: string;
  t: string;
  b?: string;
  k?: string;
  m?: string;
  v?: string;
  s?: string;
  x: string;
  d?: Record<string, string | number | boolean>;
}

/** The keys a row may carry. Anything else (a person, a thread, a text, an
 * exact time) is refused here, in code, for every writer and reader. */
const ROW_KEYS = new Set(["n", "t", "b", "k", "m", "v", "s", "x", "d"]);

const label = (value: unknown): string | null =>
  typeof value === "string" && value !== "" && value.length <= LABEL_MAX ? value : null;

const payloadOf = (value: unknown): Record<string, string | number | boolean> | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > PAYLOAD_KEYS_MAX) return null;
  const out: Record<string, string | number | boolean> = {};
  for (const [key, item] of entries) {
    if (key.length > LABEL_MAX) return null;
    if (typeof item === "string") {
      if (item.length > PAYLOAD_BYTES_MAX) return null;
      out[key] = item;
    } else if (typeof item === "number" && Number.isFinite(item)) out[key] = item;
    else if (typeof item === "boolean") out[key] = item;
    else return null;
  }
  return out;
};

const atFiveMinuteEdge = (value: string): boolean => {
  const time = Date.parse(value);
  return Number.isFinite(time) && time % ROUND_MS === 0;
};

/** The row `value` as a valid event row, or null: not an object, a field
 * outside the catalog (C1), a time off the 5-minute edge, a surface outside
 * the enumeration, or an oversized payload. */
export function parseInsightEventRow(value: unknown): InsightEventRow | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!ROW_KEYS.has(key)) return null;
  const n = label(record.n);
  if (n === null || n.length > NAME_MAX) return null;
  const x = label(record.x);
  if (x === null) return null;
  if (typeof record.t !== "string" || !atFiveMinuteEdge(record.t)) return null;
  const out: InsightEventRow = { n: n.slice(0, NAME_MAX), t: record.t, x };
  for (const key of ["b", "k", "m", "v"] as const) {
    const item = record[key] === undefined ? null : label(record[key]);
    if (record[key] !== undefined && item === null) return null;
    if (item !== null) out[key] = item;
  }
  if (record.s !== undefined) {
    if (typeof record.s !== "string" || !SURFACES.has(record.s)) return null;
    out.s = record.s;
  }
  if (record.d !== undefined) {
    const payload = payloadOf(record.d);
    if (payload === null) return null;
    out.d = payload;
  }
  return out;
}

/** An instant as the time a row stores: ISO, floored to 5 minutes. */
export function insightTimeOf(at: Date): string {
  return new Date(Math.floor(at.getTime() / ROUND_MS) * ROUND_MS).toISOString();
}

/** What a sealed row keeps in the clear: the event name and the (rounded) time. */
const clearFields = (record: Record<string, unknown>): Record<string, unknown> => ({ n: record.n, t: record.t });

/** whose key the rows take (the workspace: no thread, no person), and the
 * clear projection the purge filters on: the event name and the day. */
registerSealedLog({
  id: "insights",
  dir: join(DATA_DIR, DIR),
  scope: () => ({ owner: WORKSPACE_OWNER }),
  projection: clearFields,
});

/** The productInsights flag (server/config-features.ts), read from the stored
 * config on every call: a Settings save invalidates the config cache, so an
 * admin's write applies at once. Off unless explicitly enabled, so nothing
 * is written until then. */
let insightsEnabled: () => boolean = () => {
  try {
    return productInsightsEnabled(loadConfig());
  } catch {
    return false;
  }
};

/** Test seam: the store never has to read a real config file. */
export function bindProductInsightsEnabled(check: () => boolean): void {
  insightsEnabled = check;
}

/** Whether a product event is noted right now. Callers that would draw a
 * session token read this first: while it is off, nothing is noted and no
 * token is kept. */
export function insightsCaptureEnabled(): boolean {
  return insightsEnabled();
}

export function eventsFileFor(dataDir: string, at: Date): string {
  return join(dataDir, DIR, `${monthKey(at)}.jsonl`);
}

/** Append one event row. The time is floored to 5 minutes here (a caller
 * passes the real instant, the row never keeps it); a row with a field
 * outside the catalog is refused (C1). Returns whether the row reached
 * disk; while the flag is off it is always false and nothing is created. */
export async function appendInsightEvent(dataDir: string, value: unknown): Promise<boolean> {
  if (!insightsEnabled()) return false;
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!record) return false;
  const at = typeof record.t === "string" ? Date.parse(record.t) : NaN;
  const row = parseInsightEventRow({
    ...record,
    t: Number.isFinite(at) ? insightTimeOf(new Date(at)) : record.t,
  });
  if (!row) return false;
  const file = eventsFileFor(dataDir, new Date(row.t));
  try {
    await mkdir(join(dataDir, DIR), { recursive: true, mode: 0o700 });
    const sealed = prepareLogAppend(file, [row as unknown as Record<string, unknown>]);
    if (!sealed) return false;
    if (sealed?.length) await appendLog(file, sealed.join("\n") + "\n", { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

/** The time a row shows in the clear. A sealed row comes back as its
 * projection `{n, t}` only: the token stays sealed, and age does not need it. */
function clearEventTime(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const time = (value as { t?: unknown }).t;
  return typeof time === "string" ? time : null;
}

/** The clear time of each line of one month file (sealed blocks included).
 * A sealed row whose projection already carries a time is not opened.
 * Null on a file that does not read. */
function readMonthRows(file: string): { times: (string | null)[]; raw: string[] } | null {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const raw = text.split("\n");
  // true for a projection that already has a time: the row is not opened
  const reader = new LogReader(file, (projection) => typeof projection.t === "string");
  const times: (string | null)[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    // a blank line keeps its slot: times[index] must stay the time of raw[index]
    if (!raw[index]) {
      times.push(null);
      continue;
    }
    try {
      times.push(clearEventTime(reader.at(raw, index)));
    } catch {
      times.push(null);
    }
  }
  return { times, raw };
}

/** The index of the last line of the sealed block that starts at line
 * `index`: a block of n rows is n lines, n - 1 placeholders then the line
 * that holds the sealed text and the clear fields of them all. `index`
 * itself for a plain line, a block of one row, and a placeholder whose block
 * does not end in the file. */
function blockEnd(raw: readonly string[], index: number): number {
  const first = raw[index]!;
  if (!first.startsWith(BLOCK_PREFIX) || first.length !== PLACEHOLDER_LENGTH) return index;
  const sameBlock = (line: string): boolean => line.startsWith(BLOCK_PREFIX) && line.startsWith(first.slice(BLOCK_PREFIX.length, BLOCK_PREFIX.length + BLOCK_ID_CHARS), BLOCK_PREFIX.length);
  let end = index + 1;
  while (end < raw.length && raw[end]!.length === PLACEHOLDER_LENGTH && sameBlock(raw[end]!)) end += 1;
  return end < raw.length && sameBlock(raw[end]!) ? end : index;
}

/** The rows `keep` of one sealed block as a block of their own, under the
 * workspace's key: nothing of the block's other rows is in it. Null when the
 * block does not open here (its key is locked on this launch, or was
 * destroyed) or no key seals now: the caller keeps the block whole, and a
 * later pass tries again. A sealed row is never written back plain. */
function sealedAgain(file: string, raw: readonly string[], keep: readonly number[], reader: LogReader): string[] | null {
  try {
    const key = sealingKey({ owner: WORKSPACE_OWNER });
    if (!key) return null;
    const lines = keep.map((index) => reader.raw(raw, index));
    if (!lines.every((line): line is string => typeof line === "string")) return null;
    return sealBlock(key, logContext(file), lines, lines.map((line) => clearFields(JSON.parse(line) as Record<string, unknown>)));
  } catch {
    return null;
  }
}

/** Delete the raw rows older than 7 days (P3), by atomic rewrite of each
 * month file that has any, one file at a time under its lock. Resolves to
 * the number of rows removed. */
export async function purgeInsightEvents(dataDir: string, now: Date = new Date()): Promise<number> {
  const cutoff = now.getTime() - INSIGHT_RETENTION_DAYS * DAY_MS;
  let removed = 0;
  for (const folder of [DIR, PREVIOUS_DIR]) removed += await purgeFolder(join(dataDir, folder), cutoff);
  return removed;
}

async function purgeFolder(folder: string, cutoff: number): Promise<number> {
  let dir: string[];
  try {
    dir = readdirSync(folder);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of dir.sort()) {
    const file = join(folder, name);
    // a stopped purge leaves a temporary sibling of the rewrite; it is not a
    // month file, so nothing reads it, and its rows would outlive the week:
    // remove it here so nothing of the insight rows stays past 7 days
    if (!MONTH_FILE.test(name)) {
      if (name.endsWith(TEMP_SUFFIX)) {
        try {
          unlinkSync(file);
        } catch {
          /* best-effort cleanup */
        }
      }
      continue;
    }
    await withLogFileLock(file, async () => {
      const month = readMonthRows(file);
      if (!month) return;
      const { times, raw } = month;
      const old = (index: number): boolean => {
        const at = Date.parse(times[index] ?? "");
        return Number.isFinite(at) && at < cutoff;
      };
      let dropped = 0;
      // blank lines never survive the rewrite: they used to shift rows
      // against raw on the next pass, so old rows were never dropped twice
      const surviving: string[] = [];
      let opener: LogReader | undefined;
      for (let index = 0; index < raw.length; index += 1) {
        if (!raw[index]) continue;
        const end = blockEnd(raw, index);
        if (end === index) {
          if (old(index)) dropped += 1;
          else surviving.push(raw[index]!);
          continue;
        }
        // a sealed block of several rows: its last line holds the sealed
        // text and the clear time of every one of them
        const rows = Array.from({ length: end - index + 1 }, (_unused, offset) => index + offset);
        const fresh = rows.filter((row) => !old(row));
        const whole = raw.slice(index, end + 1);
        index = end;
        if (fresh.length === rows.length) surviving.push(...whole);
        else if (!fresh.length) dropped += rows.length;
        else {
          // rows of different ages: the block is written again without the
          // old ones, so nothing of them stays behind the fresh rows
          const again = sealedAgain(file, raw, fresh, (opener ??= new LogReader(file)));
          if (again) {
            surviving.push(...again);
            dropped += rows.length - fresh.length;
          } else surviving.push(...whole);
        }
      }
      if (!dropped) return;
      removed += dropped;
      writeFileAtomic(file, surviving.length ? surviving.join("\n") + "\n" : "", { mode: 0o600 });
    });
  }
  return removed;
}

/** The one-time notice pushed to the connected sessions when an admin
 * turns the flag on (C7/C8): what is measured, and that these signals are
 * never a way to judge a person. */
export function productInsightsActivationNotice(): Notification {
  return {
    kind: "notice",
    botId: "",
    botName: "",
    threadId: "",
    title: "Product insights are on",
    body: "Anonymous product-usage events (features used, stops, edits, copies) are recorded to improve the product. They never identify a person, carry no thread or message text, and raw events are deleted after 7 days.",
  };
}
