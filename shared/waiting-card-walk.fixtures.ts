// A walk over everything a waiting card carries, for the tests of the
// grouping rule (D-20261212-104). Each review of that rule found one more
// place where a difference was ignored: a word order, a choice, a nested
// id, a date, an empty record, a letter's case. This walk does not name
// places. It takes a strict repeat of a card and changes ONE thing at a
// time, at every name and every value the card carries, at every depth,
// inside the arguments too: another letter case, a space, another
// composition of an accent, one more character, a number for its text, a
// missing name, a name in other case, names in another order, one name
// more, a list for a record. Every changed card must stay apart from its
// base. The only changes that keep the group are the ones made to the
// card's own envelope, at its known paths. A routine run's form is walked
// the same way: it has no envelope, so every change keeps it apart.
// Synthetic data only. Not shipped.
import type { InboxApproval } from "./approvals-inbox.ts";
import { caseMessage, type CaseCard } from "./waiting-card-groups.fixtures.ts";
import type { ServedWaitingItem } from "./waiting-item.ts";

/** The card's own envelope, written out by hand here: the tests must not learn it from the rule they check. */
const ENVELOPE_NAMES = ["requestId", "messageId", "sourceMessageId", "expiresAt", "remindedAt", "factsAt", "checkRunId"];
/** The same, as paths from the card, with the address a view keeps of its original and an original of its view. */
const ENVELOPE_PATHS = [...ENVELOPE_NAMES, "approvalOrigin.messageId", "approvalOrigin.requestId", "approvalDestination.messageId"];

export interface WalkedCard {
  /** where the change is and what it is, for a failing test's message */
  name: string;
  /** the repeat's message with that one change */
  message: Record<string, unknown>;
  /** true when the change touches only the card's own envelope: the cards must still be grouped */
  same: boolean;
}

type Path = Array<string | number>;
type Loose = Record<string, unknown>;

const isRecord = (value: unknown): value is Loose => typeof value === "object" && value !== null && !Array.isArray(value);
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);
const at = (path: Path): string => path.map(String).join(".");

function otherCase(text: string): string {
  return text.toUpperCase() !== text ? text.toUpperCase() : text.toLowerCase();
}

/** Other values to put in place of `value`. Each differs from it. */
function valuesInsteadOf(value: unknown): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  if (typeof value === "string") {
    out.push(["in other letter case", otherCase(value)], ["with a space before", ` ${value}`], ["with a space after", `${value} `]);
    out.push(["with a line break after", `${value}\n`], ["with one more character", `${value}x`], ["with its accents composed another way", value.normalize("NFD")]);
    if (/^\d+$/.test(value)) out.push(["as a number", Number(value)]);
    out.push(["as an empty text", ""]);
  } else if (typeof value === "number") {
    out.push(["plus one", value + 1], ["as text", String(value)]);
  } else if (typeof value === "boolean") {
    out.push(["turned around", !value], ["as text", String(value)]);
  } else if (Array.isArray(value)) {
    out.push(["in reverse order", [...value].reverse()], ["with one item fewer", value.slice(0, -1)], ["with one item more", [...value, null]]);
    if (value.length === 0) out.push(["as an empty record", {}]);
  } else if (isRecord(value)) {
    const names = Object.keys(value);
    out.push([REORDERED, Object.fromEntries(names.reverse().map((name) => [name, value[name]]))]);
    out.push(["with one name more", { ...value, extra: null }]);
    if (names.length === 0) out.push(["as an empty list", []]);
  }
  return out.filter(([, next]) => !same(next, value));
}

function setAt(root: unknown, path: Path, change: (holder: Loose, name: string) => void): unknown {
  const copy = structuredClone(root);
  let holder = copy as Loose;
  for (const step of path.slice(0, -1)) holder = holder[String(step)] as Loose;
  change(holder, String(path[path.length - 1]));
  return copy;
}

/** A record with one name spelled in other case, in the same place. */
function renamed(record: Loose, name: string): Loose {
  return Object.fromEntries(Object.entries(record).map(([each, value]) => [each === name ? otherCase(each) : each, value]));
}

interface Change {
  name: string;
  /** the path of the name the change touches, below the root */
  path: Path;
  /** an envelope name was added to the record at `path` */
  added?: string;
  /** the names of the record at `path` were put in another order: these are its names */
  reordered?: string[];
  root: unknown;
}

const REORDERED = "with its names in reverse order";

