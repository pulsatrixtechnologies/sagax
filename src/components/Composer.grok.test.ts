// @vitest-environment happy-dom
// The composer's controls: one + that opens Attach files and Teach a task; no Send button (Enter sends; the round CTA turns into the
// send arrow while something is typed, Voice otherwise, in the bot's color);
// a grey mic that dictates into the field, with a recording pill, or opens
// the Keys card when nothing can transcribe here.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { messageBar } from "@/lib/interface-layout";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, InstanceInfo } from "@/state/store";
import type { ModelPicker } from "./ModelPicker";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(), instances: [] as unknown[], dictation: false,
  // the headless model picker: what it was given, and its menu's control
  picker: null as null | Record<string, unknown>,
  toggleModel: vi.fn(), closeModel: vi.fn(),
  // shared/teach-task.ts: Teach a task and /learn are offered (#4209)
  teach: false,
}));
vi.mock("../../shared/teach-task", () => ({ get TEACH_TASK_OFFERED() { return fixture.teach; } }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, api: vi.fn(async () => ({})), useStore: () => ({
    state: { ...original.initialState, instances: fixture.instances },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: fixture.dictation }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "x", message: "" } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: vi.fn() }));
vi.mock("./ModelPicker", async () => {
  const { useEffect } = await import("react");
  return { ModelPicker: (props: ComponentProps<typeof ModelPicker>) => {
    fixture.picker = props as unknown as Record<string, unknown>;
    if (props.menuControl) props.menuControl.current = { toggle: fixture.toggleModel, close: fixture.closeModel };
    const { onChip } = props;
    useEffect(() => {
      onChip?.({ label: "Opus 5.5 High", title: "Claude · Opus 5.5", busy: false, ultracode: false, open: false });
    }, [onChip]);
    return createElement("span", { "data-model-picker-mock": "" });
  } };
});
vi.mock("./settings/ProviderKeys", async (importOriginal) => ({
  ...await importOriginal<typeof import("./settings/ProviderKeys")>(),
  openProviderKeyDialog: vi.fn(),
}));

const { Composer } = await import("./Composer");
const { ComposerPlusMenu } = await import("./ComposerControls");
const { setLocale } = await import("@/lib/i18n");
const { commitDraftText } = await import("@/lib/drafts");
const { showFollowUps } = await import("@/lib/follow-up-composer");
const { setComposerVoiceMode } = await import("@/lib/composer-voice");
const { openProviderKeyDialog } = await import("./settings/ProviderKeys");
const { forgetVoiceModeStatus } = await import("@/lib/voice-mode/api");
const { getUiLayout, setUiLayout } = await import("@/lib/ui-layout/preference");

const bot = (color: string): Bot => ({
  id: "bot", threadId: "selected", name: "Hollis", title: "", description: "", color: color as Bot["color"],
  notifications: true, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "selected", title: "Selected", createdAt: 1, busy: false, activity: "idle",
    modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" }],
});

let host: HTMLDivElement;
let root: Root;
const render = (element: ReactElement) => flushSync(() => root.render(element));
const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const textarea = () => $<HTMLTextAreaElement>("textarea")!;
const click = (element: Element | null) => flushSync(() => (element as HTMLElement).click());

/** Inert, out of reach of a click or faded out, anywhere between the node and the bar's right-hand buttons. */
function faded(node: Element): boolean {
  const actions = node.closest("[data-composer-actions]");
  for (let at: Element | null = node; at && at !== actions; at = at.parentElement) {
    if (at.hasAttribute("inert") || at.classList.contains("pointer-events-none") || at.classList.contains("opacity-0")) return true;
  }
  return !actions;
}

function type(value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  flushSync(() => {
    setValue.call(textarea(), value);
    textarea().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  // Pin is draft-dependent. A previous test's text must not change
  // the empty menu under either Teach setting.
  commitDraftText("bot:bot:selected", "");
  setLocale("en");
  setComposerVoiceMode("dictation");
  fixture.dispatch.mockClear();
  fixture.toggleModel.mockClear();
  fixture.closeModel.mockClear();
  fixture.picker = null;
  fixture.instances = [];
  fixture.dictation = false;
  fixture.teach = false;
  forgetVoiceModeStatus();
  // voice mode answers "not available" for this bot
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ provider: "xai", available: false, refusal: { cause: "no_credentials" } }), { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  messageBar.set("compact");
  delete window.ogb;
  vi.unstubAllGlobals();
});

