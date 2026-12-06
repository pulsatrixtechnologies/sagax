import { Children, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { collapseBotExchanges } from "@/lib/bot-exchange";
import { setLocale } from "@/lib/i18n";
import { BotEditorStore, initialState, type AppState, type Message, type useStore } from "@/state/store";
import { BotExchangeChip } from "./BotExchangeChip";

// These lines exist only with threads on; the unified chat (the default)
// draws none of them (unified-chat.guard.test.ts).
vi.mock("@/lib/thread-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/thread-preferences")>(),
  useShowThreads: () => true,
}));

const NOTE = "[Message from @Quasar, another bot in this Sagax workspace. Reply to them.]\n\nWhich database?";

beforeAll(() => {
  vi.stubGlobal("window", {});
  setLocale("en");
});
afterAll(() => vi.unstubAllGlobals());

function run(steps: Message[] = []) {
  const now = Date.now();
  const messages = [
    { id: "p", role: "user", kind: "text", text: NOTE, at: now, peerAsk: { botId: "cry", name: "Quasar" } },
    ...steps,
    { id: "r", role: "bot", kind: "text", text: "Studio Server → Quasar, pour info", at: now + 1000, requestMessageId: "p" },
  ] as Message[];
  const items = collapseBotExchanges(messages, {
    selfBotId: "un",
    self: { id: "un", name: "Studio Server", color: "orange" },
  });
  const exchange = items.find((item) => item.kind === "exchange");
  if (!exchange || exchange.kind !== "exchange") throw new Error("expected a run");
  return exchange.run;
}

describe("BotExchangeChip", () => {
  it("draws a closed chip and hides the bot-to-bot bodies", () => {
    const markup = renderToStaticMarkup(createElement(BotExchangeChip, { run: run() }));
    expect(markup).toContain("Open the chat");
    expect(markup).not.toContain("2 messages with");
    expect(markup).toContain("Quasar");
    expect(markup).not.toContain("Which database?");
    expect(markup).not.toContain("pour info");
    expect(markup).not.toContain("bot-exchange-sheet");
    expect(markup).not.toContain("Close Chat");
  });

  it("goes to that bot's conversation instead of opening the sheet", () => {
    const onGo = vi.fn(() => true);
    let tree: ReactNode;
    function Capture() {
      tree = BotExchangeChip({ run: run(), onGo });
      return tree;
    }
    renderToStaticMarkup(createElement(Capture));
    const click = (node: ReactNode): boolean => {
      for (const child of Children.toArray(node)) {
        if (!isValidElement<{ onClick?: () => void; children?: ReactNode }>(child)) continue;
        if (typeof child.props.onClick === "function") {
          child.props.onClick();
          return true;
        }
        if (click(child.props.children)) return true;
      }
      return false;
    };
    expect(click(tree!)).toBe(true);
    expect(onGo).toHaveBeenCalledOnce();
  });

  it("never draws a tool call as a line, and shows it as a chip only with Tool calls on", () => {
    // #4171: the sheet reads the person's setting from the store, as the chat does.
    const withToolCalls = (node: ReturnType<typeof createElement>) => createElement(BotEditorStore, {
      value: { state: { ...initialState, config: { features: { showToolCalls: true } } as AppState["config"] }, dispatch: () => {} } as unknown as ReturnType<typeof useStore>,
      children: node,
    });
    const now = Date.now();
    const steps = [
      { id: "t1", role: "bot", kind: "activity", at: now + 100, requestMessageId: "p", tool: { name: "search_tool", ok: true } },
      { id: "t2", role: "bot", kind: "activity", at: now + 200, requestMessageId: "p", tool: { name: "use_tool", ok: true } },
    ] as unknown as Message[];
    const hidden = renderToStaticMarkup(createElement(BotExchangeChip, { run: run(steps), forceOpen: true }));
    expect(hidden).toContain("pour info");
    expect(hidden).not.toContain("search_tool");
    expect(hidden).not.toContain("use_tool");
    const shown = renderToStaticMarkup(withToolCalls(createElement(BotExchangeChip, { run: run(steps), forceOpen: true })));
    expect(shown).toContain('data-testid="tool-activity"');
    expect(shown).toContain("Looked for a tool");
    expect(shown).not.toContain("Used search tool");
    // a step row, not a bubble: the tool never sits in a speech bubble
    expect(shown).not.toMatch(/rounded-\[18px\][^>]*>(Looked for a tool|Used a tool)</);
  });

  it("opens the stored lines in the chat column, not over the viewport", () => {
    const markup = renderToStaticMarkup(createElement(BotExchangeChip, { run: run(), forceOpen: true }));
    expect(markup).toContain("bot-exchange-sheet");
    expect(markup).toContain('data-testid="bot-exchange-close"');
    expect(markup).toContain("Which database?");
    expect(markup).not.toContain("another bot in this Sagax");
    expect(markup).toContain("Studio Server → Quasar, pour info");
    // #3245: a bot-to-bot sheet closes from its Close Chat pill, no X
    expect(markup).not.toContain("data-window-close");
    expect(markup).toContain("Close Chat");
    expect(markup).toContain("Today");
    expect(markup).toContain('data-testid="transcript-date"');
    expect(markup).toContain("self-end pb-1 text-[11px] tabular-nums");
    expect(markup).toContain(">Studio Server<");
    expect(markup).toContain(">Quasar<");
    expect(markup).toMatch(/absolute z-20 flex min-h-0 flex-col bg-app inset-0/);
    expect(markup).not.toContain("fixed");
    expect(markup).not.toContain("document.body");
  });

  it("lays the lines out like a 1:1 chat: the shared column, Markdown, the header's first bot at the start and the other at the end in its colour", () => {
    const markup = renderToStaticMarkup(createElement(BotExchangeChip, { run: run(), forceOpen: true }));
    expect(markup).toContain("max-w-[960px]");
    expect(markup).not.toContain("max-w-xl");
    expect(markup).toContain('data-testid="transcript-date"');
    // Studio Server opens the header: its line is a bot reply, start side, grey
    expect(markup).toMatch(/data-side="start"[^>]*>(?:(?!data-side).)*bg-bubble-bot(?:(?!data-side).)*pour info/s);
    // Quasar answers from the person's side, its bubble in its own colour
    expect(markup).toMatch(/data-side="end"[^>]*style="[^"]*--color-bubble-user[^"]*"/);
    expect(markup).toMatch(/data-side="end"[^>]*>(?:(?!data-side).)*bg-bubble-user(?:(?!data-side).)*Which database\?/s);
    // name and mascot once per run, like a room
    expect(markup).toContain(">Studio Server<");
    expect(markup).toContain(">Quasar<");
  });

  it("stamps Aujourd'hui when the app language is French", () => {
    setLocale("fr");
    const markup = renderToStaticMarkup(createElement(BotExchangeChip, { run: run(), forceOpen: true }));
    expect(markup).toMatch(/Aujourd(&#x27;|')hui/);
    expect(markup).toContain(">Fermer la conversation<");
    setLocale("en");
  });
});