/** Every one-step change of `root`, at every depth. */
function changesOf(root: unknown): Change[] {
  const out: Change[] = [];
  const visit = (value: unknown, path: Path): void => {
    if (path.length > 0) {
      for (const [what, next] of valuesInsteadOf(value)) {
        out.push({ name: `${at(path)} ${what}`, path, ...(what === REORDERED && isRecord(value) ? { reordered: Object.keys(value) } : {}), root: setAt(root, path, (holder, name) => { holder[name] = next; }) });
      }
    }
    if (Array.isArray(value)) value.forEach((item, index) => visit(item, [...path, index]));
    if (!isRecord(value)) return;
    for (const name of Object.keys(value)) {
      const here = [...path, name];
      out.push({ name: `${at(here)} missing`, path: here, root: setAt(root, here, (holder, key) => { delete holder[key]; }) });
      if (otherCase(name) !== name) {
        const next = renamed(value, name);
        out.push({ name: `${at(here)} named in other letter case`, path: [...path, otherCase(name)], root: path.length === 0 ? next : setAt(root, path, (holder, key) => { holder[key] = next; }) });
      }
      visit(value[name], here);
    }
    for (const name of ENVELOPE_NAMES) {
      if (name in value) continue;
      const next = { ...value, [name]: "x-1" };
      out.push({ name: `${at([...path, name])} added`, path, added: name, root: path.length === 0 ? next : setAt(root, path, (holder, key) => { holder[key] = next; }) });
    }
  };
  visit(root, []);
  return out;
}

/** True when the change is made to the card's envelope, at one of its known paths, and to nothing else. */
function onlyEnvelope(change: Change): boolean {
  if (change.added !== undefined) return change.path.length === 0;
  // another order of names changes nothing when at most one of them is outside the envelope
  if (change.reordered) return change.reordered.filter((name) => !ENVELOPE_PATHS.includes(at([...change.path, name]))).length < 2;
  return ENVELOPE_PATHS.includes(at(change.path));
}

/**
 * A strict repeat of `base` (another id, another time), then that repeat
 * with every one-step change: of its card, of the arguments inside the
 * card, and of the arguments' own spelling.
 */
export function walkedRepeats(base: CaseCard): { other: CaseCard; cases: WalkedCard[] } {
  const other: CaseCard = { ...base, id: "other", at: 2_000 };
  const message = caseMessage(other);
  const card = message.card as Loose;
  const withCard = (next: unknown): Record<string, unknown> => ({ ...message, card: next });
  const cases: WalkedCard[] = changesOf(card).map((change) => ({ name: `card.${change.name}`, message: withCard(change.root), same: onlyEnvelope(change) }));
  const raw = card.toolInput as string;
  for (const change of changesOf(JSON.parse(raw))) {
    cases.push({ name: `card.toolInput: ${change.name}`, message: withCard({ ...card, toolInput: JSON.stringify(change.root) }), same: false });
  }
  cases.push({ name: "card.toolInput spelled with other spacing", message: withCard({ ...card, toolInput: JSON.stringify(JSON.parse(raw), null, 1) }), same: false });
  cases.push({ name: "card.toolInput as a structure instead of text", message: withCard({ ...card, toolInput: JSON.parse(raw) }), same: false });
  return { other, cases };
}

/** A routine run's form, as its conversation holds it: a tree to fill in, and its readable words. */
export function formMessage(id: string, at: number): Record<string, unknown> {
  return {
    id: `w-${id}`,
    role: "bot",
    kind: "widget",
    at,
    text: "Evening drafts to send",
    from: { botId: "bot-one", name: "Bot", color: "green" },
    widget: {
      v: 1,
      root: {
        type: "Card",
        id: "n0",
        children: [
          { type: "Checkbox", id: "n1", name: "draft-1", label: "Reply to the supplier", defaultChecked: true },
          { type: "Checkbox", id: "n2", name: "draft-2", label: "Thank the team", defaultChecked: false },
        ],
        confirm: { label: "Send", action: { type: "submit" } },
      },
    },
  };
}

/** The form as the served waiting list gives it. */
export function formServedItem(id: string, at: number, message: Record<string, unknown> = formMessage(id, at)): ServedWaitingItem {
  return {
    id: `form:w-${id}`, kind: "form", botId: "bot-one", botName: "Bot", threadId: "thread-one", messageId: `w-${id}`, at, ageMs: 0,
    title: "Evening drafts to send", text: "Evening drafts to send", options: [], answerWith: "text", freeText: true, skippable: true, routineName: "Evening drafts", message,
  };
}

/** The form as the Inbox lists it. */
export function formInboxRow(id: string, at: number, message: Record<string, unknown> = formMessage(id, at)): InboxApproval {
  return {
    key: `thread-one:form:w-${id}`, threadId: "thread-one", requestId: `form:w-${id}`, messageId: `w-${id}`, botId: "bot-one", botName: "Bot",
    routineName: "Evening drafts", scope: "mine", kind: "form", at, decidable: true, bulk: "special", message,
  } as InboxApproval;
}

/** A repeat of the form (another message, another time), then that repeat with every one-step change of its tree and of its words. None keeps the group. */
export function walkedForm(): WalkedCard[] {
  const message = formMessage("other", 2_000);
  const cases: WalkedCard[] = changesOf(message.widget).map((change) => ({ name: `widget.${change.name}`, message: { ...message, widget: change.root }, same: false }));
  for (const [what, next] of valuesInsteadOf(message.text)) cases.push({ name: `text ${what}`, message: { ...message, text: next }, same: false });
  return cases;
}
