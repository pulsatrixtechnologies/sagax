// The provider writes plain choices in the same reply. Keep this envelope out
// of the transcript and runtime text, including when a delta splits a marker.
import { FOLLOW_UP_SUGGESTIONS_KEY, type UserPreferences } from "../../shared/user-preferences.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";

const OPEN = "<next>";
const CLOSE = "</next>";

export const FOLLOW_UP_PROMPT =
  ` End with ${OPEN}2-3 user asks, one/line${CLOSE} if useful.`;

export function followUpPromptPart(enabled: boolean) {
  return { id: "follow-up-suggestions", label: "Follow-up suggestions", text: enabled ? FOLLOW_UP_PROMPT : "" };
}

export function followUpPreferenceAccess(deps: {
  localPrincipal: () => string;
  read: (person: string) => UserPreferences;
  save: (person: string, update: UserPreferences) => void;
}) {
  return {
    enabled(person: string | undefined) {
      return deps.read(person || deps.localPrincipal())[FOLLOW_UP_SUGGESTIONS_KEY] !== "off";
    },
    note(speaker: TurnSpeaker, value: unknown) {
      if (value !== "on" && value !== "off") return;
      const person = speaker.origin === "person" ? speaker.principalId
        : speaker.origin === "operator" ? deps.localPrincipal() : undefined;
      if (!person || (deps.read(person)[FOLLOW_UP_SUGGESTIONS_KEY] ?? "on") === value) return;
      deps.save(person, { [FOLLOW_UP_SUGGESTIONS_KEY]: value });
    },
  };
}

export function splitFollowUpSuggestions(raw: string): { text: string; suggestions?: string[] } {
  let text = "";
  let cursor = 0;
  for (let start = raw.indexOf(OPEN); start !== -1; start = raw.indexOf(OPEN, cursor)) {
    text += raw.slice(cursor, start);
    const end = raw.indexOf(CLOSE, start + OPEN.length);
    if (end === -1) return { text: text.trimEnd() };
    cursor = end + CLOSE.length;
    if (!raw.slice(cursor).trim()) {
      const lines = raw.slice(start + OPEN.length, end).split(/\r?\n/)
        .map((line) => line.trim().replace(/^(?:[-*] |\d+[.)] )/, ""))
        .filter((line) => line && !/[\p{Cc}\p{Zl}\p{Zp}<>]/u.test(line));
      const suggestions = [...new Set(lines)].slice(0, 3);
      return { text: text.trimEnd(), ...(suggestions.length ? { suggestions } : {}) };
    }
  }
  return { text: text + raw.slice(cursor) };
}

/** Keep at most one marker prefix between deltas. The block's content only
 * needs to be read once, from the completed item. */
export class FollowUpTextStream {
  private marker = OPEN;
  private pending = "";

  feed(delta: string): string {
    let remaining = this.pending + delta;
    let visible = "";
    this.pending = "";
    while (remaining) {
      const index = remaining.indexOf(this.marker);
      if (index === -1) {
        let tail = Math.min(remaining.length, this.marker.length - 1);
        while (tail > 0 && !this.marker.startsWith(remaining.slice(-tail))) tail -= 1;
        const cut = remaining.length - tail;
        if (this.marker === OPEN) visible += remaining.slice(0, cut);
        this.pending = remaining.slice(cut);
        break;
      }
      if (this.marker === OPEN) visible += remaining.slice(0, index);
      remaining = remaining.slice(index + this.marker.length);
      this.marker = this.marker === OPEN ? CLOSE : OPEN;
    }
    return visible;
  }

  get buffering(): boolean {
    return this.marker === CLOSE || Boolean(this.pending);
  }

  finish(): string {
    return this.marker === OPEN && !this.pending.startsWith("<nex") ? this.pending : "";
  }
}
