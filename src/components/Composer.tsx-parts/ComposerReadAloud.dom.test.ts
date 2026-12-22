// @vitest-environment happy-dom
// UPS-1-12 (#9709): the person can hear the text of their draft from the
// message composer, to check it by ear before sending. Listening goes through
// the one speaker the message reader already uses; it never sends the message
// and never changes the draft, starting or closing the reading alike.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadLocale, setLocale, t } from "@/lib/i18n";
import { commitDraftText, currentDraftText } from "@/lib/drafts";
import { refreshVoiceMode } from "@/lib/voice-mode/api";
import { speaker } from "@/lib/tts";
import type { Bot, ConfigStatus } from "@/state/store";
import { ComposerReadAloud, ComposerReadAloudPlayer, draftReadAloudId } from "./ComposerReadAloud";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DRAFT_ID = "bot:reader:t1";
const TEXT = "A draft to hear before sending it";

const bot = { id: "bot-reader", name: "Reader", voice: "ara" } as Bot;
const config = { tts: { provider: "xai" as const, configured: true, ready: true, voice: "ara" } } as unknown as ConfigStatus;

/** The speaker snapshot setter, so a reading can look already started, with
 * the playback handle the player draws its controls from. */
function setSpeaking(messageId: string) {
  const snapshot = { status: "playing", speed: 1, time: 0, duration: 10 };
  const reader = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    toggle: () => {},
  };
  (speaker as unknown as { set(next: unknown): void }).set({ status: "speaking", botId: bot.id, messageId, reader });
}

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  await loadLocale("en");
  setLocale("en");
  localStorage.clear();
  commitDraftText(DRAFT_ID, TEXT);
  vi.spyOn(speaker, "speak").mockResolvedValue(undefined);
  vi.spyOn(speaker, "stop").mockImplementation(() => false);
  await refreshVoiceMode(bot.id, async () => ({ state: "ready", status: { provider: "xai", available: true, readAloud: true } }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  commitDraftText(DRAFT_ID, "");
  vi.restoreAllMocks();
});

function mount() {
  return act(async () => root.render(createElement("div", null,
    createElement(ComposerReadAloud, { draftId: DRAFT_ID, text: TEXT, bot, config }),
    createElement(ComposerReadAloudPlayer, { draftId: DRAFT_ID }),
  )));
}

describe("listen to a draft before sending it (#9709)", () => {
  it("the composer offers the draft to the reader, and the reading says the draft's words", async () => {
    await mount();
    const seat = host.querySelector("[data-composer-read-aloud]");
    expect(seat).toBeTruthy();
    const button = seat!.querySelector<HTMLButtonElement>("[data-read-aloud-trigger]")!;
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(speaker.speak).toHaveBeenCalledWith(TEXT, expect.objectContaining({ botId: bot.id, messageId: draftReadAloudId(DRAFT_ID), readAloud: true }));
  });

  it("closing the reading stops the voice and leaves the text intact, sending nothing", async () => {
    setSpeaking(draftReadAloudId(DRAFT_ID));
    await mount();
    const stop = host.querySelector<HTMLButtonElement>("[data-read-aloud-player] button[aria-label='" + t("chat.speak.stop") + "']");
    expect(stop).toBeTruthy();
    await act(async () => stop!.click());
    expect(speaker.stop).toHaveBeenCalled();
    expect(speaker.speak).not.toHaveBeenCalled();
    expect(currentDraftText(DRAFT_ID)).toBe(TEXT);
  });

  it("an empty draft has nothing to read, so no seat is drawn", async () => {
    commitDraftText(DRAFT_ID, "   ");
    await act(async () => root.render(createElement(ComposerReadAloud, { draftId: DRAFT_ID, text: "   ", bot, config })));
    expect(host.querySelector("[data-composer-read-aloud]")).toBeNull();
  });
});