// The bar's buttons keep the handlers they had before the visual rebuild.
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("window", { setInterval: () => 0, clearInterval: () => {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
});

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: original.initialState, dispatch: () => {} }) };
});

import type { Bot } from "@/state/store";
import type { CallControls } from "@/lib/voice-mode/live-call-store";
import { VoiceModeBar } from "./VoiceModeBar";
import { CallBarRow } from "./CallBarRow";
import { setCallBarFolded, resetCallBarFolded, callBarFolded } from "@/lib/voice-mode/call-bar-fold";

const bot = {
  id: "nova", threadId: "nova-main", name: "Nova", title: "", description: "", notifications: true,
  color: "violet", unread: false, messages: [], modelSelection: { instanceId: "fake", model: "test" },
} as unknown as Bot;

type ElementProps = { children?: ReactNode; onClick?: (event?: { stopPropagation?: () => void }) => void; [key: string]: unknown };

function findElement(tree: ReactNode, match: (props: ElementProps) => boolean): ReactElement<ElementProps> | undefined {
  if (!tree || typeof tree !== "object" || !("props" in tree)) return undefined;
  const element = tree as ReactElement<ElementProps>;
  if (match(element.props)) return element;
  const children = element.props.children;
  const list = Array.isArray(children) ? children : children != null ? [children] : [];
  for (const child of list) {
    const found = findElement(child, match);
    if (found) return found;
  }
  return undefined;
}

describe("call bar handlers", () => {
  it("Mute, Hang up, Transcript and Call settings call the same actions as before", () => {
    resetCallBarFolded();
    const setMuted = vi.fn();
    const onEnd = vi.fn();
    const call = {
      analysers: { mic: null, bot: null },
      enrolled: false,
      endpointMs: 850,
      modelsReady: true,
      setMuted,
      pushToTalk: vi.fn(),
      interrupt: vi.fn(),
      hold: vi.fn(),
      resume: vi.fn(),
      enroll: async () => false,
      forgetVoice: () => {},
      current: { phase: "listening", muted: false, botBusy: false, botAudible: false, ducked: false, duplex: false, backgroundWork: false },
    } as unknown as CallControls;
    const html = renderToStaticMarkup(createElement(VoiceModeBar, {
      bot,
      call,
      state: { phase: "listening", muted: false, botBusy: false, botAudible: false, ducked: false, duplex: false, backgroundWork: false },
      heard: "",
      note: null,
      refusal: null,
      transcript: [],
      onRetry: () => {},
      onEnd,
    }));
    expect(html).toContain('aria-label="Hang up"');
    expect(html).toContain('aria-label="Mute"');
    expect(html).toContain('aria-label="Transcript"');
    expect(html).toContain('aria-label="Call settings"');
    let tree: ReactNode = null;
    function Capture() {
      tree = CallBarRow({
        bot,
        state: { phase: "listening", muted: false, botBusy: false, botAudible: false, ducked: false, duplex: false, backgroundWork: false },
        call,
        accent: "#7c5cbf",
        time: "0:00",
        status: "Listening",
        push: false,
        muted: false,
        held: false,
        expanded: false,
        settingsOpen: false,
        transcriptOpen: false,
        gear: { current: null },
        bubble: { current: null },
        cardId: "card",
        toggle: () => {},
        onEnd,
      });
      return tree;
    }
    renderToStaticMarkup(createElement(Capture));
    findElement(tree, (props) => props["data-voice-mute"] !== undefined)?.props.onClick?.();
    expect(setMuted).toHaveBeenCalledWith(true);
    findElement(tree, (props) => props["data-voice-end"] !== undefined)?.props.onClick?.();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(() => findElement(tree, (props) => props["data-voice-gear"] !== undefined)?.props.onClick?.()).not.toThrow();
    expect(() => findElement(tree, (props) => props["data-voice-transcript-toggle"] !== undefined)?.props.onClick?.()).not.toThrow();
  });

  it("takes only the main call bar's props: the Quick bar's own ones left with its call row", () => {
    // D-20261217-018: the Quick bar no longer draws this row (its call is the compact bar's row), so the reduce
    // handler, the inline slot and the write label it passed have no caller left.
    type Props = Parameters<typeof CallBarRow>[0];
    expectTypeOf<Props>().not.toHaveProperty("onReduce");
    expectTypeOf<Props>().not.toHaveProperty("inline");
    expectTypeOf<Props>().not.toHaveProperty("writeLabel");
  });

  it("the mascot reduces the bar when the bot is quiet, and still interrupts when the bot is audible", () => {
    resetCallBarFolded();
    const interrupt = vi.fn();
    const call = {
      analysers: { mic: null, bot: null },
      enrolled: false,
      endpointMs: 850,
      modelsReady: true,
      setMuted: vi.fn(),
      pushToTalk: vi.fn(),
      interrupt,
      hold: vi.fn(),
      resume: vi.fn(),
      enroll: async () => false,
      forgetVoice: () => {},
      current: { phase: "listening", muted: false, botBusy: false, botAudible: false, ducked: false, duplex: false, backgroundWork: false },
    } as unknown as CallControls;
    function draw(botAudible: boolean): ReactNode {
      let tree: ReactNode = null;
      function Capture() {
        tree = CallBarRow({
          bot,
          state: { phase: botAudible ? "speaking" : "listening", muted: false, botBusy: false, botAudible, ducked: false, duplex: false, backgroundWork: false },
          call,
          accent: "#7c5cbf",
          time: "0:00",
          status: "Listening",
          push: false,
          muted: false,
          held: false,
          expanded: false,
          settingsOpen: false,
          transcriptOpen: false,
          gear: { current: null },
          bubble: { current: null },
          cardId: "card",
          toggle: () => {},
          onEnd: () => {},
        });
        return tree;
      }
      renderToStaticMarkup(createElement(Capture));
      return tree;
    }
    const quiet = draw(false);
    expect(findElement(quiet, (props) => props["data-voice-avatar"] !== undefined)?.props["aria-label"]).toBe("Call with Nova, reduce");
    findElement(quiet, (props) => props["data-voice-avatar"] !== undefined)?.props.onClick?.();
    expect(callBarFolded()).toBe(true);
    expect(interrupt).not.toHaveBeenCalled();
    setCallBarFolded(false);
    const audible = draw(true);
    expect(findElement(audible, (props) => props["data-voice-avatar"] !== undefined)?.props["aria-label"]).toBe("Call with Nova, interrupt");
    findElement(audible, (props) => props["data-voice-avatar"] !== undefined)?.props.onClick?.();
    expect(interrupt).toHaveBeenCalledOnce();
    expect(callBarFolded()).toBe(false);
  });
});
