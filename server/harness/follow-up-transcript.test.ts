import { describe, expect, it, vi } from "vitest";
import { FOLLOW_UP_SUGGESTIONS_KEY, type UserPreferences } from "../../shared/user-preferences.ts";
import { assistantTranscript } from "../../shared/client-cancel.ts";
import { followUpPreferenceAccess, followUpPromptPart } from "../messages/follow-up-suggestions.ts";
import { promptWithReply, transcriptText } from "../messages/replies.ts";
import { runRuntimeEventPreamble } from "../runtime-events/preamble.ts";
import { handleItemEvents } from "../runtime-events/items.ts";
import { EventBus, withoutPrivateFields } from "./bus.ts";
import type { RuntimeEvent } from "../contracts.ts";
import type { Message } from "../store.ts";

const base = { provider: "codex" as const, threadId: "nimbus", turnId: "turn-1", createdAt: new Date(0).toISOString() };
const visible = "The ticket is open.";
const choices = ["Log the time", "Close the ticket", "Draft a note"];
const trailer = `<next>\n${choices.join("\n")}\nLog the time\nFourth option\n</next>`;
const complete = (text: string): RuntimeEvent =>
  ({ ...base, eventId: "complete", type: "item.completed", itemType: "assistant_text", text });
const delta = (text: string): RuntimeEvent =>
  ({ ...base, eventId: "delta", type: "content.delta", streamKind: "assistant_text", delta: text });

function transcriptFixture() {
  const rows: Message[] = [];
  const spoken = new Map();
  const persist = vi.fn((_: string, fields: Omit<Message, "at" | "id">) => {
    const row = { ...fields, id: String(rows.length), at: rows.length };
    rows.push(row);
    return row;
  });
  const bot = { id: "bot", threadId: base.threadId };
  const host = {
    store: {
      appendMessage: persist, botByThread: () => bot, activePath: () => rows,
      patchMessage: (_: string, id: string, patch: Partial<Message>) => Object.assign(rows.find((row) => row.id === id)!, patch),
    },
    botForThread: () => bot, lastReply: spoken, assistantTranscript, withoutPrivateFields,
    appPiecesByThread: new Map(), cancelledVoiceTurns: new Map(), directRequestOwners: new Map(),
    groupGoalCoordinatorTurns: new Map(), groupGoalCoordinatorTurnForEvent: () => undefined,
    turnRunByThread: new Map(), localVmThreadTargets: new Map(), relayStreams: new Map(),
    liveTurnByThread: new Map(), handoffs: { onEvent: () => {} }, voiceLatency: { mark: () => {} },
    soloGoals: { noteReply: () => null }, finishUntilRuns: { noteReply: () => {} },
    turnReplyRepeats: { repeated: () => false }, shouldIgnoreProviderEvent: () => false,
    citeAppFigures: (text: string) => text, dashFreeReply: (text: string) => text,
    recordLinksInReply: (text: string) => text, echoesOwnReaction: () => false, broadcast: vi.fn(),
  };
  return { host, rows, spoken, persist };
}

describe("follow-ups in the provider reply", () => {
  it.each([false, true])("strips the trailer before the public transcript, logs and bot replay (separate item: %s)", async (separate) => {
    const { host, rows, spoken, persist } = transcriptFixture();
    const logs: string[] = [];
    const bus = new EventBus((_path, lines) => { logs.push(lines); });
    bus.subscribe((event) => {
      const ctx = runRuntimeEventPreamble(event, host);
      if (ctx) handleItemEvents(event, ctx, host);
    });
    bus.publish(delta(visible));
    if (separate) bus.publish(complete(visible));
    bus.publish(delta("\n<ne"));
    bus.publish({ ...base, eventId: "usage", type: "runtime.notice", message: "Working" } as RuntimeEvent);
    bus.publish(delta("xt>\nLog the time\n"));
    bus.publish(delta("Close the ticket\n</next>"));
    bus.publish(complete(separate ? trailer : `${visible}\n${trailer}`));
    await bus.flush();

    expect(persist).toHaveBeenCalledTimes(1);
    expect(rows[0]).toMatchObject({ text: visible, followUpSuggestions: choices });
    expect(spoken.get(base.threadId)).toBe(visible);
    expect(transcriptText(rows[0]!, new Map())).toBe(visible);
    expect(promptWithReply("What next?", rows[0]!)).toContain(visible);
    expect(promptWithReply("What next?", rows[0]!)).not.toContain(choices[0]);
    expect(JSON.stringify(host.broadcast.mock.calls) + logs.join("")).not.toMatch(/<next>|Log the time|Close the ticket/);
  });
});

describe("the person's follow-up prompt preference", () => {
  it("defaults on and uses the speaker's own saved choice", () => {
    const people = new Map<string, UserPreferences>();
    const pref = followUpPreferenceAccess({
      localPrincipal: () => "ada",
      read: (person) => people.get(person) ?? {},
      save: (person, update) => { people.set(person, update); },
    });
    expect(followUpPromptPart(pref.enabled(undefined)).text).toContain("<next>");
    pref.note({ origin: "operator" }, "off");
    expect(people.get("ada")).toEqual({ [FOLLOW_UP_SUGGESTIONS_KEY]: "off" });
    expect(followUpPromptPart(pref.enabled("ada")).text).toBe("");
    expect(followUpPromptPart(pref.enabled("wren")).text).toContain("<next>");
    pref.note({ origin: "person", principalId: "wren" }, "off");
    pref.note({ origin: "operator" }, "on");
    expect(pref.enabled("wren")).toBe(false);
    expect(pref.enabled(undefined)).toBe(true);
  });

  it("keeps the default when the speaker has no preference record", () => {
    // A paired member with chat access only speaks as a legacy person key.
    // The preference store refuses that key. Reading it while the prompt is
    // built used to throw, so the turn never started its engine.
    const save = vi.fn(() => { throw new Error("should not save"); });
    const pref = followUpPreferenceAccess({
      localPrincipal: () => { throw new Error("not a person"); },
      read: () => { throw Object.assign(new Error("not a person"), { status: 403 }); },
      save,
    });
    expect(pref.enabled("p_legacy")).toBe(true);
    expect(pref.enabled(undefined)).toBe(true);
    expect(() => pref.note({ origin: "person", principalId: "p_legacy" }, "off")).not.toThrow();
    expect(() => pref.note({ origin: "operator" }, "off")).not.toThrow();
    expect(save).not.toHaveBeenCalled();
  });
});
