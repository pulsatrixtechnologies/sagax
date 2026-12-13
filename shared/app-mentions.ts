// A connected app named in a 1:1 chat is preferred for that message only.
// The mention never changes which servers the bot may use.
import { isMentionBoundary, isMentionNameContinuation } from "./mention-boundary.ts";

/** How many app names one message may prefer. */
export const APP_MENTIONS_MAX = 5;

export interface ConnectedApp {
  slug: string;
  label: string;
}

/** The token typed after @. A label with a space cannot survive the mention
 * parser, so the slug is the token then. */
export function appMentionToken(app: ConnectedApp): string {
  const label = app.label.trim();
  if (/^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u.test(label)) return label;
  const slug = app.slug.trim();
  return /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u.test(slug) ? slug : "";
}

/** Apps this bot may already use, minus names a bot or a person already owns.
 * `granted` null means every connected app (the bot has no list of its own).
 * An empty list means none. */
export function appsTheBotMayUse(
  connected: readonly ConnectedApp[],
  granted: readonly string[] | null | undefined,
  takenNames: readonly string[],
): ConnectedApp[] {
  const taken = new Set(takenNames.map((name) => name.trim().toLowerCase()).filter(Boolean));
  const allowed = granted == null
    ? connected
    : connected.filter((app) => granted.includes(app.slug));
  const seen = new Set<string>();
  const out: ConnectedApp[] = [];
  for (const app of allowed) {
    const token = appMentionToken(app);
    if (!token || seen.has(app.slug)) continue;
    if (taken.has(token.toLowerCase()) || taken.has(app.slug.toLowerCase()) || taken.has(app.label.trim().toLowerCase())) continue;
    seen.add(app.slug);
    out.push(app);
  }
  return out;
}

/** A mention never adds a server or a grant. The same value comes back. */
export function grantsAfterMention<T>(grants: T): T {
  return grants;
}

/** Apps named in the text that this bot may already use, at most APP_MENTIONS_MAX.
 * A name it may not use is dropped. */
export function taggedAllowedApps(text: string, allowed: readonly ConnectedApp[]): ConnectedApp[] {
  const found: ConnectedApp[] = [];
  const seen = new Set<string>();
  let at = -1;
  while ((at = text.indexOf("@", at + 1)) !== -1) {
    if (!isMentionBoundary(text, at)) continue;
    const rest = text.slice(at + 1);
    const app = allowed.find((candidate) => {
      const token = appMentionToken(candidate);
      return token.length > 0
        && rest.slice(0, token.length).toLowerCase() === token.toLowerCase()
        && !isMentionNameContinuation(rest.slice(token.length));
    });
    if (!app || seen.has(app.slug)) continue;
    seen.add(app.slug);
    found.push(app);
    if (found.length >= APP_MENTIONS_MAX) break;
  }
  return found;
}

/** A client-sent list grants nothing outside `allowed`. Null is a malformed
 * list and grants nothing. */
export function appsFromClient(claimed: readonly string[] | null | undefined, allowed: readonly string[]): string[] {
  if (claimed == null) return [];
  const ok = new Set(allowed);
  const out: string[] = [];
  for (const slug of claimed) {
    if (typeof slug !== "string" || !ok.has(slug) || out.includes(slug)) continue;
    out.push(slug);
    if (out.length >= APP_MENTIONS_MAX) break;
  }
  return out;
}

/** Note for this message only. Empty when nothing was named. */
export function appMentionPrompt(slugs: readonly string[]): string {
  if (!slugs.length) return "";
  return `The person named ${slugs.join(", ")} for this message. Prefer those tools first. Naming an app grants no new access.`;
}
