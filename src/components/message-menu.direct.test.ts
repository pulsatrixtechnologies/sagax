// @vitest-environment happy-dom
// A one-to-one answer uses the room's view list: read aloud, a short
// summary, raw markdown, download, report a bug. Summary, report and
// download call the same handlers, and those handlers refuse a message the
// person cannot read.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadLocale, setLocale, t } from "@/lib/i18n";
import type { Message } from "@/state/store";
import type { ChatRows } from "./ChatView.tsx-parts/types";
import { refreshVoiceMode } from "@/lib/voice-mode/api";
import { SpeakButton } from "./SpeakButton";
import { speaker } from "@/lib/tts";

const calls = vi.hoisted(() => ({
  readShortSummary: vi.fn(),
  reportMessageBug: vi.fn(),
  download: vi.fn(),
}));

vi.mock("@/lib/message-read-report", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/message-read-report")>();
  calls.readShortSummary.mockImplementation(actual.readShortSummary);
  calls.reportMessageBug.mockImplementation(actual.reportMessageBug);
  return { ...actual, readShortSummary: calls.readShortSummary, reportMessageBug: calls.reportMessageBug };
});

vi.mock("@/lib/export-transcript", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/export-transcript")>();
  return { ...actual, downloadMarkdownTranscript: calls.download };
});

const { Bubble } = await import("./ChatView.tsx-parts/Bubble");
const { ChatRowsContext } = await import("./ChatView.tsx-parts/types");
const { botAnswerViewItems, MessageMenuEntries, useBotMessageMenu, useOneToOneAnswerMenu } = await import("./message-menu");
const { MessageHoverActions } = await import("./MessageHoverActions");

const sentence = "Nova checked the north counter. The oat flour is low and the honey is fine. ";
const longText = sentence.repeat(16);
const readable = [{ id: "m-nova", text: longText }];

const speakState = { mine: false, ready: true, label: "Read this aloud", toggle: () => {} };

function viewKeys(text: string, messageId: string, menu: { id: string; text: string }) {
  return botAnswerViewItems({
    text,
    messageId,
    botId: "bot-nova",
    voiceId: "demo",
    canSpeak: true,
    speak: speakState,
    labelMode: "status",
    markActive: true,
    viewRaw: false,
    onToggleRaw: () => {},
    menu,
  }).map((item) => item.key);
}

/** The reply's own Markdown download, as the menu builds it. */
function downloadItem(text: string, messageId: string, menu: { id: string; text: string }) {
  return botAnswerViewItems({
    text,
    messageId,
    botId: "bot-nova",
    voiceId: "demo",
    canSpeak: true,
    speak: speakState,
    labelMode: "status",
    markActive: true,
    viewRaw: false,
    onToggleRaw: () => {},
    menu,
  }).find((item) => item.key === "download-markdown");
}

let host: HTMLDivElement;
let root: Root;

const labels = () =>
  [...document.querySelectorAll<HTMLElement>('[data-message-menu]:not([aria-hidden="true"]) [role="menuitem"]:not([data-more-reactions])')]
    .filter((item) => !item.classList.contains("hidden"))
    .map((item) => item.textContent ?? "");

const rows: ChatRows = {
  botId: "bot-nova",
  threadId: "thread-nova",
  botName: "Nova",
  viewerName: "Camille",
  voiceId: "demo",
  tts: undefined,
  localVoice: true,
  hasMore: false,
  bots: [],
  mentionPeers: [],
  focus: null,
  showToolCalls: false,
  locale: "en",
  dispatch: () => {},
  onBranch: () => true,
  reactionSelf: [],
  botDmIds: new Set(),
};

function message(text: string): Message {
  return { id: "m-nova", role: "bot", kind: "text", text, at: Date.UTC(2026, 5, 2, 14, 0), parentId: null };
}

function draw(text: string) {
  const tree = createElement(ChatRowsContext.Provider, {
    value: rows,
    children: createElement(Bubble, {
      message: message(text),
      editing: false,
      pinned: false,
      onStartEdit: () => {},
      onCancelEdit: () => {},
      onSubmitEdit: () => {},
      onRegenerate: () => {},
      onReply: () => {},
    }),
  });
  return act(async () => { root.render(tree); });
}

