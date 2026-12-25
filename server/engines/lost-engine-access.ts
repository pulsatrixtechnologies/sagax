// [D-20261211-016] A bot whose turn failed because its engine access was
// refused is said ONCE, as a notice of the Inbox, to the person whose access
// it is, naming the bot really stopped and the button that fixes it. Never a
// question card made from another bot's sentence about it.
//
// The cause is the engine layer's own classification of the turn's failure,
// never prose read again:
// - the verdict of the failed turn (server/routines/routine-recovery.ts
//   classifyRoutineFailure: `owner`, `signed_out`), which already holds the
//   engine account for that payer (server/engines/engine-refusals.ts);
// - `plan_access` when that failure is the account's plan or organization
//   turning subscription access off (server/drivers/engine-errors.ts
//   isPlanAccessRefusal);
// - `key_refused` when the turn ran on a key (server/engines/engine-credentials.ts
//   keyVia, server/config.ts driverKeyBacked);
// - `signed_out` otherwise.
//
// One row per bot and cause. It ends when the access works again: the engine
// account works again (engine-refusals.ts onEngineWorksAgain: a turn on it
// that completes, a sign-in that is verified), that bot answers on that
// engine for that person by any account (a key connected since), or the bot no longer uses
// that engine (moved to another one, or deleted). Kept on disk so a restart
// neither loses it nor says it a second time.
import { readFileSync } from "node:fs";

import { writeFileAtomic } from "../atomic.ts";
import { reportBackgroundError } from "../background-error.ts";
import { SIGNED_OUT_STRETCH_MS } from "./engine-refusals.ts";

export type LostEngineAccessCause = "signed_out" | "plan_access" | "key_refused";

const CAUSES: ReadonlySet<string> = new Set<LostEngineAccessCause>(["signed_out", "plan_access", "key_refused"]);

export interface LostEngineAccess {
  botId: string;
  cause: LostEngineAccessCause;
  /** The engine whose account refused (its instance id). */
  engine: string;
  /** That account, as engine-refusals.ts names it. */
  account?: string;
  /** The person told: whose access it is (who pays for the turn), else the
   * bot's owner. Nobody else ever reads the row. */
  person: string;
  at: number;
}

/** Which access the refused turn lost, from the engine layer's own facts. */
export function lostEngineAccessCause(facts: { planAccess: boolean; key: boolean }): LostEngineAccessCause {
  return facts.planAccess ? "plan_access" : facts.key ? "key_refused" : "signed_out";
}

const idOf = ({ person, botId, cause }: Pick<LostEngineAccess, "person" | "botId" | "cause">) => `${person.trim().toLowerCase()}\u0000${botId}\u0000${cause}`;
const same = (a: string | undefined, b: string | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

export interface LostEngineAccessBook {
  /** Account deletion: every notice about this person's access. */
  forgetPerson(person: string): void;
  /** A turn of `botId` failed for this refused access. False when the same
   * bot and cause are already said for that engine (once per stretch), or
   * when nobody is to be told. */
  note(entry: LostEngineAccess): boolean;
  /** The engine account works again: what it stopped is over. How many ended. */
  worksAgain(engine: string, account: string | undefined): number;
  /** `botId` answered on `engine`, by whatever account: its access works. */
  botAnswered(botId: string, engine: string, person: string): number;
  /** What `person` is told now, oldest first. `still`: the bot is still
   * there and still uses that engine; a row it rejects is over and leaves. */
  listFor(person: string, still: (entry: LostEngineAccess) => boolean): LostEngineAccess[];
}

/** `file` null or absent: memory only. */
export function createLostEngineAccess(options: { file?: string | null; now?: () => number } = {}): LostEngineAccessBook {
  const now = options.now ?? Date.now;
  const file = options.file ?? null;
  // Keep the event time for the Inbox. Age live notices from receipt on
  // this clock, and restored notices from the timestamp saved on disk.
  const rows = new Map<string, { entry: LostEngineAccess; since: number }>();
  const entries = () => [...rows.values()].map(({ entry }) => entry);
  const save = () => {
    if (!file) return;
    try { writeFileAtomic(file, JSON.stringify(entries()), { mode: 0o600 }); } catch (error) { reportBackgroundError(error); }
  };
  if (file) {
    let saved: unknown;
    try { saved = JSON.parse(readFileSync(file, "utf8")); } catch { saved = []; }
    for (const row of Array.isArray(saved) ? saved as Array<Partial<LostEngineAccess> | null> : []) {
      if (typeof row?.botId !== "string" || typeof row.cause !== "string" || !CAUSES.has(row.cause) || typeof row.engine !== "string"
        || typeof row.person !== "string" || !row.person.trim() || typeof row.at !== "number" || !Number.isFinite(row.at)) continue;
      // a refusal's stretch is forgotten past this (engine-refusals.ts)
      if (row.at <= now() - SIGNED_OUT_STRETCH_MS) continue;
      const entry: LostEngineAccess = {
        botId: row.botId, cause: row.cause as LostEngineAccessCause, engine: row.engine,
        ...(typeof row.account === "string" ? { account: row.account } : {}), person: row.person, at: row.at,
      };
      rows.set(idOf(entry), { since: entry.at, entry });
    }
  }
  const drop = (gone: (entry: LostEngineAccess, since: number) => boolean): number => {
    let ended = 0;
    for (const [id, { entry, since }] of rows) {
      if (!gone(entry, since)) continue;
      rows.delete(id);
      ended += 1;
    }
    if (ended) save();
    return ended;
  };
  const forgetPerson = (person: string) => {
    const who = person.trim().toLowerCase();
    drop((entry) => entry.person.trim().toLowerCase() === who || (entry.account?.toLowerCase().includes(JSON.stringify(who)) ?? false));
  };
  return {
    forgetPerson,
    note(entry) {
      if (!entry.botId || !entry.engine || !entry.person.trim()) return false;
      const id = idOf(entry);
      const earlier = rows.get(id);
      const since = now();
      // the same stretch: said once, and its account follows the last refusal
      if (earlier && earlier.entry.engine === entry.engine && earlier.since > since - SIGNED_OUT_STRETCH_MS) {
        if (earlier.entry.account !== entry.account) {
          earlier.entry = { ...earlier.entry, ...(entry.account !== undefined ? { account: entry.account } : {}) };
          save();
        }
        return false;
      }
      rows.set(id, { since, entry: { ...entry, person: entry.person.trim() } });
      save();
      return true;
    },
    worksAgain: (engine, account) => drop((entry) => entry.engine === engine && (entry.account ?? "") === (account ?? "")),
    botAnswered: (botId, engine, person) => drop((entry) => same(entry.person, person) && entry.botId === botId && entry.engine === engine),
    listFor(person, still) {
      if (!person.trim()) return [];
      const cutoff = now() - SIGNED_OUT_STRETCH_MS;
      drop((entry, since) => since <= cutoff || !still(entry));
      return entries().filter((entry) => same(entry.person, person)).sort((a, b) => a.at - b.at);
    },
  };
}
