// @vitest-environment happy-dom
// Settings > General > Appearance > More appearance lists what the Customize
// mode arranges in place (M-20261203-037): the bot panel's tabs, sections and
// round buttons, and the message bar's buttons with Stop, in the same order,
// each with Move up, Move down and the eye; a hidden item comes back here;
// Reset puts back the defaults; hiding Stop or Close says what still works.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { INTERFACE_LAYOUTS } from "@/lib/interface-layout";
import { setLocale } from "@/lib/i18n";
import { setShowPermissions, setShowSuggestions, useShowSuggestions } from "@/lib/panel-visibility";
import { editMessageBar } from "@/lib/composer-meter-seats";
import { stepComposerItem } from "@/lib/ui-layout/bot-panel-order";
import { hideInZone, placeComposerResearch } from "@/lib/ui-layout/draft";
import { defaultUiLayout, getUiLayout, resetUiLayoutStoreForTests, setUiLayout, useUiLayout } from "@/lib/ui-layout/preference";
import { BotPanelLayoutSettings, MessageBarLayoutSettings, messageBarItems, useBotPanelLayout } from "./PanelLayoutSettings";

const { sagax, claude } = INTERFACE_LAYOUTS;
const h = createElement;
function BotPanel() {
  return h(BotPanelLayoutSettings, { layout: useBotPanelLayout() });
}
function MessageBar() {
  return h(MessageBarLayoutSettings, { items: messageBarItems(useUiLayout(), sagax.composer) });
}
let suggestionsShown = true;
function Suggestions() {
  suggestionsShown = useShowSuggestions();
  return null;
}

let host: HTMLDivElement;
let root: Root;
function mount() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(h("div", null, h(BotPanel), h(MessageBar), h(Suggestions))));
}
const rows = (list: string) => [...host.querySelectorAll<HTMLElement>(`[data-layout-list="${list}"] [data-layout-item]`)];
const names = (list: string) => rows(list).map((row) => row.getAttribute("data-layout-item"));
const row = (list: string, id: string) => host.querySelector<HTMLElement>(`[data-layout-list="${list}"] [data-layout-item="${id}"]`)!;
const click = (node: Element | null) => flushSync(() => (node as HTMLElement).click());
const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

beforeEach(() => {
  setLocale("en");
  resetUiLayoutStoreForTests();
  setShowSuggestions(true);
  setShowPermissions(false);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  resetUiLayoutStoreForTests();
  setShowSuggestions(true);
  setShowPermissions(false);
});

