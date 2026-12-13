import type { LiveMediaState } from "./live-media-state";

export const HEARD_CHARS = 160;

// Only display state crosses a transport boundary. The authorized thread
// supplies history. Never submit captions as a new message or tool request.
export class LiveCallRecovery {
  voice?: string;
  callId?: string;
  unfinished = "";
  closing?: Promise<void>;

  restore(state: LiveMediaState) {
    return { muted: state.muted, caption: state.caption, heard: this.unfinished, startedAt: state.startedAt };
  }

  observe(type: unknown, delta: unknown) {
    if (type === "session.output_transcript.delta") this.unfinished = "";
    if (type === "session.input_transcript.delta" && typeof delta === "string") {
      this.unfinished = (this.unfinished + delta).slice(-HEARD_CHARS);
    }
  }
}
