// The provider writes plain choices in the same reply. Keep this envelope out
// of the transcript and runtime text, including when a delta splits a marker.
import { FOLLOW_UP_SUGGESTIONS_KEY, type UserPreferences } from "../../shared/user-preferences.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";

const OPEN = "<next>";
const CLOSE = "</next>";

export const FOLLOW_UP_PROMPT =
  ` If useful end:\n${OPEN}2-3 user asks, one/line${CLOSE}`;

// Keep the actual turn's opt-in alongside its existing per-thread measurements.
// Reading preferences again during delivery could change the grammar mid-reply.
// `images: false` (an engine that takes no pictures) rides along so delivery
// can drop suggestions that name a picture; unknown (absent) never filters.
export function turnPromptMetadata(prompt: { stable: string; volatile: string; volatileSections?: readonly { id: string }[] }, summaryFollowUpBotId?: string, images?: boolean) {
  return {
    ...(summaryFollowUpBotId ? { summaryFollowUpBotId } : {}),
    ...(images === false ? { images: false } : {}),
    stable: Buffer.byteLength(prompt.stable),
    volatile: Buffer.byteLength(prompt.volatile),
    followUps: prompt.volatileSections?.some(({ id }) => id === "follow-up-suggestions") ?? false,
  };
}

export function followUpPromptPart(enabled: boolean) {
  return { id: "follow-up-suggestions", label: "Follow-up suggestions", text: enabled ? FOLLOW_UP_PROMPT : "" };
}

/** No row means the default (on). A paired chat token speaks as a legacy
 * person key, and the preference store refuses that key. The refusal must
 * not escape: it is read while the turn's prompt is built, and a throw
 * there stops the engine before it starts. */
function storedPreferences(read: (person: string) => UserPreferences, person: string): UserPreferences | undefined {
  try {
    return read(person);
  } catch {
    return undefined;
  }
}

export function followUpPreferenceAccess(deps: {
  localPrincipal: () => string;
  read: (person: string) => UserPreferences;
  save: (person: string, update: UserPreferences) => void;
}) {
  const personOf = (speaker: TurnSpeaker): string | undefined => {
    if (speaker.origin === "person") return speaker.principalId;
    if (speaker.origin !== "operator") return undefined;
    try {
      return deps.localPrincipal();
    } catch {
      return undefined;
    }
  };
  return {
    enabled(person: string | undefined) {
      const id = person || personOf({ origin: "operator" });
      if (!id) return true;
      const stored = storedPreferences(deps.read, id);
      return !stored || stored[FOLLOW_UP_SUGGESTIONS_KEY] !== "off";
    },
    note(speaker: TurnSpeaker, value: unknown) {
      if (value !== "on" && value !== "off") return;
      const person = personOf(speaker);
      if (!person) return;
      const stored = storedPreferences(deps.read, person);
      if (!stored || (stored[FOLLOW_UP_SUGGESTIONS_KEY] ?? "on") === value) return;
      deps.save(person, { [FOLLOW_UP_SUGGESTIONS_KEY]: value });
    },
  };
}

/** A line that names a picture (English or French) asks the person to send
 * one. A model whose engine takes no pictures can never open it, and its
 * composer refuses one, so such a suggestion never reaches that model. */
const PICTURE_LINE = /\b(?:image[s]?|photo[s]?|photograph[s]?|picture[s]?|screenshot[s]?|selfie[s]?|capture\s+d?\s*['’]?\s*[eé]?cran)\b/iu;

/** What survives for this turn's model: every line, minus the picture asks
 * when the engine says `false`. An absent flag means unknown, never a no. */
export function keptFollowUpSuggestions(lines: readonly string[], images: boolean | undefined): string[] {
  return images === false ? lines.filter((line) => !PICTURE_LINE.test(line)) : [...lines];
}

function choices(trailer: string, images?: boolean): string[] | undefined {
  const block = trailer.trimEnd();
  if (!block.startsWith(OPEN) || !block.endsWith(CLOSE)) return;
  const lines = block.slice(OPEN.length, -CLOSE.length).split(/\r?\n/)
    .map((line) => line.trim().replace(/^(?:[-*] |\d+[.)] )/, "").trim())
    .filter(Boolean);
  if (lines.some((line) => /[\p{Cc}\p{Zl}\p{Zp}<>]/u.test(line))) return;
  const kept = keptFollowUpSuggestions([...new Set(lines)], images);
  if (kept.length >= 2) return kept.slice(0, 3);
}

/** A shorter run or the other fence character cannot end a Markdown sample. */
function nextFence(line: string, fence: string): string {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.trimEnd());
  if (!match) return fence;
  const run = match[1]!;
  if (fence) return run.startsWith(fence) && !match[2] ? "" : fence;
  return run.startsWith("`") && match[2]!.includes("`") ? "" : run;
}

/** Only a line-start marker outside code can begin a trailer. Hold that
 * candidate until the item ends. A later marker supersedes it, and any
 * prose after a close makes the earlier block literal again. */
export class FollowUpTextStream {
  private readonly images: boolean | undefined;
  private fence = "";
  private line = "";
  private pending = "";
  private closed = false;
  private emitted = 0;

  constructor(images: boolean | undefined = undefined) {
    this.images = images;
  }

  feed(delta: string): string {
    let visible = "";
    for (const part of delta.split(/(?<=\n)/)) {
      if (!part) continue;
      if (this.closed && part.trim()) {
        visible += this.pending;
        this.pending = "";
        this.closed = false;
      }
      const previousLength = this.line.length;
      this.line += part;
      const candidate = !this.fence && (OPEN.startsWith(this.line) || this.line.startsWith(OPEN));
      if (candidate && previousLength < OPEN.length && this.line.length >= OPEN.length) {
        visible += this.pending;
        this.pending = "";
      }
      if (!candidate && !this.pending) {
        visible += this.line.slice(this.emitted);
        this.emitted = this.line.length;
      }
      if (part.endsWith("\n")) {
        this.pending += this.line.slice(this.emitted);
        this.fence = nextFence(this.line, this.fence);
        if (this.fence && this.pending) {
          visible += this.pending;
          this.pending = "";
        }
        if (this.pending && this.line.includes(CLOSE)) this.closed = true;
        this.line = "";
        this.emitted = 0;
      }
    }
    return visible;
  }

  finish(): { text: string; suggestions?: string[] } {
    const trailer = this.pending + this.line.slice(this.emitted);
    const suggestions = choices(trailer, this.images);
    return suggestions ? { text: "", suggestions } : { text: trailer };
  }
}

export function splitFollowUpSuggestions(raw: string, images?: boolean): { text: string; suggestions?: string[] } {
  const stream = new FollowUpTextStream(images);
  const visible = stream.feed(raw);
  const tail = stream.finish();
  return tail.suggestions ? { text: visible.replace(/\r?\n$/, ""), suggestions: tail.suggestions } : { text: visible + tail.text };
}
