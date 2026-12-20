// Which of the person's own computers one turn works on (2026-11-29,
// M-20261129-036). A person with several Sagax installs has several
// computers; a turn used to reach "their computer" as one anonymous place,
// which meant whichever desktop had connected last. This module names the
// machine: from the person's own words ("sur mon Mac", "the office PC"), or
// from a name the bot passes to computer_select / select_computer. Pure: no
// store, no bridge, so the rule stays unit-testable. Routing itself is
// DesktopBridges.deviceIdFor, which never falls back to another computer.
// A saved order's one move (lot 2) lives outside this module: it changes the
// turn's device, then asks again. A computer the person named never moves.
//
// Nothing here widens what a turn may reach: only the person's own computers
// are ever in the list (their device rows), a computer set to Never allow is
// refused, and an offline one is said as offline instead of being replaced.

// The id of a device entry of the one list (#8612); type-only the other way.
import { deviceMachineId } from "./reachable-machines.ts";

/** One of the person's computers, as their device rows describe it. */
export type TurnComputer = {
  /** The stable computer name in lower case (the device key). */
  key: string;
  /** The name the person sees, and the one they use. */
  name: string;
  platform: string;
  online: boolean;
  access: "always" | "ask" | "never";
};

/** A row of the person's own device list, as the bridge reports it. Only
 * computers are kept: a phone of theirs is not a place a turn works on. */
export type DeviceRow = {
  key: string;
  name: string;
  platform: string;
  online: boolean;
  kind?: string;
  access?: string | null;
};

/** The person's device rows, as the list a turn may name. One list, read live
 * wherever it is used, so a computer woken mid-turn stops being refused as
 * not connected (2026-11-30, review of the named-computer lot). */
export function turnComputersOf(devices: readonly DeviceRow[]): TurnComputer[] {
  return devices
    .filter((entry) => !entry.kind || entry.kind === "computer")
    .map((entry) => ({
      key: entry.key,
      name: entry.name,
      platform: entry.platform,
      online: entry.online,
      access: entry.access === "never" || entry.access === "ask" ? entry.access : "always",
    }));
}

/** Words that say nothing about which machine is meant: whose it is, "the",
 * "of", and the noun "computer" itself. Dropped on both sides, so "mon Mac"
 * and "Mac mini d'Ada" meet on "mac". Words like "portable", "pc" or "bureau"
 * stay: a person names a computer with them ("mon portable", "le PC du
 * bureau"), and they are no reason to refuse to pick one. */
const NOISE = new Set([
  "mon", "ma", "mes", "my", "mine", "le", "la", "les", "l", "ton", "ta", "tes", "notre", "votre", "vos",
  "their", "his", "her", "its", "the", "this", "that", "of", "de", "du", "des", "a", "an", "au", "aux", "en",
  "computer", "computers", "machine", "machines", "device", "devices", "poste",
  "ordinateur", "ordinateurs", "appareil", "appareils", "dispositif", "dispositifs",
]);

