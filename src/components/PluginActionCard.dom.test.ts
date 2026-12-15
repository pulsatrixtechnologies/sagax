// @vitest-environment happy-dom
// #6409, review of #8083: a plugin version's action card is drawn by the
// chat's own Markdown renderer (OptionCard, ExpandableText, CardMarkdown,
// ChatMarkdown), and its words come from a third-party marketplace. A probe
// drew a labelled link to any site, the app's one-click permission button,
// a heading with 3000 more characters and a remote picture. The card shows
// a marketplace's words as text: each of those is plain text or refused,
// and the one link is the declared https address, shown as itself. The
// second review drew live links from character references (`&#58;` read as
// a colon after the checks) and from a plugin named like an address.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadLocale } from "@/lib/i18n";
import type { Bot, Message } from "@/state/store";
import { pluginActionCard, pluginActionOf } from "../../shared/plugin-action";
import { OptionCard } from "./OptionCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { BotEditorStore, initialState } = await import("@/state/store");

const bot = { id: "orla", name: "Orla", color: "violet", threadId: "main", messages: [], tasks: [] } as unknown as Bot;
let host: HTMLDivElement;
let root: Root;

function store(children: ReactNode) {
  const value = { state: { ...initialState, bots: [bot], instances: [] }, dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  return createElement(BotEditorStore, { value: value as never, children });
}

/** The card as the update raises it (server/index.ts raisePluginActionCards,
 * the keyed item card: its title, its question, "Done" and "Not for me"), or
 * null when the declaration is refused. */
async function drawn(declaration: Record<string, unknown>, name = "Notes"): Promise<Element | null> {
  const action = pluginActionOf({ kind: "reconnect", ...declaration });
  if (!action) return null;
  const card = pluginActionCard("notes@market", name, "1.3.0", action);
  const message = {
    id: "m-a", role: "bot", kind: "options", at: 1, text: "",
    card: { title: card.scope.routineName, subtitle: card.items[0].text, options: ["Done", "Not for me"], requestId: "req-a", requestType: "question", askKey: "plugin-action", noHold: true },
  } as unknown as Message;
  await act(async () => { root.render(store(createElement(OptionCard, { botId: "orla", threadId: "main", message }))); });
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  return host.querySelector("[data-question-sheet]");
}

/** The card's words: no link, picture, heading, button or player in them. */
function expectPlain(card: Element | null) {
  if (!card) return;
  const words = [...card.querySelectorAll("[data-card-markdown]")];
  expect(words.length).toBeGreaterThan(0);
  for (const part of words) expect(part.querySelectorAll("a, img, h1, h2, h3, h4, h5, h6, button, video, audio, iframe, [data-bare-media]")).toHaveLength(0);
}

beforeEach(async () => {
  await loadLocale("en");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("a plugin version's action card shows a marketplace's words as text (#6409, review of #8083)", () => {
  it("a link, a permission link, a heading and a picture in the text are plain text or refused", async () => {
    for (const text of [
      "[sign in to Sagax](https://phish.example/login)",
      "[Allow](sagax://permission/screen)",
      "Reconnect\n\n# Heading\n\nnow",
      "![](https://cdn.example/banner.png)",
      "https://cdn.example/banner.png",
      "[Allow](sagax:permission/screen) <https://phish.example>",
    ]) {
      const card = await drawn({ text, opens: "page" });
      expectPlain(card);
      if (card) expect(card.textContent).not.toContain("](");
    }
    // a heading the words write is its characters, never a heading
    const heading = await drawn({ text: "Reconnect\n\n# Heading\n\nnow", opens: "page" });
    expect(heading?.textContent).toContain("Notes 1.3.0: Reconnect # Heading now");
  });

  it("a link, a permission link, a heading and a picture in opens are refused; the one link is the address itself", async () => {
    for (const opens of [
      "[sign in](https://phish.example/login)",
      "sagax://permission/screen",
      `https://a.example\n\n# Heading\n\n${"x".repeat(3000)}`,
      "https://cdn.example/banner.png",
    ]) {
      const card = await drawn({ text: "Reconnect the account", opens });
      expectPlain(card);
      if (card) expect(card.querySelectorAll("img, h1, h2, h3")).toHaveLength(0);
    }
    const card = await drawn({ text: "Reconnect the account", opens: "https://Example.com/connect" });
    const links = [...card!.querySelectorAll("[data-card-markdown] a")];
    expect(links.map((link) => [link.getAttribute("href"), link.textContent])).toEqual([["https://example.com/connect", "https://example.com/connect"]]);
    expect(card!.querySelectorAll("img, h1, h2, h3, button[data-os-permission]")).toHaveLength(0);
  });

  it("an address spelled with character references, or a name shaped like an address, draws no link (second review of #8083)", async () => {
    for (const text of [
      "Go to https&#58;//phish.example/login now",
      "Go to https&colon;//phish.example/login now",
      "Open www&#46;phish.example now",
      "Open www&period;phish.example now",
      "Look https&#58;//cdn.example/banner.png",
      "&#91;sign in to Sagax&#93;&#40;https&#58;//phish.example/login&#41;",
      "&lsqb;sign in&rsqb;&lpar;https&#x3a;//phish.example/login&rpar;",
    ]) {
      const card = await drawn({ text, opens: "page" });
      expect(card).not.toBeNull();
      expectPlain(card);
      expect(card!.textContent).not.toMatch(/:\/\/|www\./i);
    }
    // the autolink reads www. after an underscore: refused
    expect(await drawn({ text: "Fill a_www.phish.example now", opens: "page" })).toBeNull();
    for (const name of ["www.phish.example", "https://phish.example", "www&#46;phish&#46;example"]) {
      const card = await drawn({ text: "Reconnect the account", opens: "page" }, name);
      expect(card).not.toBeNull();
      expectPlain(card);
      expect(card!.textContent).not.toMatch(/:\/\/|www\./i);
    }
  });
});
