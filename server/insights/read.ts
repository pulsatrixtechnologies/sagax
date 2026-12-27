import { INSIGHT_EVENT_NAMES, isInsightFeatureName } from "../../shared/insights-events.ts";
import { LogReader, readAtRest } from "../encryption/content-at-rest.ts";
import { eventsFileFor, INSIGHT_RETENTION_DAYS, parseInsightEventRow, type InsightEventRow } from "./events-store.ts";

const dimensions = ["product", "bot", "feature", "engine", "model", "version", "surface", "day"] as const;
type Dimension = typeof dimensions[number];
export function isInsightDimension(value: string): value is Dimension {
  return (dimensions as readonly string[]).includes(value);
}

function groupKey(row: InsightEventRow, dimension: Dimension) {
  switch (dimension) {
    case "product": return "product";
    // Anonymous sessions cannot prove that two different people use a bot.
    // Never attribute a stop, retry, edit or expired approval to a bot.
    case "bot": return row.n === "feature.used" || row.n === "answer.copied" ? row.b : undefined;
    case "feature": return row.n === "feature.used" && isInsightFeatureName(row.d?.name) ? row.d.name : undefined;
    case "engine": return row.k;
    case "model": return row.m;
    case "version": return row.v;
    case "surface": return row.s;
    case "day": return new Date(row.t).toISOString().slice(0, 10);
  }
}

const minimumSessions = 5;
interface Bucket { key: string; event: string; count: number; sessions: Set<string> }

/** One dimension per read. No cross-tabs, raw payloads or join to billing records. */
export async function readInsights(dataDir: string, dimension: Dimension, now: number) {
  const from = now - INSIGHT_RETENTION_DAYS * 86_400_000;
  // Seven days touch at most two UTC months, even before the next purge.
  const files = new Set([eventsFileFor(dataDir, new Date(from)), eventsFileFor(dataDir, new Date(now))]);
  const buckets = new Map<string, Bucket>();
  for (const file of files) {
    let lines: string[];
    try {
      lines = (await readAtRest(file)).toString("utf8").split("\n");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const reader = new LogReader(file);
    for (let i = 0; i < lines.length; i++) {
      const row = parseInsightEventRow(reader.at(lines, i));
      if (!row || !(INSIGHT_EVENT_NAMES as readonly string[]).includes(row.n)) continue;
      const at = Date.parse(row.t);
      if (at < from || at > now) continue;
      const key = groupKey(row, dimension);
      if (!key) continue;
      const id = row.n + ":" + key;
      let bucket = buckets.get(id);
      if (!bucket) {
        bucket = { key, event: row.n, count: 0, sessions: new Set() };
        buckets.set(id, bucket);
      }
      bucket.count++;
      if (bucket.sessions.size < minimumSessions) bucket.sessions.add(row.x);
    }
  }
  return Array.from(buckets.values(), ({ key, event, count, sessions }) => ({
    key, event, count: sessions.size < minimumSessions ? "fewer than 5" : count,
  }));
}
