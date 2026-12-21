// How a routine card writes what its answer writes: every field in its own
// line, whole, with nothing in a field able to read as another line
// (server/routines/routine-requests.ts cardCopy).
//
// A card a person confirms can name them as the routine's creator
// (routine-origin.ts), so its text has to say the whole definition. A field
// of one line keeps to one line: a value with a line break, an invisible
// character or a run of spaces is written between quotes with those
// characters spelled out. What the card cannot write whole (a value it masks,
// a character nobody can see in the instructions) names no creator.
import { canonicalJson } from "../../shared/canonical-json.ts";
import { cronIsDescribed } from "../../shared/cron-label.ts";
import type { RoutineRequestSchedule } from "../../shared/routine-request.ts";
import type { RoutineWatchPrecheck } from "../../shared/routine-watch.ts";

/** Characters a reader does not see, or that move the ones around them:
 * controls, line and paragraph separators, direction marks, fillers. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}⠀]/u;
const EVERY_UNSEEN = new RegExp(UNSEEN.source, "gu");
/** The joiners and selectors that are part of a visible sign: an emoji's
 * parts, the letters of a script that joins them. */
const PART_OF_A_SIGN = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}️])‍(?=\p{Extended_Pictographic})|(?<=[\p{Emoji}])️|(?<=[\p{Script=Arabic}\p{M}])[‌‍](?=[\p{Script=Arabic}\p{L}])/gu;

const spelled = (char: string) => [...Array(char.length).keys()].map((at) => `\\u${char.charCodeAt(at).toString(16).padStart(4, "0")}`).join("");

/** Text with the characters nobody sees spelled out, on one line. */
function spellUnseen(json: string): string {
  return json.replace(EVERY_UNSEEN, spelled).replace(/(?<=\s)\s|[^\S \u00a0\u202f]/gu, spelled);
}

function isQuoted(value: string): boolean {
  if (!value.startsWith('"') || !value.endsWith('"')) return false;
  try { return typeof JSON.parse(value) === "string"; } catch { return false; }
}

/** A field's value on its card line: as written when it reads on one line,
 * else between quotes with every line break and unseen character spelled
 * out. Two values that differ never read the same. */
export function oneLine(value: string, also?: RegExp): string {
  const plain = value.replace(PART_OF_A_SIGN, "");
  const odd = UNSEEN.test(plain) || /[^\S \u00a0\u202f]|\s{2}|^\s|\s$/u.test(plain) || isQuoted(value) || also?.test(value);
  return odd ? spellUnseen(JSON.stringify(value)) : value;
}

/** Whether instructions, shown as they are, hold a character their reader
 * cannot see. Line breaks and tabs are the layout of the text. */
export function hidesCharacters(instructions: string): boolean {
  return UNSEEN.test(instructions.replace(/\r\n|[\n\t]/g, " ").replace(PART_OF_A_SIGN, ""));
}

/** Every string of a value, keys left as they are. */
export function mapStrings<T>(value: T, change: (text: string) => string): T {
  if (typeof value === "string") return change(value) as T;
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, change)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, change)])) as T;
}

const inFull = (value: unknown, mask: (text: string) => string) => spellUnseen(canonicalJson(mapStrings(value, mask)));

/** A watch, whole: its source with a tool's arguments, its condition, what
 * it tracks. The sentence above it on the card is the short of it. */
export function watchInFull(watch: RoutineWatchPrecheck, mask: (text: string) => string): string {
  return inFull(watch, mask);
}

/** The schedule or trigger, whole, when the card's sentence about it leaves
 * something out: a cron no sentence fits, a GitHub trigger's filters. */
export function scheduleInFull(schedule: RoutineRequestSchedule, mask: (text: string) => string): string | undefined {
  const leavesOut = schedule.type === "cron" ? !cronIsDescribed(schedule)
    : schedule.type === "event" && schedule.source === "github" && Boolean(schedule.filters);
  return leavesOut ? inFull(schedule, mask) : undefined;
}

/** A webhook filter: `path = text; path = text`, each side whole. */
export function filterLine(filter: Record<string, string>, mask: (text: string) => string): string {
  const side = (text: string) => oneLine(text, /[=;"]/);
  return mask(Object.entries(filter).map(([path, text]) => `${side(mask(path))} = ${side(mask(text))}`).join("; "));
}