/** Lower case, no accents, no punctuation: letters and numbers, one space apart. */
function spell(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** The words that identify a computer: lower case, no accents, nothing that
 * only says whose it is or "computer". "Mon Mac de Lin" and "mac  de  lin"
 * give the same text. Words shorter than two letters are elisions ("d'Ada").
 * Text made of noise alone ("mon ordinateur") names no machine: empty. */
export function normalizeDeviceName(value: string): string {
  return spell(value).split(/\s+/).filter((word) => word.length > 1 && !NOISE.has(word)).join(" ");
}

/** Words that name a kind of computer by its system (2026-12-06): "mon Mac"
 * is the person's Mac whatever its name says ("ADA-MBP.localdomain" has no
 * "mac" in it). "pc" is not one of them: a person says "PC" of any computer. */
const SYSTEM_WORDS: Readonly<Record<string, string>> = {
  mac: "darwin", macs: "darwin", macbook: "darwin", macbooks: "darwin", imac: "darwin", imacs: "darwin", macos: "darwin",
  windows: "win32", linux: "linux",
};
/** Model words that may follow a system word ("MacBook Pro", "Mac mini"). */
const MODEL_WORDS = new Set(["pro", "air", "mini", "studio", "max"]);

/** The system a name or a phrase names when it is only a kind of computer
 * ("mon Mac", "the MacBook Pro", "Windows"), else null. */
function systemNamedBy(wanted: string): string | null {
  const words = normalizeDeviceName(wanted).split(/\s+/).filter(Boolean);
  const systems = new Set(words.map((word) => SYSTEM_WORDS[word]).filter(Boolean));
  if (systems.size !== 1 || !words.every((word) => SYSTEM_WORDS[word] || MODEL_WORDS.has(word))) return null;
  return [...systems][0]!;
}

/** A device row's system, in the words the bridge registers ("darwin",
 * "win32", "linux"), whichever spelling the row carries. */
function systemOf(platform: string): string {
  const value = platform.trim().toLowerCase();
  return value === "macos" || value === "mac" ? "darwin" : value === "windows" ? "win32" : value;
}

/** Whether a phrase that only says a kind of computer ("mon Mac") fits this
 * one. The fallback when no computer of theirs is named by its words: with a
 * "Mac mini" and a "Portable" of theirs, "mon Mac" is still the Mac mini. */
function namesItsSystem(wanted: string, entry: TurnComputer): boolean {
  const system = systemNamedBy(wanted);
  return system !== null && Boolean(entry.platform) && systemOf(entry.platform) === system;
}

/** Whether a name or a phrase refers to this computer: its words, or those
 * words inside the other's, either way round. The device key counts too, so
 * the name a person reads and the name their rows carry both work. */
function namesThisComputer(wanted: string, entry: TurnComputer): boolean {
  const raw = wanted.trim().toLowerCase();
  if (entry.key.toLowerCase() === raw || entry.name.toLowerCase() === raw) return true;
  const needle = normalizeDeviceName(wanted);
  if (needle.length < 3) return false;
  return [entry.name, entry.key].some((value) => {
    const form = normalizeDeviceName(value);
    return form.length >= 3 && (form === needle || form.includes(needle) || needle.includes(form));
  });
}

/** Words that point at a machine: where it is, whose it is. Articles are not
 * among them: "what are the office hours" must not name an office PC. */
const POINTS_AT = new Set([
  "sur", "dans", "chez", "au", "aux", "en", "on", "in", "at", "from", "with",
  "mon", "ma", "mes", "my", "mine", "ton", "ta", "tes", "your", "son", "sa", "ses", "notre", "votre", "vos",
  "their", "his", "her", "its", "ce", "cet", "cette", "ces", "this", "that", "ceci", "ca",
]);

/** Small words a pointing word may sit behind: "sur le Mac", "l'écran d'Ada". */
const BEHIND = new Set(["le", "la", "les", "l", "the", "a", "an", "un", "une", "des", "de", "du", "d", "of", "some", "any"]);

/** Words that are a machine on their own ("mon ordinateur", "the laptop"), so
 * a word of one of their names next to one says which machine. */
const MACHINE_WORD = new Set([
  "computer", "computers", "machine", "machines", "device", "devices", "ordinateur", "ordinateurs",
  "poste", "postes", "station", "stations", "appareil", "appareils", "pc", "pcs", "portable", "portables",
  "laptop", "laptops", "desktop", "desktops", "tour", "tours", "tablette", "tablet", "telephone", "smartphone",
]);

/** Whether the words pointing at a machine sit just before this word: "sur
 * mon Mac", "on my Mac", "mon ordinateur portable". Two words back at most,
 * over nothing but small words. */
function pointsAtMachine(words: readonly string[], at: number): boolean {
  for (let back = 1; back <= 2; back++) {
    const j = at - back;
    if (j < 0) return false;
    const word = words[j];
    if (POINTS_AT.has(word)) return true;
    if (!BEHIND.has(word)) return false;
  }
  return false;
}

/** The longest run of words a whole computer name can take ("Mac mini d'Ada"). */
const MAX_RUN = 6;

/** Whether a person's words, or a name, refer to a machine called this: the
 * same rule a name given to a tool is matched with, for a list that is not
 * their device rows, such as the hosts a bot runs on (D-20261129-008: one
 * list of the machines this bot may work on). */
export function nameRefersToMachine(wanted: string, machineName: string): boolean {
  const machine: TurnComputer = { key: machineName, name: machineName, platform: "", online: true, access: "always" };
  const pointing = (word: string) => POINTS_AT.has(spell(word)) || BEHIND.has(spell(word));
  const forms = [wanted, wanted.split(/\s+/).filter((word) => !pointing(word)).join(" ")];
  return forms.some((form) => form.trim().length > 0 && namesThisComputer(form, machine));
}

/** The names a refusal or a listing shows the bot, in device order. */
export function computerNames(computers: readonly TurnComputer[]): string {
  return computers.map((entry) => `${entry.name}${entry.online ? "" : " (offline)"}`).join(", ") || "none";
}

/** The one sentence that says one of their computers is not connected, in the
 * language of the person's message: the refusal of a place, the answer of
 * `computer_select` and the answer of `select_computer` all say it this way
 * (2026-11-30, review of the named-computer lot). */
export function offlineComputerText(
  computer: TurnComputer,
  computers: readonly TurnComputer[],
  language: "fr" | "en" | undefined,
): string {
  const list = computerNames(computers);
  if (language === "fr") {
    return `${computer.name} n'est pas connecté là tout de suite: l'app Sagax y est fermée ou cet ordinateur dort, donc rien n'y tourne pour l'instant. Dis-le à la personne, en français, et ne travaille pas sur un autre de ses ordinateurs à la place. Ses ordinateurs: ${list}.`;
  }
  return `${computer.name} is not connected right now: their Sagax app is closed on it or that computer is asleep, so nothing runs there yet. Say so to the person; do not work on another of their computers instead. Their computers: ${list}.`;
}

export type ComputerChoice =
  | { ok: true; computer: TurnComputer }
  | { ok: false; error: string; names: string };

/** The person's computer a name refers to. The name may be the computer name
 * (what their device rows and the Settings list show), the name they gave it,
 * or their own words for it ("mon Mac"). An unknown or ambiguous name is
 * refused with the real names, so a turn never works on the wrong machine by
 * accident; a computer set to Never allow is refused by name. */
export function chooseComputer(computers: readonly TurnComputer[], wanted: string): ComputerChoice {
  const names = computerNames(computers);
  // A device key is one computer's own (one row per computer, 2026-12-06): a
  // caller that already knows the machine passes it (#6241, the move of an
  // Auto turn), and a name that holds another's ("Nimbus", "PC de Nimbus")
  // never makes it "more than one".
  const raw = wanted.trim().toLowerCase();
  const keyed = computers.find((entry) => entry.access !== "never" && entry.key.toLowerCase() === raw);
  if (keyed) return { ok: true, computer: keyed };
  const byName = computers.filter((entry) => entry.access !== "never" && namesThisComputer(wanted, entry));
  // Their words may say only the kind of computer ("mon Mac") of a computer
  // whose name does not (2026-12-06: "ADA-MBP.localdomain").
  const matches = byName.length ? byName : computers.filter((entry) => entry.access !== "never" && namesItsSystem(wanted, entry));
  if (matches.length === 1) return { ok: true, computer: matches[0] };
  if (matches.length > 1) {
    return { ok: false, error: `"${wanted.trim()}" could be more than one of their computers: ${computerNames(matches)}. Ask which one, or name it exactly.`, names };
  }
  const closed = computers.find((entry) => entry.access === "never" && namesThisComputer(wanted, entry))
    ?? computers.find((entry) => entry.access === "never" && namesItsSystem(wanted, entry));
  if (closed) {
    return { ok: false, error: `${closed.name} is set to Never allow for bots, so nothing runs there. Their other computers are: ${names}.`, names };
  }
  if (normalizeDeviceName(wanted).length < 3) {
    return { ok: false, error: `Which computer did you mean? Their computers are: ${names}.`, names };
  }
  return { ok: false, error: `No computer of theirs is named "${wanted.trim()}". Their computers are: ${names}.`, names };
}

/** The computer named in the person's own words. Their words settle a machine
 * only when they really point at one (2026-11-30, review of the named-computer
 * lot): their message must say the whole name of one of their computers, or
 * their device key for it, or one word of one of those names next to words
 * that point at a machine ("sur mon Mac", "on my Mac", "le portable"). One
 * ordinary word of a name, alone in a sentence, never pins a computer: with a
 * "Work laptop" asleep and a "Home PC" connected, "can you work on my report"
 * is not about a computer at all, and pinning the sleeping one would refuse
 * the whole turn. Nothing comes back when their words name none of them,
 * could be two of them, or name one they closed to bots (that machine stays
 * closed). A name the bot is given is matched by chooseComputer, which is a
 * looser rule on purpose: the bot already chose. */
export function namedComputerIn(text: string, computers: readonly TurnComputer[]): TurnComputer | null {
  if (!computers.length) return null;
  const words = spell(text).split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  // Each of their computers, with the whole of its name and the words of it.
  const rows = computers.map((entry) => ({
    entry,
    whole: [normalizeDeviceName(entry.name), normalizeDeviceName(entry.key)].filter((form) => form.length >= 3),
    // Only the words that name the machine: "mon", "ordinateur" and the rest
    // of the noise say nothing to point at, whatever their rows are called.
    words: new Set(`${normalizeDeviceName(entry.name)} ${normalizeDeviceName(entry.key)}`.split(/\s+/).filter((word) => word.length >= 3)),
  }));
  // Two ways to settle a machine, and the words of a name alone are neither:
  // the whole of a name said in one run of words, or one word of a name next
  // to words that point at a machine. The first wins when it settles one.
  const said: TurnComputer[] = [];
  const near: TurnComputer[] = [];
  const bySystem: TurnComputer[] = [];
  const add = (into: TurnComputer[], entry: TurnComputer) => { if (!into.includes(entry)) into.push(entry); };
  for (let start = 0; start < words.length; start++) {
    // Their whole name, or their device key, said in one run of words: what a
    // person reads in their list, so what they copy into a message.
    for (let taken = MAX_RUN; taken >= 1; taken--) {
      if (start + taken > words.length) continue;
      const form = normalizeDeviceName(words.slice(start, start + taken).join(" "));
      if (form.length < 3) continue;
      for (const row of rows) if (row.whole.includes(form)) add(said, row.entry);
    }
    const word = words[start];
    if (word.length < 3) continue;
    for (const row of rows) {
      if (!row.words.has(word)) continue;
      if (MACHINE_WORD.has(word) || pointsAtMachine(words, start)) add(near, row.entry);
    }
    // The kind of computer, pointed at ("sur mon Mac", "on my MacBook"): their
    // computers of that system, whatever their names say. Only when no name of
    // theirs is said (below).
    const system = SYSTEM_WORDS[word];
    if (system && pointsAtMachine(words, start)) for (const row of rows) if (row.entry.platform && systemOf(row.entry.platform) === system) add(bySystem, row.entry);
  }
  const named = said.length ? said : near.length ? near : bySystem;
  if (!named.length) return null;
  // Their words may name the one computer they closed to bots: name nothing
  // rather than work on another of their computers.
  if (named.some((entry) => entry.access === "never")) return null;
  return named.length === 1 ? named[0] : null;
}

/** One line naming the person's computers, for a tool answer or the turn's
 * workplace line. */
export function computerListLine(computers: readonly TurnComputer[]): string {
  // Each entry leads with its id of the one list (#8612), so a name read
  // here is the name every other surface answers by.
  return computers
    .map((entry) => `${deviceMachineId(entry.name, entry.key)} ${entry.name} (${entry.platform}${entry.online ? "" : ", not connected"}, ${entry.access === "never" ? "never allow" : entry.access === "ask" ? "ask every time" : "always allow"})`)
    .join("; ");
}

/** A turn that pinned a computer key the device rows do not contain must not
 * fall through to another computer (M-20261129-036). No pin keeps today's
 * desktop. `offlineId` is the token `request` answers as not connected. */
export function pinnedDesktopId(resolved: string | undefined, pinnedKey: string | null | undefined, offlineId: string): string | undefined {
  if (pinnedKey && resolved === undefined) return offlineId;
  return resolved;
}

/** The desktop a shell or file tool names. The turn's computer is not a
 * fallback: an unknown, ambiguous or closed name throws, and so does a key
 * `deviceIdFor` does not know. An offline computer comes back as whatever
 * token `deviceIdFor` returns (the bridge then runs nothing elsewhere). */
export function shellFileDesktopId(
  computers: readonly TurnComputer[],
  deviceIdFor: (key: string) => string | undefined,
  wanted: string,
): string {
  return namedDesktopTarget(computers, deviceIdFor, wanted).desktopId;
}

export function namedDesktopTarget(
  computers: readonly TurnComputer[],
  deviceIdFor: (key: string) => string | undefined,
  wanted: string,
) {
  if (typeof wanted !== "string" || !wanted.trim() || wanted.length > 200) {
    throw new Error("computer must be the name of one of their computers");
  }
  // An exact name of a computer set to Never allow stops here. The looser
  // match below can read "Mac" as a kind of computer and would otherwise
  // pick a different one of theirs.
  const raw = wanted.trim().toLowerCase();
  const closed = computers.find((entry) => entry.access === "never" && (entry.name.toLowerCase() === raw || entry.key.toLowerCase() === raw));
  if (closed) throw new Error(`${closed.name} is set to Never allow for bots, so nothing runs there. Their other computers are: ${computerNames(computers)}.`);
  const choice = chooseComputer(computers, wanted);
  if (!choice.ok) throw new Error(choice.error);
  const id = deviceIdFor(choice.computer.key);
  if (!id) throw new Error(`No computer of theirs is named "${wanted.trim()}". Their computers are: ${computerNames(computers)}.`);
  return { key: choice.computer.key, desktopId: id };
}

/** The person's computers this turn may name, read live (2026-11-30, review of
 * the named-computer lot): the turn carries the rows it read at its start, so
 * a computer woken while the turn runs stops being refused as not connected.
 * The rows on the turn are the fallback, for a server that reads none. */
export function turnComputersFor(
  deps: { turnComputers?(threadId: string): TurnComputer[] },
  capability: { threadId: string },
  stored?: readonly TurnComputer[],
): TurnComputer[] {
  const live = deps.turnComputers?.(capability.threadId) ?? [];
  if (live.length) return [...live];
  return stored ? [...stored] : [];
}
