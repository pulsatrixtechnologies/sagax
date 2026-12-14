import { describe, expect, it, vi } from "vitest";
import { FOLLOW_UP_SUGGESTIONS_KEY, type UserPreferences } from "../../shared/user-preferences.ts";
import { assistantTranscript } from "../../shared/client-cancel.ts";
import { createFollowUpPreferenceHost } from "../index-leaves/followUpPreferenceHost.ts";
import type { PersonPreferences } from "../people/user-preferences.ts";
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
  // The same XML is ordinary reply text when the turn omitted the instruction.
  it("keeps even a complete trailer when follow-ups are off", async () => {
    const raw = `${visible}\n${trailer}`;
    const bus = new EventBus(() => {}, () => false);
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => seen.push(event));
    bus.publish(delta(raw));
    bus.publish(complete(raw));
    await bus.flush();
    expect(seen).toMatchObject([{ delta: raw }, { text: raw }]);
  });

  // Enable parsing for this thread to exercise the production opt-in path.
  it.each([false, true])("strips the trailer before the public transcript, logs and bot replay (separate item: %s)", async (separate) => {
    const { host, rows, spoken, persist } = transcriptFixture();
    const logs: string[] = [];
    const bus = new EventBus((_path, lines) => { logs.push(lines); }, (thread) => thread === base.threadId);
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
  // The settings route and the sender now share one store wrapper. Both
  // writes must still reach the person's other devices through the save hook.
  it("shares preference updates from the route and the speaker", () => {
    const row: PersonPreferences = { stored: true, preferences: {}, updatedAt: null };
    const save = vi.fn((_person: string, write: () => PersonPreferences) => write());
    const { followUpPreference, syncedPreferenceStore } = createFollowUpPreferenceHost({
      load: vi.fn(), remove: vi.fn(), get: () => row, promptPins: () => [],
      put: (_person, input) => Object.assign(row, { preferences: input }),
      merge: (_person, set) => { Object.assign(row.preferences, set); return row; },
    }, save, () => "ada");
    syncedPreferenceStore.put("ada", { [FOLLOW_UP_SUGGESTIONS_KEY]: "off" });
    expect(followUpPreference.enabled(undefined)).toBe(false);
    followUpPreference.note({ origin: "operator" }, "on");
    expect(syncedPreferenceStore.get("ada").preferences[FOLLOW_UP_SUGGESTIONS_KEY]).toBe("on");
    expect(save.mock.calls.map(([person]) => person)).toEqual(["ada", "ada"]);
  });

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
