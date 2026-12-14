import { z } from "zod";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { ConsoleMemoryMirror, MirrorRemote } from "../memory/console-memory-mirror.ts";
import { memoryReadPath } from "../memory/perspicax-memory-notes.ts";
import { memoryPrincipal } from "../routes/me-memory-notes.ts";
import type { LegacyItem } from "./legacy-items.ts";
import type { MemoryOwner } from "./memory-hub.ts";
import { RECORD_KINDS, type RecordKind } from "./record-format.ts";
import { parseRecordId, type PersonRecords } from "./record-store.ts";

export interface ConsoleAccess {
  issuer: string;
  linked(): boolean;
  client: Pick<MirrorRemote, "call">;
  mirror: Pick<ConsoleMemoryMirror, "push" | "forget">;
}

export function consolePerson(access: ConsoleAccess | undefined, auth: RequestAuth, owner: MemoryOwner) {
  if (!access?.issuer || !access.linked()) return null;
  const who = memoryPrincipal(auth, access.issuer);
  return who && who.principalId.toLowerCase() === owner.person ? who.principalId : null;
}

const summary = z.object({ id: z.string().min(1), tags: z.array(z.string()).default([]) });
const tree = z.object({ tiers: z.array(z.object({
  scope: z.string(), kind: z.string(), topics: z.array(z.object({ entries: z.array(summary) })),
})) });
const note = summary.extend({
  scope: z.literal("me"), title: z.string(), body: z.string(), created: z.string().optional(),
  updated: z.string().optional(), written_at: z.string().optional(),
});
const collections = z.object({ collections: z.array(z.object({ scope: z.string(), id: z.string() })) });
const collection = z.object({
  id: z.string(), scope: z.literal("me"), title: z.string(), description: z.string().nullish(),
  items: z.array(z.object({ note_scope: z.string(), note_id: z.string(), rank: z.number() })),
});

// Personal notes only. The team and organization tiers stay at the console.
// A mirror of a local note already has its own source in the Memory.
export async function consoleItems(client: ConsoleAccess["client"], principal: string, today: string): Promise<LegacyItem[]> {
  async function read(path: string) {
    const result = await client.call(principal, "GET", path);
    if (!result.ok) throw new Error("Personal notes unavailable");
    return result.body;
  }
  const out: LegacyItem[] = [];
  const seen = new Set<string>();
  for (const tier of tree.parse(await read(memoryReadPath("/tree"))).tiers) {
    if (tier.scope !== "me" || tier.kind !== "me") continue;
    for (const row of tier.topics.flatMap((topic) => topic.entries)) {
      if (seen.has(row.id) || row.tags.includes("source:sagax")) continue;
      seen.add(row.id);
      const entry = note.parse(await read(memoryReadPath("/entry", { scope: "me", id: row.id })));
      if (entry.id !== row.id) throw new Error("Unexpected personal note");
      if (entry.tags.includes("source:sagax")) continue;
      const kind: RecordKind = RECORD_KINDS.find((value) => entry.tags.includes("kind:" + value)) ?? "document";
      const stamp = Date.parse(entry.written_at || entry.created || entry.updated || "");
      const date = Number.isFinite(stamp) ? new Date(stamp).toISOString().slice(0, 10) : today;
      const key = "note:" + entry.id;
      out.push({
        store: "console", key, as: "fact",
        target: { kind, title: entry.title, uniq: key, tags: entry.tags, prefix: kind === "decision" || kind === "promise" ? date + "-" : "" },
        fact: { date, source: "console", text: entry.body.trim() || entry.title,
          from: { source: "console", item: key, read: today, sure: 1, quote: entry.body } },
      });
    }
  }
  for (const row of collections.parse(await read(memoryReadPath("/collections"))).collections) {
    if (row.scope !== "me") continue;
    const detail = collection.parse(await read(memoryReadPath("/collections/" + encodeURIComponent(row.id))));
    if (detail.id !== row.id) throw new Error("Unexpected personal collection");
    const key = "collection:" + row.id;
    out.push({
      store: "console", key, as: "fact", target: { kind: "document", title: detail.title, uniq: key },
      linkKeys: detail.items.filter((item) => item.note_scope === "me").sort((a, b) => a.rank - b.rank).map((item) => "note:" + item.note_id),
      fact: { date: today, source: "console", text: detail.description || detail.title, from: { source: "console", item: key, read: today, sure: 1 } },
    });
  }
  return out;
}

// Serialize updates for each person so that a slow save cannot overtake a delete.
export function consoleWriter(access: ConsoleAccess) {
  const queues = new Map<string, Promise<void>>();
  return (principal: string, records: PersonRecords, paths: string[]) => {
    // A correction also names the bot note it struck. That path is not a
    // record, and forgetting it would drop a key that was never copied.
    const changes = paths.filter((path) => parseRecordId(path)).map((path) => ({ path, record: records.read(path) }));
    const next = (queues.get(principal) ?? Promise.resolve()).then(async () => {
      for (const { path, record } of changes) {
        if (!access.linked()) return;
        const key = "record:" + path;
        if (!record) await access.mirror.forget(principal, key);
        else await access.mirror.push(principal, key, {
          scope: "me", topic: "sagax-records", title: record.title.slice(0, 120), body: record.text,
          tags: ["source:sagax", "kind:" + record.kind, ...record.tags],
        });
      }
    }).catch(() => { /* A console outage must not prevent a local save. */ });
    queues.set(principal, next);
    void next.finally(() => { if (queues.get(principal) === next) queues.delete(principal); });
  };
}
