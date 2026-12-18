// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { useComposerKeyDown } from "./useComposerKeyDown";

it("reveals the next list marker when Enter fills another row", () => {
  const field = document.createElement("textarea");
  field.value = "1. Rain\n2. Wind";
  field.setSelectionRange(field.value.length, field.value.length);
  Object.defineProperties(field, { clientHeight: { value: 44 }, scrollHeight: { value: 66 } });
  const handler = useComposerKeyDown({
    draftId: "weather", sendKey: "mod-enter", setCaret: vi.fn(),
    editText: (text) => { field.value = text; },
    commandPickerOpen: false, mentionPickerOpen: false, commandCandidates: [], candidates: [],
    highlight: 0, setHighlight: vi.fn(), pickCommand: vi.fn(), pickMention: vi.fn(),
    slash: null, mention: null, setDismissedSlashAt: vi.fn(), setDismissedAt: vi.fn(),
    recording: false, busy: false, locked: false, interruptTurn: vi.fn(),
    canSteer: false, steerAgainUntilRef: { current: 0 }, pendingCount: 0, steerQueued: vi.fn(),
    send: vi.fn(), dictation: { stop: vi.fn() }, micHold: { current: null },
    pressMic: vi.fn(), toggleMic: vi.fn(), parsesGoal: false, acceptsPinnedAnswer: false,
  });
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frame(0));
  try {
    handler({ key: "Enter", nativeEvent: new KeyboardEvent("keydown", { key: "Enter" }),
      currentTarget: field, preventDefault: vi.fn() } as unknown as Parameters<typeof handler>[0]);
    expect(field.value).toBe("1. Rain\n2. Wind\n3. ");
    expect(field.selectionEnd).toBe(field.value.length);
    expect(field.scrollTop).toBe(22);
  } finally {
    vi.unstubAllGlobals();
  }
});

// D-20261214-002 (#7927): Tab in an empty message box sends the first
// follow-up choice shown under the latest reply. Any other Tab is left to the
// browser, which moves focus as before.
it.each([
  ["an empty box with a choice shown", "", {}, true, true],
  ["an empty box with no choice shown", "", {}, false, false],
  ["a box that holds text", "My own words", {}, true, false],
  ["a box that holds only spaces is still empty", "  ", {}, true, true],
  // text the send button does not count yet is still text in the box
  ["a box that holds a goal command with no words yet", "/goal ", {}, true, false],
  ["a repeat arriving at fresh choices", "", { repeat: true }, true, false],
  ["Shift held", "", { shiftKey: true }, true, false],
  ["Ctrl held", "", { ctrlKey: true }, true, false],
  ["Alt held", "", { altKey: true }, true, false],
  ["the Command key held", "", { metaKey: true }, true, false],
] as const)("Tab with %s", (_case, text, modifiers, shown, taken) => {
  const field = document.createElement("textarea");
  field.value = text;
  const sendSuggestion = vi.fn(() => shown);
  const handler = useComposerKeyDown({
    draftId: "tab-key", sendKey: "enter", setCaret: vi.fn(), editText: vi.fn(),
    commandPickerOpen: false, mentionPickerOpen: false, commandCandidates: [], candidates: [],
    highlight: 0, setHighlight: vi.fn(), pickCommand: vi.fn(), pickMention: vi.fn(),
    slash: null, mention: null, setDismissedSlashAt: vi.fn(), setDismissedAt: vi.fn(),
    recording: false, busy: false, locked: false, interruptTurn: vi.fn(),
    canSteer: false, steerAgainUntilRef: { current: 0 }, pendingCount: 0, steerQueued: vi.fn(),
    send: vi.fn(), dictation: { stop: vi.fn() }, micHold: { current: null },
    pressMic: vi.fn(), toggleMic: vi.fn(), parsesGoal: true, acceptsPinnedAnswer: false,
    sendSuggestion,
  });
  const preventDefault = vi.fn();
  handler({ key: "Tab", ...modifiers, nativeEvent: new KeyboardEvent("keydown", { key: "Tab", ...modifiers }),
    currentTarget: field, preventDefault } as unknown as Parameters<typeof handler>[0]);
  expect(preventDefault).toHaveBeenCalledTimes(taken ? 1 : 0);
  // a Tab that is not for a suggestion never even asks for one
  if (text.trim() || Object.keys(modifiers).length) expect(sendSuggestion).not.toHaveBeenCalled();
});

// M-20261216-012, lot L2b (D-20261216-036): with the message-box suggestion
// on, Escape hides the shown suggestion instead of stopping a turn; a box
// that offers none keeps Escape's old behaviour.
it.each([
  ["a shown suggestion while the bot works", true, true],
  ["no suggestion shown", false, false],
] as const)("Escape with %s", (_case, offers, taken) => {
  const field = document.createElement("textarea");
  const dismissSuggestion = vi.fn(() => offers);
  const interruptTurn = vi.fn();
  const handler = useComposerKeyDown({
    draftId: "escape-key", sendKey: "enter", setCaret: vi.fn(), editText: vi.fn(),
    commandPickerOpen: false, mentionPickerOpen: false, commandCandidates: [], candidates: [],
    highlight: 0, setHighlight: vi.fn(), pickCommand: vi.fn(), pickMention: vi.fn(),
    slash: null, mention: null, setDismissedSlashAt: vi.fn(), setDismissedAt: vi.fn(),
    recording: false, busy: true, locked: false, interruptTurn,
    canSteer: false, steerAgainUntilRef: { current: 0 }, pendingCount: 0, steerQueued: vi.fn(),
    send: vi.fn(), dictation: { stop: vi.fn() }, micHold: { current: null },
    pressMic: vi.fn(), toggleMic: vi.fn(), parsesGoal: false, acceptsPinnedAnswer: false,
    dismissSuggestion,
  });
  const preventDefault = vi.fn();
  handler({ key: "Escape", nativeEvent: new KeyboardEvent("keydown", { key: "Escape" }),
    currentTarget: field, preventDefault } as unknown as Parameters<typeof handler>[0]);
  expect(dismissSuggestion).toHaveBeenCalledTimes(1);
  // both paths consume the key: the suggestion hides, or the turn stops
  expect(preventDefault).toHaveBeenCalledTimes(1);
  // a shown suggestion hides instead of stopping the turn; otherwise Escape
  // keeps its old job
  if (taken) expect(interruptTurn).not.toHaveBeenCalled();
  else expect(interruptTurn).toHaveBeenCalled();
});
