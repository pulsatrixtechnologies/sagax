import { pickMessages } from "./pickTarget";
import type { PickChip, PickContent, QuickAction } from "./protocol";
import type { Session } from "./session";

export type HeldPick = PickContent & { id: string };
type PickAction = Extract<QuickAction, { kind: "picked" | "pickEnd" | "unpick" }>;

const words = (value: unknown) => typeof value === "string" ? value.trim() : "";

// The main process read this in another app: keep only an app's name with a title or a text.
function held(pick: PickContent): HeldPick | null {
  const app = words(pick?.app);
  const text = words(pick?.text);
  const title = pick?.kind === "element" ? words(pick.title) : "";
  if (!app || (!text && !title)) return null;
  const id = crypto.randomUUID();
  return pick.kind === "selection" ? { id, kind: "selection", app, text } : { id, kind: "element", app, title, text };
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
  const pick = here ? held(action.pick) : null;
  return pick ? { ...session, note: undefined, picks: [...session.picks ?? [], pick] } : session;
}

/** The highlighted text when there is one, else the element's title. */
export function pickChips(picks: HeldPick[] | undefined): PickChip[] | undefined {
  if (!picks?.length) return;
  return picks.map(pick => {
    const quoted = Boolean(pick.text);
    return { id: pick.id, app: pick.app, quoted, label: (pick.text || (pick.kind === "element" ? pick.title : "")).replace(/\s+/g, " ") };
  });
}

/** What was picked goes in front of the person's words as quotes that name the app. */
export function withPicks(text: string, picks: HeldPick[] | undefined): string {
  if (!picks?.length) return text;
  const quote = (pick: HeldPick) => {
    const title = pick.kind === "element" ? pick.title : "";
    const lines = [`**${pick.app}**` + (title ? " · " + title : ""), ...(pick.text ? pick.text.split(/\r?\n/) : [])];
    return lines.map(line => line ? "> " + line : ">").join("\n");
  };
  return picks.map(quote).join("\n\n") + "\n\n" + text;
}
