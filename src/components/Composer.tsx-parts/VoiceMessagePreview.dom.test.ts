// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { VoiceMessagePreview } from "./VoiceMessagePreview";

it("plays the local clip, hides an unavailable send action and releases the clip", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const discard = vi.fn();
  document.body.append(host);
  const preview = { samples: new Int16Array(), file: new File([], "note.wav"), durationMs: 18400, bars: [0.1, 0.9] };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:clip");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  try {
    await act(async () => root.render(createElement(VoiceMessagePreview, { preview, discard })));
    expect(create).toHaveBeenCalledWith(preview.file);
    expect(host.textContent).toContain("0:18");
    const buttons = host.querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    expect(document.activeElement).toBe(buttons[1]);
    expect(host.querySelector('[role="group"]')?.getAttribute("aria-label")).toBeTruthy();
    for (const button of buttons) expect(button.title).toBeTruthy();
    const audio = host.querySelector("audio")!;
    const play = vi.spyOn(audio, "play").mockResolvedValue();
    act(() => buttons[1]!.click());
    expect(play).toHaveBeenCalledOnce();
    act(() => buttons[0]!.click());
    expect(discard).toHaveBeenCalledOnce();
    act(() => root.render(null));
    expect(revoke).toHaveBeenCalledWith("blob:clip");
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
