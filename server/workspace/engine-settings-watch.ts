/** The second guard of the engines' settings files [D-20261222-025]: by what an action DID, whatever it said it would do.
 * Reading a request (engine-settings-reach.ts) refuses at once what plainly names one of them; it cannot know what a
 * program, an archive or an install script writes. So, around each action of a confined turn:
 *
 * - before it runs, the files are read (engine-settings-files.ts holds the list);
 * - as soon as it ends, and when the turn ends, they are read again: what was created, changed, removed, renamed or linked
 *   elsewhere is put back as it was, and the action counts as refused;
 * - what is the bot's own, and Sagax's own list of tool servers, stay watched until the bot's next ordinary turn starts,
 *   which looks at them once more. A home or a project does not: the person and their other tools change those by hand.
 *
 * KNOWN LIMIT: a program the person allowed that stays at work and writes once its action is over is not always caught: in
 * the bot's own, until that next turn starts; in a home or a project, until another action starts (it is read again then,
 * what changed there since may be the person's) or the turn ends.
 *
 * An ordinary turn is never held to it. What Sagax writes itself (a skill or a tool server the person adds meanwhile) and
 * what an ordinary turn does beside a confined one are taken as they come. */
import type { OwnWrites } from "../atomic.ts";
import type { SettingsPlace } from "./engine-settings-files.ts";
import { acceptSettings, putBackSettings, settingsTouched, takeSettings, type PutBack, type Taken } from "./engine-settings-state.ts";

export interface WatchedTurn {
  threadId: string;
  botId: string;
  /** The bot's own: watched until its next ordinary turn. */
  own: readonly SettingsPlace[];
  /** Sagax's own, for every bot: until any next ordinary turn. */
  shared: readonly SettingsPlace[];
  /** Homes and projects: watched while its actions run. */
  others: readonly SettingsPlace[];
}

interface Held {
  place: SettingsPlace;
  taken: Taken;
  scope: "own" | "shared" | "others";
  botId?: string;
  /** Confined turns at work on it, and the last of them. */
  by: Set<string>;
  last: string;
  /** Ordinary turns that act now, and whether each plainly says it changes a settings file. */
  beside: Map<string, boolean>;
}
/** `running`: its calls that have not ended. `asked`: what waits for an answer, by its request, with the call it holds.
 * `allowed`: the calls the person or a rule let run, and have not ended. What an engine runs unasked only reads. */
interface Turn { running: Set<string>; asked: Map<string, string | undefined>; allowed: Set<string>; acted: boolean }

export interface SettingsWatch extends OwnWrites {
  /** A confined turn is about to start. */
  confined(turn: WatchedTurn): PutBack;
  /** Any other turn of that bot is: one last look, then the files are its to change. */
  ordinaryStarts(botId: string): PutBack;
  watches(threadId: string): boolean;
  /** Nothing is watched now. */
  idle(): boolean;
  /** An action of a confined turn is about to run: a call that starts, or the one a request held, now allowed. */
  begins(threadId: string, action: { item?: string } | { request: string }): PutBack;
  /** It asks the person first. `item`: the call it holds, else the last one that started. */
  asks(threadId: string, request: string, item?: string): void;
  refused(threadId: string, request: string): void;
  ends(threadId: string, item?: string): PutBack;
  over(threadId: string): PutBack;
  /** An ordinary turn acts now. `plainly`: it says it changes one of these files. */
  besideBegins(threadId: string, action: { botId?: string; plainly: boolean }): void;
  /** It does no more, or waits for the person. */
  besideEnds(threadId: string): void;
}

/** An allowed action whose call was not told. */
const UNKNOWN = "\0";
const NONE: PutBack = { back: [], lost: [] };
const joined = (all: readonly PutBack[]): PutBack => ({ back: [...new Set(all.flatMap(({ back }) => back))], lost: [...new Set(all.flatMap(({ lost }) => lost))] });
export const nothingPutBack = (put: PutBack): boolean => !put.back.length && !put.lost.length;

