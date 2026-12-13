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
