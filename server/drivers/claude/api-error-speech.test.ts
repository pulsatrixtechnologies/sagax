// A call used to read Claude's api-error line aloud ("API Error: Request
// timed out.") because those words streamed as assistant text before the
// assistant frame classified them. The turn then recovered, after a silence.
// The call says the recovery, never the timeout.
import { afterEach, describe, expect, it, vi } from "vitest";

import { voiceTimeoutQuietLine, withheldApiErrorSpeech } from "../../../shared/api-error-speech.ts";
import { handleClaudeContent } from "./stream-content.ts";

function run(frames: Record<string, unknown>[], turn: Record<string, unknown>) {
  const events: Array<Record<string, unknown>> = [];
  const ctx = {
    session: { toolNames: new Map(), turn, configDir: null },
    threadId: "t1",
    emit: (event: Record<string, unknown>) => events.push(event),
    base: () => ({ eventId: "e", provider: "claude", threadId: "t1", turnId: "turn-1", createdAt: "now" }),
    currentTurnId: () => "turn-1",
    support: { extractMcpImages: () => [] },
  };
  for (const frame of frames) handleClaudeContent(ctx as never, frame);
  return events;
}

const delta = (text: string) => ({
  type: "stream_event",
  event: { type: "content_block_delta", delta: { type: "text_delta", text } },
});

const assistant = (text: string, extra: Record<string, unknown> = {}) => ({
  type: "assistant",
  message: { content: [{ type: "text", text }] },
  ...extra,
});

describe("a voice call does not speak an API timeout that recovers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("streams the real answer and keeps the timeout off the spoken text", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const turn = {
      steps: [],
      pendingSteers: new Set(),
      input: { keepWarm: true },
      latency: { start: Date.now() - 1_200, promptAt: Date.now() - 800 },
    };
    const events = run([
      delta("API"),
      delta(" Error: Request timed out."),
      assistant("API Error: Request timed out.", { is_api_error_message: true, error: "unknown" }),
      delta("The backup finished."),
      assistant("The backup finished."),
    ], turn);
    const spoken = events.filter((event) => event.type === "content.delta" && event.streamKind === "assistant_text").map((event) => event.delta).join("");
    expect(spoken).toBe("The backup finished.");
    expect(withheldApiErrorSpeech(spoken)).toBe(false);
    expect(events.some((event) => event.type === "runtime.error")).toBe(true);
    expect(events.some((event) => event.type === "item.completed" && event.itemType === "assistant_text" && event.text === "The backup finished.")).toBe(true);
    expect(warn.mock.calls.some((call) => String(call[0]).includes("step=engine-api-timeout"))).toBe(true);
  });

  it("still speaks an ordinary answer, including one that starts with A", () => {
    const events = run([
      delta("A"),
      delta(" pineapple is ready."),
      assistant("A pineapple is ready."),
    ], { steps: [], pendingSteers: new Set() });
    const spoken = events.filter((event) => event.type === "content.delta" && event.streamKind === "assistant_text").map((event) => event.delta).join("");
    expect(spoken).toBe("A pineapple is ready.");
  });

  it("still speaks a real answer that starts with the words API Error", () => {
    const text = "API Error codes are listed in the handbook.";
    const events = run([delta(text), assistant(text)], { steps: [], pendingSteers: new Set() });
    const spoken = events.filter((event) => event.type === "content.delta" && event.streamKind === "assistant_text").map((event) => event.delta).join("");
    expect(spoken).toBe(text);
    expect(events.some((event) => event.type === "runtime.error")).toBe(false);
  });

  it("names the handshake step and the wait, without the error words", () => {
    expect(voiceTimeoutQuietLine("realtime-handshake", 5_000)).toBe("[voice-call] timeout not spoken step=realtime-handshake after 5000ms");
    expect(voiceTimeoutQuietLine("engine-api-timeout", undefined)).toBe("[voice-call] timeout not spoken step=engine-api-timeout after ?ms");
    expect(withheldApiErrorSpeech("API Error: Request timed out.")).toBe(true);
    expect(withheldApiErrorSpeech("The backup finished.")).toBe(false);
  });
});
