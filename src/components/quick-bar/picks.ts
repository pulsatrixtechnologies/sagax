import { pickMessages } from "./pick-messages";
import type { PickChip, PickContent, QuickAction } from "./protocol";
import type { HeldPick, Session } from "./session-state";

type PickAction = Extract<QuickAction, { kind: "picked" | "pickEnd" | "unpick" }>;

const words = (value: unknown) => typeof value === "string" ? value.trim() : "";

// The main process read this in another app: the icon stays with the chip, outside the quoted text.
function held(pick: PickContent, pass: unknown): HeldPick | null {
  const app = words(pick?.app);
  const text = words(pick?.text);
  const title = pick?.kind === "element" ? words(pick.title) : "";
  if (!app || (!text && !title)) return null;
  const id = crypto.randomUUID();
  const named = words(pick.window);
  const layer = { ...(named ? { window: named } : {}), ...(Number.isInteger(pass) ? { pass: pass as number } : {}) };
  return pick.kind === "selection" ? { id, kind: "selection", app, icon: pick.icon, text, ...layer } : { id, kind: "element", app, icon: pick.icon, title, text, ...layer };
}

/** A pick belongs to the conversation it was made for: one made for another bot, topic or person is dropped. */
export function holdPicks(session: Session, action: PickAction, viewer: string): Session {
  if (action.kind === "unpick") return { ...session, picks: session.picks?.filter(pick => pick.id !== action.id) };
  if (action.kind === "pickEnd") {
    return { ...session, note: action.reason in pickMessages ? action.reason as keyof typeof pickMessages : undefined };
  }
  const { target } = action;
  const here = viewer === session.viewer && target?.viewer === viewer && target.botId === session.botId &&
    target.threadId === session.threadId;
  const pick = here ? held(action.pick, action.pass) : null;
  if (!pick) return session;
  // A plain click in the point layer takes this pick in place of the ones taken earlier in that same layer.
  const kept = (session.picks ?? []).filter(old => !(action.replace === true && pick.pass !== undefined && old.pass === pick.pass));
  return { ...session, note: undefined, picks: [...kept, pick] };
}

/** A title or a text folded onto one line, the way the chip shows it. */
const folded = (value: string) => value.replace(/\s+/g, " ");

/** The window's title as the message quotes it: left out when it only repeats the element's. */
const windowOf = (pick: HeldPick, title: string) => {
  const named = pick.window ? folded(pick.window) : "";
  return named === title ? "" : named;
};

/** The app, the title of its window when the message names it, then the highlighted text or the element's title. */
export function pickChips(picks: HeldPick[] | undefined): PickChip[] | undefined {
  if (!picks?.length) return;
  return picks.map(pick => {
    const quoted = Boolean(pick.text);
    const title = pick.kind === "element" ? folded(pick.title) : "";
    const window = windowOf(pick, title);
    return { id: pick.id, app: pick.app, ...(window ? { window } : {}), icon: pick.icon, quoted, label: folded(pick.text || title) };
  });
}

/** What was picked goes in front of the person's words as quotes that name the app. */
export function withPicks(text: string, picks: HeldPick[] | undefined): string {
  if (!picks?.length) return text;
  const quote = (pick: HeldPick) => {
    // The title is folded like the chip's label, so a blank line inside it never breaks the quotation.
    const title = pick.kind === "element" ? folded(pick.title) : "";
    const named = windowOf(pick, title);
    const lines = ["**" + pick.app + "**" + (named ? " · " + named : "") + (title ? " · " + title : ""), ...(pick.text ? pick.text.split(/\r?\n/) : [])];
    return lines.map(line => line ? "> " + line : ">").join("\n");
  };
  return picks.map(quote).join("\n\n") + "\n\n" + text;
}