/** `aside`: the folder where what is found in their place goes. `found`: told of what no event of its own turn answers for. */
export function createSettingsWatch(deps: { aside(): string; found(threadId: string, put: PutBack): void }): SettingsWatch {
  const held = new Map<string, Held>();
  const turns = new Map<string, Turn>();
  /** Writes of Sagax's own under way, one inside another. */
  let writing = 0;

  const look = (one: Held): PutBack => (one.beside.size || writing ? NONE : putBackSettings(one.place, one.taken, deps.aside()));
  const again = (one: Held): void => { one.taken = takeSettings(one.place, one.taken); };
  const tell = (one: Held): void => { const put = look(one); if (!nothingPutBack(put)) deps.found(one.last, put); };
  const heldBy = (threadId: string): Held[] => [...held.values()].filter((one) => one.by.has(threadId));
  /** An allowed action runs there now. */
  const workedOn = (one: Held): boolean => [...one.by].some((threadId) => (turns.get(threadId)?.allowed.size ?? 0) > 0);

  function hold(threadId: string, botId: string, place: SettingsPlace, scope: Held["scope"]): PutBack {
    const key = [scope, place.root, place.files[0]?.[0]].join("\0");
    const known = held.get(key);
    const one: Held = known ?? { place, taken: takeSettings(place), scope, ...(scope === "own" ? { botId } : {}), by: new Set(), last: threadId, beside: new Map() };
    held.set(key, one);
    one.by.add(threadId);
    one.last = threadId;
    return known && scope !== "others" ? look(one) : NONE;
  }

  function over(threadId: string): PutBack {
    const turn = turns.get(threadId);
    if (!turn) return NONE;
    const put = joined(heldBy(threadId).filter((one) => one.scope !== "others" || turn.acted).map(look));
    turns.delete(threadId);
    for (const [key, one] of held) if (one.by.delete(threadId) && one.scope === "others" && !one.by.size) held.delete(key);
    return put;
  }

  return {
    confined({ threadId, botId, own, shared, others }) {
      const before = over(threadId);
      turns.set(threadId, { running: new Set(), asked: new Map(), allowed: new Set(), acted: false });
      return joined([before, ...own.map((place) => hold(threadId, botId, place, "own")), ...shared.map((place) => hold(threadId, botId, place, "shared")), ...others.map((place) => hold(threadId, botId, place, "others"))]);
    },
    ordinaryStarts(botId) {
      const mine = [...held].filter(([, one]) => one.scope === "shared" || one.botId === botId);
      const put = joined(mine.map(([, one]) => look(one)));
      for (const [key, one] of mine) if (!one.by.size) held.delete(key);
      return put;
    },
    watches: (threadId) => turns.has(threadId),
    idle: () => held.size === 0,
    begins(threadId, action) {
      const turn = turns.get(threadId);
      if (!turn) return NONE;
      const mine = heldBy(threadId);
      for (const one of mine) {
        // what an ordinary turn did so far is its own; from now on only what it plainly says is told from this action's
        if (!("request" in action) || !one.beside.size || [...one.beside.values()].some(Boolean)) continue;
        one.beside.clear();
        again(one);
      }
      const put = joined(mine.filter((one) => one.scope !== "others").map(look));
      // a home and a project as they are now: what the person changed there since the last action is theirs
      for (const one of mine) if (one.scope === "others" && !workedOn(one)) again(one);
      turn.acted = true;
      if ("request" in action) { turn.allowed.add(turn.asked.get(action.request) ?? UNKNOWN + action.request); turn.asked.delete(action.request); }
      else if (action.item !== undefined) turn.running.add(action.item);
      return put;
    },
    asks(threadId, request, item) {
      const turn = turns.get(threadId);
      if (!turn) return;
      const held = [...turn.asked.values()];
      turn.asked.set(request, item ?? [...turn.running].findLast((one) => !turn.allowed.has(one) && !held.includes(one)));
    },
    refused(threadId, request) { turns.get(threadId)?.asked.delete(request); },
    ends(threadId, item) {
      const turn = turns.get(threadId);
      if (!turn) return NONE;
      // one whose call was not known when it was allowed ends with the next that ends
      if (item !== undefined) turn.running.delete(item);
      if (item === undefined || !turn.allowed.delete(item)) turn.allowed.delete([...turn.allowed].find((one) => one.startsWith(UNKNOWN)) ?? "");
      return joined(heldBy(threadId).map(look));
    },
    over,
    besideBegins(threadId, { botId, plainly }) {
      for (const one of held.values()) {
        if ((one.scope === "own" && one.botId !== botId) || (!plainly && workedOn(one))) continue;
        tell(one);
        one.beside.set(threadId, plainly);
      }
    },
    besideEnds(threadId) { for (const one of held.values()) if (one.beside.delete(threadId)) again(one); },
    looks(path) { if (!writing) for (const one of held.values()) if (settingsTouched(one.place, path)) tell(one); },
    wrote(path) { for (const one of held.values()) if (settingsTouched(one.place, path)) one.taken = acceptSettings(one.place, one.taken, path); },
    writes(path, write) {
      if (!held.size) return write();
      this.looks(path);
      writing += 1;
      try { return write(); } finally { writing -= 1; if (!writing) this.wrote(path); }
    },
  };
}