beforeEach(() => {
  setLocale("en");
  calls.readShortSummary.mockClear();
  calls.reportMessageBug.mockClear();
  calls.download.mockClear();
  vi.spyOn(speaker, "speak").mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("one-to-one message menu", () => {
  it("uses shared speech availability even without a call and explains missing keys and voices", async () => {
    // A call alone cannot read a reply. Any eligible speech provider can.
    const botId = "bot-reader";
    const props = { botId, text: sentence, messageId: "reply", localVoice: false, tts: { provider: "xai" as const, configured: true, ready: true, voice: "ara" } };
    await refreshVoiceMode(botId, async () => ({ state: "ready", status: { provider: "xai", available: true } }));
    await act(async () => root.render(createElement(SpeakButton, props)));
    const button = host.querySelector<HTMLButtonElement>("[data-read-aloud-trigger]")!;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe(t("chat.speak.needsSetup"));
    await act(async () => root.render(createElement(SpeakButton, { ...props, tts: undefined })));
    expect(button.title).toBe(t("chat.speak.needsKey"));
    await act(async () => root.render(createElement(SpeakButton, { ...props, tts: { ...props.tts, voice: "", ready: false } })));
    expect(button.title).toBe(t("chat.speak.needsVoice"));
    await act(async () => {
      await refreshVoiceMode(botId, async () => ({ state: "ready", status: { provider: "xai", available: false, readAloud: true } }));
    });
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(speaker.speak).toHaveBeenCalledWith(sentence, expect.objectContaining({ botId, readAloud: true }));
  });

  it("lists the short summary, the download and the bug report in the same order as a room", async () => {
    expect(viewKeys(longText, "m-nova", readable[0]!)).toEqual(["speak", "voice-summary", "raw", "download-markdown", "report"]);
    await draw(longText);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-more-button]")!.click());
    const names = labels();
    const speak = names.indexOf(t("chat.speak.read"));
    const summary = names.indexOf(t("chat.voiceSummary"));
    const raw = names.indexOf(t("chat.showRawMarkdown"));
    const download = names.indexOf(t("chat.export.download"));
    const report = names.indexOf(t("chat.reportBug"));
    expect(speak).toBeGreaterThanOrEqual(0);
    expect(names.slice(speak, report + 1)).toEqual([
      t("chat.speak.read"),
      t("chat.voiceSummary"),
      t("chat.showRawMarkdown"),
      t("chat.export.download"),
      t("chat.reportBug"),
    ]);
    expect(summary).toBe(speak + 1);
    expect(raw).toBe(summary + 1);
    expect(download).toBe(raw + 1);
  });

  // #9849: the second reply's own file keeps its code blocks and carries
  // nothing from the first exchange.
  it("downloads the one reply as Markdown, with its code blocks and nothing else", async () => {
    const first = "Here is the setup. Run `npm start` and open the page.";
    const second = "The fix is one line:\n\n```ts\nconst total = items.reduce((sum, item) => sum + item.price, 0);\n```\n\nRestart the app after it.";
    await act(async () => { root.render(createElement(Probe, { first, second })); });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-message-row="second"] [data-more-button]')!.click());
    const item = [...document.querySelectorAll<HTMLButtonElement>('[data-message-menu] [role="menuitem"]')].find((row) => row.textContent === t("chat.export.download"))!;
    await act(async () => item.click());
    expect(calls.download).toHaveBeenCalledTimes(1);
    const [fileName, content] = calls.download.mock.calls[0]!;
    expect(String(fileName)).toMatch(/^reply-\d{4}-\d{2}-\d{2}\.md$/);
    expect(content).toBe(`${second}\n`);
    expect(content).toContain("```ts");
    expect(content).toContain("const total = items.reduce");
    expect(content).not.toContain(first);
    expect(content).not.toContain("npm start");
  });

  it("uses the same words in French", async () => {
    await loadLocale("fr");
    await draw(longText);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-more-button]")!.click());
    const names = labels();
    expect(names).toContain("Lire un court résumé");
    expect(names).toContain("Signaler un bogue");
    const summary = names.indexOf("Lire un court résumé");
    const download = names.indexOf("Télécharger en .md");
    const report = names.indexOf("Signaler un bogue");
    expect(names[summary - 1]).toBe("Lire ceci à voix haute");
    expect(names[summary + 1]).toBe("Afficher le markdown brut");
    expect(download).toBe(summary + 2);
    expect(report).toBe(summary + 3);
  });

  it("calls the shared handlers with the message id", async () => {
    await draw(longText);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-more-button]")!.click());
    const item = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((row) => row.textContent === label)!;
    // The bubble trims the answer before the menu sees it.
    const shown = longText.trim();
    await act(async () => item(t("chat.voiceSummary")).click());
    expect(calls.readShortSummary).toHaveBeenCalledWith(expect.objectContaining({
      clicked: { id: "m-nova", text: shown },
      menu: { id: "m-nova", text: shown },
    }));
    // Summaries share the reply's binding, including on a later clip.
    expect(speaker.speak).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ messageId: "m-nova:summary", botId: "bot-nova", readAloud: true }));
    await act(async () => host.querySelector<HTMLButtonElement>("[data-more-button]")!.click());
    await act(async () => item(t("chat.reportBug")).click());
    expect(calls.reportMessageBug).toHaveBeenCalledWith(expect.objectContaining({
      clicked: { id: "m-nova", text: shown },
      menu: { id: "m-nova", text: shown },
    }));
  });

  it("offers no download and no report for another person's message", () => {
    expect(viewKeys(longText, "m-other", readable[0]!)).toEqual(["speak", "raw"]);
    expect(downloadItem(longText, "m-other", readable[0]!)).toBeUndefined();
  });

  it("leaves the summary out of a short answer and still reports it", async () => {
    await draw("Nova checked the oven.");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-more-button]")!.click());
    const names = labels();
    expect(names).not.toContain(t("chat.voiceSummary"));
    expect(names).toContain(t("chat.export.download"));
    expect(names).toContain(t("chat.reportBug"));
  });
});