describe("composer controls (the reference app's prompt bar)", () => {
  it("has no Send button: the CTA is Voice when empty and the send arrow once typed", () => {
    render(createElement(Composer, { bot: bot("pink") }));
    expect($("[data-composer-mic]")!.style.getPropertyValue("--cta-fill")).toBe("");
    expect($('[aria-label="Attach a file"]')).toBeNull();
    expect($("[data-composer-cta]")?.getAttribute("data-composer-cta")).toBe("voice");
    type("hello");
    expect($("[data-composer-cta]")?.getAttribute("data-composer-cta")).toBe("send");
    click($("[data-composer-send]"));
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "send", text: "hello" }));
  });

  it("keeps Voice when the draft is a bare /goal", () => {
    // Reason: a bare /goal parses to an empty goal body. Send used to enable
    // and take the Voice seat. A goal with a body still sends.
    render(createElement(Composer, { bot: bot("pink") }));
    type("/goal");
    expect($("[data-composer-cta]")?.getAttribute("data-composer-cta")).toBe("voice");
    type("/goal ship it");
    expect($("[data-composer-cta]")?.getAttribute("data-composer-cta")).toBe("send");
  });

  // Hibou 98 draws its own Send. The voice seat used to take a standard Send
  // as well once the draft filled, so a typed field showed two. The seat stays
  // on voice and the standard button is absent, under that skin and while locked.
  it("under Hibou 98, a typed draft keeps the voice seat and a single retro Send", () => {
    document.documentElement.dataset.skin = "retro98";
    try {
      render(createElement(Composer, { bot: bot("teal") }));
      type("hello");
      expect($("[data-composer-cta]")?.getAttribute("data-composer-cta")).toBe("voice");
      expect(host.querySelectorAll("[data-composer-send]")).toHaveLength(0);
      expect(host.querySelectorAll("[data-r98-send]")).toHaveLength(1);
    } finally {
      document.documentElement.removeAttribute("data-skin");
    }
  });

  it("while the field is locked, the seat has no standard Send", () => {
    render(createElement(Composer, { bot: { ...bot("teal"), awaitingThreadSnapshot: true } }));
    flushSync(() => { commitDraftText("bot:bot:selected", "hello"); });
    expect($("[data-composer-cta]")?.getAttribute("data-composer-cta") ?? "voice").not.toBe("send");
    expect(host.querySelectorAll("[data-composer-send]")).toHaveLength(0);
    expect(host.querySelectorAll("[data-r98-send]")).toHaveLength(0);
  });

  // #5372 review, MEDIUM 1 (M-20261125-071: both voice functions stay whole):
  // with a draft the one voice button stays in the box, usable, beside Send,
  // where the mic sat before; dictation still joins the draft by a click.
  it("with a draft, keeps a usable voice button beside Send, and its mic dictates into the draft", () => {
    fixture.dictation = true;
    let transcript: ((line: { text?: string }) => void) | undefined;
    const speechStart = vi.fn(async () => {});
    window.ogb = {
      speechStart, speechStop: vi.fn(async () => {}),
      onSpeechTranscript: (cb: (line: { text?: string }) => void) => { transcript = cb; return () => {}; },
      onSpeechEnd: () => () => {},
    } as unknown as NonNullable<Window["ogb"]>;
    render(createElement(Composer, { bot: bot("teal") }));
    type("Note:");
    const usable = (selector: string) => [...host.querySelectorAll<HTMLButtonElement>(selector)].filter((node) => !node.disabled && !faded(node));
    expect(usable("[data-composer-voice-button] [data-composer-mic]")).toHaveLength(1);
    expect(usable("[data-composer-voice-menu-toggle]")).toHaveLength(1);
    expect(usable("[data-composer-send]")).toHaveLength(1);
    // the voice button sits before Send, as the mic did
    const voice = $("[data-composer-voice-button]")!;
    expect(voice.compareDocumentPosition($("[data-composer-send]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    click(usable("[data-composer-voice-button] [data-composer-mic]")[0]!);
    expect(speechStart).toHaveBeenCalled();
    flushSync(() => transcript?.({ text: "buy milk" }));
    expect(textarea().value).toBe("Note: buy milk");
  });

  it("with a draft and the voice conversation kept, the waves stay usable beside Send", () => {
    messageBar.set("expanded");
    setComposerVoiceMode("conversation");
    render(createElement(Composer, { bot: bot("teal") }));
    type("hello");
    const voice = $("[data-composer-voice-button]")!;
    expect(faded(voice)).toBe(false);
    expect(voice.dataset.mode).toBe("conversation");
    expect(voice.querySelector("button:not([data-composer-voice-menu-toggle])")).not.toBeNull();
    expect(faded($("[data-composer-send]")!)).toBe(false);
  });

  it("paints the Voice button in the open bot's color, and keeps a grey bot on the ink button", () => {
    // M-20261125-072: the waves are the button's face once the person keeps the voice conversation
    setComposerVoiceMode("conversation");
    render(createElement(Composer, { bot: bot("pink") }));
    const pink = $("[data-composer-voice]")!.getAttribute("style") ?? "";
    expect(pink).toContain("--cta-fill: #d84f8b");
    render(createElement(Composer, { key: "teal", bot: bot("teal") }));
    const teal = $("[data-composer-voice]")!.getAttribute("style") ?? "";
    expect(teal).toContain("--cta-fill");
    expect(teal).not.toBe(pink);
    render(createElement(Composer, { key: "grey", bot: bot("grey") }));
    expect($("[data-composer-voice]")!.getAttribute("style") ?? "").not.toContain("--cta-fill");
  });

  it("hides Teach a task from the + menu and /learn from the \"/\" menu while the switch is off (#4209)", () => {
    fixture.instances = [{ instanceId: "test", driverKind: "claude", displayName: "Claude", capabilities: { agentsMcp: true } } as unknown as InstanceInfo];
    render(createElement(Composer, { bot: bot("teal") }));
    click($("[data-composer-plus]"));
    const items = [...$('[data-composer-plus-menu]')!.querySelectorAll<HTMLElement>("[data-composer-plus-item]")];
    // nothing else moves: Attach files, then GIF
    // #4554: Listen to a conversation, in a bot's chat
    expect(items.map((item) => item.dataset.composerPlusItem)).toEqual(["attach", "gif", "listen"]);
    expect(items.map((item) => item.querySelector(".truncate")?.textContent)).toEqual(["Attach files", "GIF", "Listen to a conversation"]);
    click($("[data-composer-plus]"));
    type("/");
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')].map((row) => row.textContent ?? "");
    expect(options.some((text) => text.includes("/setup"))).toBe(true);
    expect(options.some((text) => text.includes("/learn"))).toBe(false);
    type("");
  });

  it("lists /swarm in the \"/\" menu and never its older spelling /burst", () => {
    fixture.instances = [{ instanceId: "test", driverKind: "claude", displayName: "Claude", capabilities: { agentsMcp: true } } as unknown as InstanceInfo];
    render(createElement(Composer, { bot: bot("teal") }));
    const options = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    type("/");
    expect(options().some((row) => row.textContent?.includes("/swarm"))).toBe(true);
    expect(options().some((row) => row.textContent?.includes("/burst"))).toBe(false);
    type("/burst");
    expect(options()).toEqual([]);
    type("/sw");
    click(options()[0]!);
    expect(textarea().value).toBe("/swarm ");
    type("");
  });

  it("opens a + menu with Attach files, GIF and Teach a task, as in the reference design (switch on, #4208)", () => {
    fixture.teach = true;
    fixture.instances = [{ instanceId: "test", driverKind: "claude", displayName: "Claude", capabilities: { agentsMcp: true } } as unknown as InstanceInfo];
    render(createElement(Composer, { bot: bot("teal") }));
    click($("[data-composer-plus]"));
    const menu = $('[data-composer-plus-menu]')!;
    expect(menu.getAttribute("role")).toBe("menu");
    const items = [...menu.querySelectorAll<HTMLElement>("[data-composer-plus-item]")];
    expect(items.map((item) => [item.dataset.composerPlusGroup, item.dataset.composerPlusItem])).toEqual([
      ["add", "attach"], ["add", "gif"], ["add", "teach"], ["add", "listen"],
    ]);
    const labels = items.map((item) => item.querySelector(".truncate")?.textContent);
    expect(labels).toEqual(["Attach files", "GIF", "Teach a task", "Listen to a conversation"]);
    // The Model row is drawn only in a narrow box, where the chip leaves the bar (#4093, #10143).
    const folded = menu.querySelector<HTMLElement>("[data-composer-plus-rows]")!;
    expect(folded.className).toBe("hidden @max-[35rem]/composer:contents");
    expect([...menu.querySelectorAll("[data-composer-plus-row]")].map((row) => row.getAttribute("data-composer-plus-row"))).toEqual(["model"]);
    expect(folded.contains(menu.querySelector("[data-composer-plus-row]"))).toBe(true);
    expect([...menu.querySelectorAll('[role="separator"]')].every((line) => folded.contains(line))).toBe(true);
    click(menu.querySelector('[data-composer-plus-item="teach"]'));
    expect(textarea().value).toBe("/learn ");
    expect($("[data-composer-plus]")!.getAttribute("aria-expanded")).toBe("false");
  });

  it("draws the + menu's Model row while the layout hides the chip from the bar, and it opens the model menu (#8501)", () => {
    // The Dots preset keeps the chip out of the bar: the + menu's
    // Model row is the model's only entry, so it never folds away with the
    // capsule's width (it measured 0 px high before).
    const ui = getUiLayout();
    setUiLayout({ ...ui, zones: { ...ui.zones, composerBar: { ...ui.zones.composerBar, hidden: ["model"] } } });
    try {
      render(createElement(Composer, { bot: bot("teal") }));
      click($("[data-composer-plus]"));
      const menu = $('[data-composer-plus-menu]')!;
      const rows = menu.querySelector<HTMLElement>("[data-composer-plus-rows]")!;
      expect(rows.className).toBe("contents");
      const row = rows.querySelector<HTMLElement>('[data-composer-plus-row="model"]')!;
      click(row);
      expect(fixture.toggleModel).toHaveBeenCalled();
    } finally {
      setUiLayout(ui);
    }
  });

  it("has no stand-alone GIF button in the bar; the + menu's GIF row opens the picker on the +", () => {
    render(createElement(Composer, { bot: bot("teal") }));
    expect($("[data-composer-memes]")).toBeNull();
    expect($("[data-meme-picker]")).toBeNull();
    click($("[data-composer-plus]"));
    click($('[data-composer-plus-item="gif"]'));
    expect($("[data-meme-picker]") ?? document.querySelector("[data-meme-picker]")).not.toBeNull();
    expect($("[data-composer-plus]")!.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows the model chip in the chat bar (#2106) and keeps no emoji button", () => {
    render(createElement(Composer, { bot: bot("teal") }));
    expect(fixture.picker?.inComposer).toBe(true);
    // Visible chip: ComposerActionBar no longer passes headless (#2106).
    expect(fixture.picker?.headless).not.toBe(true);
    expect($("[data-model-picker-mock]")).not.toBeNull();
    expect($('[aria-label="Insert an emoji"]')).toBeNull();
    expect($("[data-composer-emoji]")).toBeNull();
  });

  it("draws no Stop in the bar while the turn runs; Escape in the empty field still stops it (D-20261204-015, #2042)", () => {
    const busy: Bot = { ...bot("teal"), busy: true, tasks: [{ ...bot("teal").tasks![0]!, busy: true, activity: "working" }] };
    render(createElement(Composer, { bot: busy }));
    // the activity line above the bar holds the Stop (TurnPresence)
    expect($('[aria-label="Stop this turn"]')).toBeNull();
    expect($("[data-composer-stop]")).toBeNull();
    expect(host.querySelector(".lucide-square")).toBeNull();
    // #1481: in the bot's own conversation the stop word is sent as is; the
    // server stops the turn at once, keeps the words and answers "Stopped".
    type("Arrête !");
    flushSync(() => textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "send", botId: "bot", threadId: "selected", text: "Arrête !" }));
    expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "interrupt" }));
    expect(textarea().value).toBe("");
    fixture.dispatch.mockClear();
    flushSync(() => textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "interrupt", botId: "bot", threadId: "selected" });
  });

  it("restores a failed Enter send after key-up and reuses its identity after a caret click", () => {
    const profile = { ...bot("teal"), id: "retry-bot" };
    render(createElement(Composer, { bot: profile }));
    type("Check the report");
    const pressEnter = () => flushSync(() => {
      textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    pressEnter();
    const send = fixture.dispatch.mock.calls[0]![0];
    expect(send).toMatchObject({ type: "send", text: "Check the report", sendId: expect.any(String) });
    expect(textarea().value).toBe("");

    // Releasing Enter after the draft clears must leave the sent revision
    // available for recovery, and reading the restored draft must keep its id.
    flushSync(() => textarea().dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true })));
    flushSync(() => send.onError("Please retry"));
    expect(textarea().value).toBe("Check the report");
    textarea().setSelectionRange(3, 3);
    click(textarea());
    pressEnter();
    expect(fixture.dispatch.mock.calls[1]![0]).toMatchObject({ sendId: send.sendId, text: send.text });
  });

  // Words typed here left this box, which the send emptied: the send says
  // so, and that is what lets a cancel before it leaves put them back. A
  // chosen follow-up suggestion carries no such mark, so its cancel leaves
  // the draft alone (src/lib/send-cancel.ts).
  it("offers project help without a yes/no prompt and sends the specific request on Enter", async () => {
    const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
    const { EmptyChat } = await import("./ChatView.tsx-parts/chips");
    const profile = bot("teal");
    profile.projects = [{ id: "spring", name: "Lancement" }];
    profile.tasks![0]!.projectId = "spring";
    interfaceLayoutChoice.set("dots");
    setLocale("fr");
    try {
      render(createElement("div", null, createElement(EmptyChat, { bot: profile }), createElement(Composer, { bot: profile })));
      const welcome = $("[data-dots-meet]")!.textContent!;
      expect(welcome).toContain("prochaines étapes pour « Lancement »");
      expect(welcome).not.toContain("?");
      const text = "Prépare les prochaines étapes pour Lancement";
      type(text);
      flushSync(() => textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "send", text, threadId: "selected" }));
      expect(textarea().value).toBe("");
    } finally {
      interfaceLayoutChoice.set("sagax");
      setLocale("en");
    }
  });

  it("marks a typed message as coming from the message box", () => {
    render(createElement(Composer, { bot: bot("teal") }));
    type("Check the report");
    flushSync(() => textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(fixture.dispatch.mock.calls[0]![0]).toMatchObject({ type: "send", text: "Check the report", fromMessageBox: true });
  });

  // D-20261214-002 (#7927): Tab in the empty box sends the first choice
  // shown under the latest reply. The box docked on a page covers the
  // conversation, so no choice is on screen there and Tab stays Tab.
  it("sends the first shown follow-up choice on Tab, but never from the box docked on a page", () => {
    const first = vi.fn();
    // This isolated composer has no transcript. Model a visible choice.
    const hide = showFollowUps("bot:bot:selected", first, () => true);
    const tab = () => {
      const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      flushSync(() => textarea().dispatchEvent(event));
      return event.defaultPrevented;
    };
    render(createElement(Composer, { bot: bot("teal"), aboutPage: "Weekly report" }));
    expect(tab()).toBe(false);
    expect(first).not.toHaveBeenCalled();
    render(createElement(Composer, { bot: bot("teal") }));
    expect(tab()).toBe(true);
    expect(first).toHaveBeenCalledTimes(1);
    hide();
  });

  it("never stops an idle conversation on Escape", () => {
    render(createElement(Composer, { bot: bot("teal") }));
    flushSync(() => textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "interrupt" }));
  });

  it("leaves Teach a task out when the bot cannot draft a skill", () => {
    fixture.teach = true;
    render(createElement(Composer, { bot: bot("teal") }));
    click($("[data-composer-plus]"));
    expect($('[data-composer-plus-item="teach"]')).toBeNull();
    expect($('[data-composer-plus-item="attach"]')).not.toBeNull();
  });

  it("opens the Keys card from the mic when nothing can transcribe here", () => {
    render(createElement(Composer, { bot: bot("teal") }));
    const mic = $("[data-composer-mic]")!;
    expect(mic.getAttribute("data-composer-mic")).toBe("setup");
    click(mic);
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleAppSettings", open: true, section: "providers" });
    expect(openProviderKeyDialog).toHaveBeenCalledWith("xai");
    expect($("[data-dictation-chip]")).toBeNull();
  });

  it("dictates into the field with the Mac's helper: pill with stop, timer and levels; Escape discards", () => {
    fixture.dictation = true;
    let transcript: ((line: { text?: string }) => void) | undefined;
    const speechStart = vi.fn(async () => {});
    const speechStop = vi.fn(async () => {});
    window.ogb = {
      speechStart, speechStop,
      onSpeechTranscript: (cb: (line: { text?: string }) => void) => { transcript = cb; return () => {}; },
      onSpeechEnd: () => () => {},
    } as unknown as NonNullable<Window["ogb"]>;
    render(createElement(Composer, { bot: bot("teal") }));
    type("Note:");
    click($("[data-composer-mic]"));
    expect(speechStart).toHaveBeenCalled();
    const chip = $('[data-dictation-chip="recording"]')!;
    expect(chip.textContent).toContain("0:00");
    expect(chip.querySelectorAll("[data-dictation-levels] > span")).toHaveLength(5);
    expect(chip.querySelector("button")?.getAttribute("aria-label")).toBe("Stop dictation, 0:00");
    // the CTA and the mic give way to the pill
    expect($("[data-composer-cta]")).toBeNull();
    flushSync(() => transcript?.({ text: "buy milk" }));
    expect(textarea().value).toBe("Note: buy milk");
    // A click removes the microphone button. Escape must still reach Stop.
    expect(document.activeElement).toBe(chip.querySelector("button"));
    flushSync(() => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(textarea().value).toBe("Note:");
    expect($("[data-dictation-chip]")).toBeNull();
    expect(speechStop).toHaveBeenCalled();
  });

  it("toggles dictation with ⌘D / Ctrl+D in the field", () => {
    fixture.dictation = true;
    window.ogb = {
      speechStart: vi.fn(async () => {}), speechStop: vi.fn(async () => {}),
      onSpeechTranscript: () => () => {}, onSpeechEnd: () => () => {},
    } as unknown as NonNullable<Window["ogb"]>;
    render(createElement(Composer, { bot: bot("teal") }));
    const mac = navigator.userAgent.includes("Mac");
    const press = () => {
      const event = new KeyboardEvent("keydown", { key: "d", metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true });
      flushSync(() => textarea().dispatchEvent(event));
      return event;
    };
    textarea().focus();
    expect(press().defaultPrevented).toBe(true);
    expect($('[data-dictation-chip="recording"]')).not.toBeNull();
    expect(document.activeElement).toBe(textarea());
    press();
    expect($("[data-dictation-chip]")).toBeNull();
  });

  // Owner, 2026-10-16: on one line the buttons sat 2 px below the bar's middle
  // (28 px buttons end-aligned with a 32 px field). Both groups now sit in a
  // band as tall as the field's first line and center in it.
  it("centers the + and the right-hand buttons on the field's first line", () => {
    render(createElement(Composer, { bot: bot("teal") }));
    const row = $("[data-composer-row]")!;
    expect(row.className).toContain("items-end");
    const plusGroup = $('[aria-haspopup="menu"]')?.closest(".composer-band");
    const actions = $("[data-composer-actions]")!;
    expect(plusGroup?.parentElement).toBe(row);
    for (const group of [plusGroup!, actions]) {
      expect(group.classList).toContain("composer-band");
      expect(group.classList).toContain("items-center");
    }
    expect(actions.querySelector("[data-composer-cta]")).not.toBeNull();
  });

  it("makes the band as tall as one line of the field with its padding", () => {
    const css = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    const px = (rule: RegExp) => Number(rule.exec(css)?.[1]);
    // The sizer shares this rule so its line box cannot drift from the text.
    // The band is still the line plus the field's 12 px of padding. The old
    // regex stopped at the mirror and read the line height as absent.
    const lineRule = String.raw`\.chat-input-text,\s*\.mention-editor-mirror,\s*\.mention-editor-sizer\s*\{[^}]*line-height:\s*(\d+)px`;
    const desktopLine = px(new RegExp(lineRule));
    const phoneLine = px(new RegExp(String.raw`@media[^{]*\{\s*` + lineRule));
    const desktopBand = px(/^\.composer-band\s*\{\s*min-height:\s*(\d+)px/m);
    const phoneBand = px(/@media[^{]*\{\s*\.composer-band\s*\{\s*min-height:\s*(\d+)px/);
    // py-1.5 on the textarea: 6 px above and below the line
    expect(desktopBand).toBe(desktopLine + 12);
    expect(phoneBand).toBe(phoneLine + 12);
  });
});

describe("ComposerPlusMenu", () => {
  it("moves with the arrow keys and closes on Escape, focus back on the +", async () => {
    const picked = vi.fn();
    render(createElement(ComposerPlusMenu, { items: [
      { id: "a", label: "Attach files", icon: null, onSelect: picked },
      { id: "b", label: "Teach a task", icon: null, onSelect: picked },
    ] }));
    click($("[data-composer-plus]"));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const items = [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(document.activeElement).toBe(items[0]);
    flushSync(() => items[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(items[1]);
    flushSync(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect($("[data-composer-plus]")!.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe($("[data-composer-plus]"));
  });
});