describe("Bot panel layout and Message bar buttons in Settings (M-20261203-037)", () => {
  it("lists the panel's tabs, sections and buttons and the bar's buttons in today's order", () => {
    mount();
    expect(names("tabs")).toEqual(["panel:activity", "panel:library", "panel:coding"]);
    expect(names("sections")).toEqual(["routines", "suggestions", "computer", "desktopFolders", "voiceChat", "taskList", "unfinishedWork", "coding", "remoteSessions", "permissions", "provenance"]);
    expect(names("buttons")).toEqual(["gear", "share", "close"]);
    // the message bar as one line: + left of the field, the rest right of it
    // no Stop: the activity line above the bar holds it (D-20261204-015)
    expect(names("messageBar")).toEqual(["plus", "model", "context", "usage", "voice"]);
    const field = host.querySelector("[data-layout-field]")!;
    expect(field.textContent).toBe("Message field");
    expect(row("messageBar", "plus").compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row("messageBar", "model").compareDocumentPosition(field) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    // the section names are the titles the panel draws
    expect(row("sections", "routines").textContent).toContain("Upcoming");
    expect(row("sections", "voiceChat").textContent).toContain("Voice chat");
    expect(row("sections", "coding").textContent).toContain("Task");
  });

  it("says that Escape still closes the panel with Close hidden", () => {
    mount();
    expect(row("buttons", "close").textContent).toContain("Even hidden, Escape or the panel button at the top of the conversation closes the panel.");
    // the two sections named Task and Tasks each say what they hold
    expect(row("sections", "taskList").textContent).toContain("What the bot is doing and has done");
    expect(row("sections", "coding").textContent).toContain("The agents at work for the bot");
  });

  it("hides with the eye and brings a hidden item back, the same layout the Customize mode writes", () => {
    mount();
    click(row("sections", "voiceChat").querySelector("[data-layout-eye]"));
    expect(getUiLayout().zones.botPanelSections.hidden).toEqual(["voiceChat"]);
    // a hidden item stands at the end, greyed, with nothing to move
    expect(names("sections").at(-1)).toBe("voiceChat");
    expect(row("sections", "voiceChat").hasAttribute("data-layout-hidden")).toBe(true);
    expect((row("sections", "voiceChat").querySelector('[data-layout-move="up"]') as HTMLButtonElement).disabled).toBe(true);
    expect(row("sections", "voiceChat").querySelector("[data-layout-eye]")?.getAttribute("aria-label")).toBe("Show Voice chat");
    click(row("sections", "voiceChat").querySelector("[data-layout-eye]"));
    expect(getUiLayout().zones.botPanelSections.hidden).toEqual([]);
    // a message bar button and a head button hide the same way
    click(row("messageBar", "usage").querySelector("[data-layout-eye]"));
    click(row("buttons", "share").querySelector("[data-layout-eye]"));
    expect(getUiLayout().zones.composerBar.hidden).toEqual(["usage"]);
    expect(getUiLayout().zones.botPanelButtons.hidden).toEqual(["share"]);
  });

  it("uses the existing Suggested and Permissions switches for their eyes", () => {
    mount();
    const eye = row("sections", "suggestions").querySelector("[data-layout-eye]");
    click(eye);
    expect(suggestionsShown).toBe(false);
    expect(getUiLayout().zones.botPanelSections.hidden).toEqual([]);
    // it keeps its place in the order
    expect(names("sections")[1]).toBe("suggestions");
    expect(row("sections", "suggestions").hasAttribute("data-layout-hidden")).toBe(true);
    expect(eye?.getAttribute("aria-label")).toBe("Show suggestions");
    expect(eye?.getAttribute("title")).toBe("Show the Suggestions card in the bot panel");

    const permissionsEye = row("sections", "permissions").querySelector("[data-layout-eye]");
    expect(permissionsEye?.getAttribute("aria-label")).toBe("Show permissions");
    expect(permissionsEye?.getAttribute("title")).toBe("Show the Permissions section in the bot panel");
    click(permissionsEye);
    expect(permissionsEye?.getAttribute("aria-label")).toBe("Hide Permissions");
    expect(getUiLayout().zones.botPanelSections.hidden).toEqual([]);
  });

  it("moves with Move up and Move down, the focus staying on the moved row", async () => {
    mount();
    click(row("sections", "taskList").querySelector('[data-layout-move="up"]'));
    await frame();
    expect(names("sections").slice(2, 6)).toEqual(["computer", "desktopFolders", "taskList", "voiceChat"]);
    expect(document.activeElement?.closest("[data-layout-item]")?.getAttribute("data-layout-item")).toBe("taskList");
    // the model chip steps over the field to its left, then the split holds + and the chip
    click(row("messageBar", "model").querySelector('[data-layout-move="up"]'));
    expect(names("messageBar")).toEqual(["plus", "model", "context", "usage", "voice"]);
    expect(getUiLayout().zones.composerBar).toMatchObject({ order: ["plus", "model", "usage", "voice"], left: 2 });
    // the first row cannot go up, the last cannot go down
    expect((row("tabs", "panel:activity").querySelector('[data-layout-move="up"]') as HTMLButtonElement).disabled).toBe(true);
    expect((row("messageBar", "voice").querySelector('[data-layout-move="down"]') as HTMLButtonElement).disabled).toBe(true);
    click(row("tabs", "panel:coding").querySelector('[data-layout-move="up"]'));
    expect(names("tabs")).toEqual(["panel:activity", "panel:coding", "panel:library"]);
  });

  it("keeps the page bar through both Settings resets because each owns only its lists", () => {
    const pageBar = { person: "ada", order: ["comments"], shown: ["comments"] };
    setUiLayout({ ...defaultUiLayout(), pageBar });
    mount();
    for (const group of ["botPanel", "messageBar"]) {
      click(host.querySelector(`[data-settings-layout="${group}"] [data-layout-reset]`));
      expect(getUiLayout().pageBar).toEqual(pageBar);
    }
  });

  it("Reset puts back the defaults of its own lists", () => {
    let layout = hideInZone(defaultUiLayout(), "botPanelButtons", "close");
    layout = hideInZone(layout, "botPage", "panel:library");
    layout = hideInZone(layout, "composerBar", "usage");
    setUiLayout(layout);
    setShowSuggestions(false);
    mount();
    click(host.querySelector('[data-settings-layout="botPanel"] [data-layout-reset]'));
    expect(getUiLayout().zones.botPanelButtons).toEqual(defaultUiLayout().zones.botPanelButtons);
    expect(getUiLayout().zones.botPage).toEqual(defaultUiLayout().zones.botPage);
    expect(suggestionsShown).toBe(true);
    // the message bar keeps its own until its own Reset
    expect(getUiLayout().zones.composerBar.hidden).toEqual(["usage"]);
    click(host.querySelector('[data-settings-layout="messageBar"] [data-layout-reset]'));
    // the message bar Reset also says the context's place goes on purpose (#10518 C)
    const defaults = defaultUiLayout();
    defaults.zones.composerBar = { ...defaults.zones.composerBar, contextKept: null };
    expect(getUiLayout()).toEqual(defaults);
  });

  it("keeps panel controls in Layout and message bar buttons in Conversation", () => {
    const page = readFileSync(join(import.meta.dirname, "AppearanceSettings.tsx"), "utf8");
    expect(page).toMatch(/<MessageBarRow \/>\s*<MessageBarLayoutFold \/>/);
    expect(page).toMatch(/<BotPanelLayoutFold \/>\s*<BotPanelHeadAlignRow \/>/);
    expect(page).not.toMatch(/rowId="(?:showSuggestions|showPermissions)"/);
  });
});

it("lists Research beside the + where the layout offers it, and nowhere else by default", () => {
  const ids = (layout: typeof sagax) => messageBarItems(getUiLayout(), layout.composer).map((item) => item.id);
  expect(ids(sagax)).toEqual(["plus", "field", "model", "context", "usage", "voice"]);
  // the plan at the start of the box, the context beside the model (#10385)
  expect(ids(claude)).toEqual(["plus", "research", "usage", "field", "model", "context", "voice"]);
  // the plan keeps its seat while Research passes it, and nothing of it is saved
  flushSync(() => messageBarItems(getUiLayout(), claude.composer)[1]!.down!());
  expect(ids(claude)).toEqual(["plus", "usage", "field", "research", "model", "context", "voice"]);
  expect(getUiLayout().zones.composerBar).toMatchObject({ order: ["plus", "research", "model", "usage", "voice"], left: 1 });
  flushSync(() => messageBarItems(getUiLayout(), claude.composer)[3]!.up!());
  expect(ids(claude)).toEqual(["plus", "research", "usage", "field", "model", "context", "voice"]);
});

it.each([
  ["saved", (layout: ReturnType<typeof defaultUiLayout>) => placeComposerResearch(layout)],
  ["hidden", (layout: ReturnType<typeof defaultUiLayout>) => hideInZone(layout, "composerBar", "research")],
])("leaves a %s Research out where the layout does not offer it, and keeps it saved", (_, arrange) => {
  setUiLayout(arrange(defaultUiLayout()));
  const before = getUiLayout().zones.composerBar;
  expect(messageBarItems(getUiLayout(), sagax.composer).map((item) => item.id)).toEqual(["plus", "field", "model", "context", "usage", "voice"]);
  expect(messageBarItems(getUiLayout(), sagax.composer).filter((item) => item.hidden)).toEqual([]);
  expect(getUiLayout().zones.composerBar).toEqual(before);
});

it("steps over a saved Research where the layout does not offer it", () => {
  setUiLayout(placeComposerResearch(defaultUiLayout()));
  const items = () => messageBarItems(getUiLayout(), sagax.composer);
  const ids = () => items().map((item) => item.id);
  flushSync(() => items().find((item) => item.id === "plus")!.down!());
  expect(ids()).toEqual(["field", "plus", "model", "context", "usage", "voice"]);
  flushSync(() => items().find((item) => item.id === "plus")!.up!());
  expect(ids()).toEqual(["plus", "field", "model", "context", "usage", "voice"]);
  expect(getUiLayout().zones.composerBar.order).toContain("research");
});

it.each(["grok"] as const)("omits shown and hidden model choices in %s without losing them", (preset) => {
  const { composer } = INTERFACE_LAYOUTS[preset];
  const layout = placeComposerResearch(defaultUiLayout());
  for (const saved of [layout, hideInZone(layout, "composerBar", "model")]) {
    const before = messageBarItems(saved, claude.composer).find((item) => item.id === "model");
    expect(messageBarItems(saved, composer).map((item) => item.id)).toEqual(["plus", "field", "context", "usage", "voice"]);
    expect(messageBarItems(saved, claude.composer).find((item) => item.id === "model")?.hidden).toBe(before?.hidden);
  }
});

it("shows, hides and moves the context and the plan apart, and writes nothing of them while both are at their seat (#10385)", () => {
  const item = (composer: typeof claude.composer, id: string) => messageBarItems(getUiLayout(), composer).find((entry) => entry.id === id)!;
  flushSync(() => item(claude.composer, "voice").toggle());
  flushSync(() => item(claude.composer, "voice").toggle());
  // Research took its place, as on any edit in this layout; the other layouts keep the plan where it was
  expect(getUiLayout().zones.composerBar).toMatchObject({ order: ["plus", "research", "model", "usage", "voice"], hidden: [], left: 2 });
  flushSync(() => item(claude.composer, "context").toggle());
  expect([item(claude.composer, "context").hidden, item(claude.composer, "usage").hidden]).toEqual([true, false]);
  flushSync(() => item(claude.composer, "context").toggle());
  flushSync(() => item(claude.composer, "usage").toggle());
  expect([item(claude.composer, "context").hidden, item(claude.composer, "usage").hidden]).toEqual([false, true]);
});

it("Claude: moving voice, the model or + saves that button alone, and the layouts with one ring keep the plan where it was (#10385)", () => {
  for (const [id, move, order, left, listed] of [
    ["voice", "up", ["plus", "research", "voice", "model", "usage"], 2, ["plus", "field", "voice", "model", "context", "usage"]],
    // the plan stays before the voice button, where it was seen
    ["model", "down", ["plus", "research", "usage", "voice", "model"], 2, ["plus", "field", "context", "usage", "voice", "model"]],
    ["plus", "up", null, 0, null],
  ] as const) {
    flushSync(() => setUiLayout(defaultUiLayout()));
    const item = messageBarItems(getUiLayout(), claude.composer).find((entry) => entry.id === id)!;
    if (!order) { expect(item[move]).toBeUndefined(); continue; }
    flushSync(() => item[move]!());
    expect(getUiLayout().zones.composerBar).toMatchObject({ order, left, hidden: [] });
    expect(messageBarItems(getUiLayout(), sagax.composer).map((entry) => entry.id)).toEqual(listed);
  }
  // the model last among the others, only the context it carries is past it: no arrow that does nothing
  const last = editMessageBar(defaultUiLayout(), "two", "voice", (view) => stepComposerItem(view, "voice", -1));
  expect(messageBarItems(last, claude.composer).map((entry) => [entry.id, Boolean(entry.down)]).slice(-2)).toEqual([["model", false], ["context", false]]);
});