/** Two answers in a row: the first exchange, then the second one, whose own
 * menu is the one the test opens. */
function Probe({ first, second }: { first: string; second: string }) {
  const one = useOneToOneAnswerMenu({
    text: first, messageId: "m-first", botId: "bot-nova", voiceId: "demo", tts: undefined, localVoice: true,
    canSpeak: true, viewRaw: false, onToggleRaw: () => {}, menu: { id: "m-first", text: first },
  });
  const two = useOneToOneAnswerMenu({
    text: second, messageId: "m-second", botId: "bot-nova", voiceId: "demo", tts: undefined, localVoice: true,
    canSpeak: true, viewRaw: false, onToggleRaw: () => {}, menu: { id: "m-second", text: second },
  });
  void one;
  return createElement(ChatRowsContext.Provider, { value: rows, children: createElement(
    "div",
    { "data-message-row": "second" },
    createElement(MessageHoverActions, { side: "bot", onReply: () => {}, copy: second, requestId: "m-second", view: createElement(MessageMenuEntries, { items: two }) }),
  ) });
}

describe("the room menu uses the same handlers", () => {
  it("calls them with the room message id", async () => {
    let room: { key: string; onSelect: () => void }[] = [];
    let direct: { key: string; label: string; onSelect: () => void }[] = [];
    function Probe() {
      room = useBotMessageMenu({
        text: longText,
        messageId: "m-nova",
        botId: "bot-nova",
        voiceId: "demo",
        tts: undefined,
        localVoice: true,
        canSpeak: true,
        viewRaw: false,
        onToggleRaw: () => {},
        menu: readable[0]!,
      });
      direct = useOneToOneAnswerMenu({
        text: longText,
        messageId: "m-nova",
        botId: "bot-nova",
        voiceId: "demo",
        tts: undefined,
        localVoice: true,
        canSpeak: true,
        viewRaw: false,
        onToggleRaw: () => {},
        menu: readable[0]!,
      });
      return null;
    }
    await act(async () => { root.render(createElement(Probe)); });
    const roomSummary = room.find((item) => item.key === "voice-summary")!;
    const directSummary = direct.find((item) => item.key === "voice-summary")!;
    const roomReport = room.find((item) => item.key === "report")!;
    const directReport = direct.find((item) => item.key === "report")!;
    expect(directSummary.label).toBe(t("chat.voiceSummary"));
    expect(directReport.label).toBe(t("chat.reportBug"));
    roomSummary.onSelect();
    directSummary.onSelect();
    expect(calls.readShortSummary).toHaveBeenCalledTimes(2);
    const same = { clicked: { id: "m-nova", text: longText }, menu: readable[0]! };
    expect(calls.readShortSummary).toHaveBeenNthCalledWith(1, expect.objectContaining(same));
    expect(calls.readShortSummary).toHaveBeenNthCalledWith(2, expect.objectContaining(same));
    roomReport.onSelect();
    directReport.onSelect();
    expect(calls.reportMessageBug).toHaveBeenNthCalledWith(1, expect.objectContaining(same));
    expect(calls.reportMessageBug).toHaveBeenNthCalledWith(2, expect.objectContaining(same));
  });
});

