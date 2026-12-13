import { useEffect, useRef } from "react";
import { composerGroupSlashTrigger, composerSlashTrigger, goalTextFromComposer } from "@/lib/composer-commands";
import { currentDraftText } from "@/lib/drafts";
import type { GroupCommandMember } from "../../../shared/harness-commands";
import { mentionQueryAt } from "./mentionQueryAt";

/** What a keystroke can change in the composer chrome, besides the letters
 * themselves. Emptiness is not here: the send button reads that on its own,
 * so the first character does not render the model chip. */
export interface ComposerChromeRead {
  draftId: string;
  caret: number;
  group?: { dm?: boolean } | null;
  members: readonly GroupCommandMember[];
  channelMode: "chat" | "goal";
  images: (message: string, mode: "chat" | "goal") => boolean;
}

export function composerTypingKey(read: ComposerChromeRead): string {
  const text = currentDraftText(read.draftId);
  const room = Boolean(read.group && !read.group.dm);
  const typedGoal = (read.group && !read.group.dm) || !read.group ? goalTextFromComposer(text) : null;
  const mode = typedGoal !== null ? "goal" : read.channelMode;
  const images = read.images(typedGoal ?? text, mode) ? "1" : "0";
  const groupSlash = room ? composerGroupSlashTrigger(text, read.caret, read.members) : null;
  const slash = room ? groupSlash?.trigger ?? null : composerSlashTrigger(text, read.caret);
  const mention = mentionQueryAt(text, read.caret);
  const slashPart = slash ? `${groupSlash?.botId ?? ""}@${slash.start}:${slash.query}` : "";
  const mentionPart = mention ? `${mention.start}:${mention.query}` : "";
  return `${typedGoal !== null ? "g" : ""}${images}|${slashPart}|${mentionPart}`;
}

const binders = new Map<string, () => string>();
const keys = new Map<string, string>();
const listeners = new Map<string, Set<() => void>>();

export function currentComposerChrome(id: string): string {
  return keys.get(id) ?? "";
}

export function subscribeComposerChrome(id: string, listener: () => void): () => void {
  const set = listeners.get(id) ?? new Set();
  set.add(listener);
  listeners.set(id, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(id);
  };
}

export function refreshComposerChrome(id: string): void {
  const compute = binders.get(id);
  if (!compute) return;
  const next = compute();
  if (keys.get(id) === next) return;
  keys.set(id, next);
  for (const listener of listeners.get(id) ?? []) listener();
}

export function bindComposerTextChrome(id: string, compute: () => string): () => void {
  binders.set(id, compute);
  const next = compute();
  const prev = keys.get(id);
  keys.set(id, next);
  if (prev !== next) {
    for (const listener of listeners.get(id) ?? []) listener();
  }
  return () => {
    if (binders.get(id) === compute) binders.delete(id);
  };
}

/** Seeds the chrome key after paint and keeps it current. A plain key that
 * does not move a menu, goal, or image affordance does not render the shell. */
export function useComposerChromeBind(draftId: string, read: () => ComposerChromeRead): void {
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => bindComposerTextChrome(draftId, () => composerTypingKey(readRef.current())), [draftId]);
}
