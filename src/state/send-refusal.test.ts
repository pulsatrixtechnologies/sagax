// #5954: a send the server refused used to leave only a line at the top of the
// transcript, gone in six seconds, while the person was looking at the composer
// where the words had come back. The store now hands the refusal sentence to
// the caller that restores the draft, and the failure behind it.
import { createElement, type Dispatch } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  initialState,
  StoreProvider,
  useStore,
  type Action,
} from "./store";

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const flush = async () => { for (let index = 0; index < 30; index += 1) await Promise.resolve(); };

function mount(request: typeof fetch) {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("window", {});
  let dispatch!: Dispatch<Action>;
  function Capture() { dispatch = useStore().dispatch; return null; }
  renderToStaticMarkup(createElement(StoreProvider, null, createElement(Capture)));
  return {
    send: (onError: (reason: string, failure?: unknown) => void) => {
      dispatch({ type: "send", botId: "bot", threadId: "thread", text: "look at this", sendId: "send-5954", onError });
    },
  };
}

afterEach(() => {
  initialState.bots = [];
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a send the server refuses", () => {
  it("gives the composer the sentence for a body the route would not read", async () => {
    const requested = vi.fn<typeof fetch>(async (path) =>
      String(path).endsWith("/api/bots/bot/messages")
        ? response({ error: "body too large", code: "body_too_large" }, 413)
        : response({}));
    const controls = mount(requested);
    const seen: Array<{ reason: string, status?: number }> = [];
    controls.send((reason, failure) => {
      seen.push({ reason, status: (failure as { status?: number } | undefined)?.status });
    });
    await flush();
    expect(requested.mock.calls.some(([path]) => String(path).endsWith("/api/bots/bot/messages"))).toBe(true);
    expect(seen).toEqual([{
      reason: "This message is too large to send in one request. Attach long text as a file, or send it in parts.",
      status: 413,
    }]);
  });

  // A proxy or an older server answers a 413 with no body of its own: the app
  // words that refusal too, instead of leaving the composer silent.
  it("words a refusal that carries no code", async () => {
    const requested = vi.fn<typeof fetch>(async (path) =>
      String(path).endsWith("/api/bots/bot/messages") ? new Response("", { status: 413 }) : response({}));
    const controls = mount(requested);
    const seen: string[] = [];
    controls.send((reason) => { seen.push(reason); });
    await flush();
    expect(seen).toEqual(["That's too large to send."]);
  });
});
