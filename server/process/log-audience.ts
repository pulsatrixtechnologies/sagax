import type { LogLine, ServerLogRing } from "./server-log-ring.ts";

type RoomReadable = (threadId: string, person: string, probing?: boolean) => boolean | "private" | undefined;

const uuid = /[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/gi;
const generatedId = new RegExp(`^(?:${uuid.source}|[a-f0-9]{8})$`, "i");

// The persisted ring holds the tag separately. Older writers also used
// positional ids. Never resolve a prefix by guessing which thread it meant.
const firstId = new Set([
  "account-switch", "call-brain", "empty-response-retry", "empty-turn", "notice",
  "routine-model", "routine-subagent-model", "sign-in-recheck", "sign-in-retry",
  "silent-turn", "turn-trace", "turn-timing",
]);
const botAndThread = new Set(["busy-route", "card-turn", "safe-point"]);

function positionalThread(area: string | null, message: string): string | null | undefined {
  if (area && firstId.has(area)) return /^([\w-]+)(?=[:\s]|$)/.exec(message)?.[1] ?? null;
  if (area && botAndThread.has(area)) return /^[^/\s]+\/([\w-]+)(?=\s|$)/.exec(message)?.[1] ?? null;
  if (area === "context" || area === "stream") return /^(?:digest failed for|\S+) ([\w-]+):/.exec(message)?.[1] ?? null;
  if (area === "limit-failover") {
    if (/^(?:auto|plan worked|resume):/.test(message)) return;
    return /^(?:empty-reply |take over |account |before turn )?([\w-]+):/.exec(message)?.[1] ?? null;
  }
  if (area === "acp" && message.includes("turn ended gracefully")) return /\(([\w-]+)\)$/.exec(message)?.[1] ?? null;
  if (area === "engines" && message.startsWith("the Computer engine move line for ")) return /^the Computer engine move line for ([\w-]+) /.exec(message)?.[1] ?? null;
  if (message.startsWith("rooms: dropped a stale speaker ")) {
    return /^rooms: dropped a stale speaker \([^)]*\) on ([\w-]+)(?=;|$)/.exec(message)?.[1] ?? null;
  }
  const onThread = /^(?:saved steps (?:for \S+ )?|send_to_bot resume failed |agent-reply wake failed |digest: could not record turn \S+ )on (.*)/.exec(message);
  if (onThread) return /^([\w-]+)(?=[:\s]|$)/.exec(onThread[1]!)?.[1] ?? null;
}

// null means a conversation trace without a usable id. An empty list
// still needs a free-text scan. Check every reference on a line that joins two turns.
function logThreads({ area, message }: LogLine): string[] | null {
  const ids = Array.from(message.matchAll(/\bthread(?:Id)?=([^\s]*)/gi), match => match[1]!);
  if (/^(?:notify|turn-latency|turn-files|thread-speaker|help-prefetch|restart-resume)$/.test(area ?? "") && !ids.length) return null;
  if (/^(?:room message from |calendar call .*: scheduled room kickoff failed)/.test(message)
    || (area === "rooms" && message.startsWith("could not list the operator in room "))) return null;
  // These historical diagnostics identify a turn but carry no thread.
  if (area === "voice-latency" || (area === "live" && message.startsWith("call ended "))
    || ((area === "acp" || area === "codex") && message.includes("turn failed:"))
    || (!ids.length && /^bot=\S+ (?:refused:|thread model |text=)/.test(message))) return null;
  // Assignments and explicit Id fields are references. A JSON "thread"
  // can also describe a worker or be null, just like ordinary error text.
  for (const match of message.matchAll(/\b((?:thread|room|conversation)(?:Id)?)(\s*=|["']\s*:)\s*["']?([\w-]*)/gi)) {
    const [, key, separator, value] = match;
    if (/^thread$/i.test(key!) && separator!.endsWith(":") && !generatedId.test(value!)) continue;
    ids.push(value!);
  }
  const positional = positionalThread(area, message);
  if (positional === null) return null;
  if (positional) ids.push(positional);
  if (message.startsWith("memory upkeep: noticed ")) {
    const sources = /\) from (.*)$/.exec(message);
    if (!sources) return null;
    ids.push(...sources[1]!.split(/,\s*/));
  }
  if (message.startsWith("delegations.json: an item of ")) {
    ids.push(/^delegations\.json: an item of ([\w-]+) was skipped:/.exec(message)?.[1] ?? "");
  }
  // The push writer has a dedicated thread slot, including legacy ids.
  const push = /^push: rate limited \(\S+ thread ([\w-]+)\)/.exec(message);
  if (push) ids.push(push[1]!);
  for (const match of message.matchAll(/\bthread\s+([\w-]+)/gi)) {
    if (generatedId.test(match[1]!)) ids.push(match[1]!.toLowerCase());
  }
  const parallel = area === "busy-route" && /parallel .* -> ([\w-]+)/.exec(message);
  if (parallel) ids.push(parallel[1]!);
  return ids;
}

// Cache only for this read so a membership change applies to the next page.
export function logAudience(person: string | null, readable?: RoomReadable, mine?: readonly string[]) {
  const accessByThread = new Map<string, ReturnType<RoomReadable>>();
  return (line: LogLine): boolean => {
    const ids = logThreads(line);
    if (!ids) return false;
    const required = new Set(ids);
    const granted = !mine || mine.some(id => line.message.includes(id));
    let resolved = false;
    // A writer can put a thread anywhere, even inside a nested error or tag.
    const text = `${line.area ?? ""} ${line.message}`;
    const words = new Set(text.match(/[\w-]+/g));
    // Generated ids can be embedded in a larger key or printed in upper case.
    for (const [id] of text.matchAll(uuid)) words.add(id.toLowerCase());
    for (const id of required) words.add(id);
    for (const id of words) {
      if (required.has(id) && (!/^[\w-]+$/.test(id) || id === "-")) return false;
      if (!accessByThread.has(id)) accessByThread.set(id, readable?.(id, person ?? "", true));
      const access = accessByThread.get(id);
      if (access === undefined) {
        if (required.has(id)) return false;
        continue;
      }
      if (!person || access === false || (access === "private" && !granted)) return false;
      resolved = true;
    }
    return resolved || granted;
  };
}

export function feedbackLogLines(ring: ServerLogRing, person: string | null, readable: RoomReadable) {
  return ring.read({ level: "warn", limit: 40, visible: logAudience(person, readable) })
    .lines.reverse().map(line => `${new Date(line.at).toISOString()} ${line.level} ${line.message}`);
}
