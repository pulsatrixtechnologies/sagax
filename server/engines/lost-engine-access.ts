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
  const rows = new Map<string, LostEngineAccess>();
  const save = () => {
    if (!file) return;
    try { writeFileAtomic(file, JSON.stringify([...rows.values()]), { mode: 0o600 }); } catch (error) { reportBackgroundError(error); }
  };
  if (file) {
    let saved: unknown;
    try { saved = JSON.parse(readFileSync(file, "utf8")); } catch { saved = []; }
    for (const row of Array.isArray(saved) ? saved as Array<Partial<LostEngineAccess> | null> : []) {
      if (typeof row?.botId !== "string" || typeof row.cause !== "string" || !CAUSES.has(row.cause) || typeof row.engine !== "string"
        || typeof row.person !== "string" || !row.person.trim() || typeof row.at !== "number" || !Number.isFinite(row.at)) continue;
      // a refusal's stretch is forgotten past this (engine-refusals.ts)
      if (row.at <= now() - SIGNED_OUT_STRETCH_MS) continue;
      rows.set(idOf({ person: row.person, botId: row.botId, cause: row.cause }), {
        botId: row.botId, cause: row.cause as LostEngineAccessCause, engine: row.engine,
        ...(typeof row.account === "string" ? { account: row.account } : {}), person: row.person, at: row.at,
      });
    }
  }
  const drop = (gone: (entry: LostEngineAccess) => boolean): number => {
    let ended = 0;
    for (const [id, entry] of rows) {
      if (!gone(entry)) continue;
      rows.delete(id);
      ended += 1;
    }
    if (ended) save();
    return ended;
  };
  return {
    note(entry) {
      if (!entry.botId || !entry.engine || !entry.person.trim()) return false;
      const id = idOf(entry);
      const earlier = rows.get(id);
      // the same stretch: said once, and its account follows the last refusal
      if (earlier && earlier.engine === entry.engine && earlier.at > now() - SIGNED_OUT_STRETCH_MS) {
        if (earlier.account !== entry.account) {
          rows.set(id, { ...earlier, ...(entry.account !== undefined ? { account: entry.account } : {}) });
          save();
        }
        return false;
      }
      rows.set(id, { ...entry, person: entry.person.trim() });
      save();
      return true;
    },
    worksAgain: (engine, account) => drop((entry) => entry.engine === engine && (entry.account ?? "") === (account ?? "")),
    botAnswered: (botId, engine, person) => drop((entry) => same(entry.person, person) && entry.botId === botId && entry.engine === engine),
    listFor(person, still) {
      if (!person.trim()) return [];
      drop((entry) => entry.at <= now() - SIGNED_OUT_STRETCH_MS || !still(entry));
      return [...rows.values()].filter((entry) => same(entry.person, person)).sort((a, b) => a.at - b.at);
    },
  };
}
