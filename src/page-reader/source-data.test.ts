// A reading link follows its self-refreshing page live (D-20261211-002,
// src/page-reader/source-data.ts): the link's own stream, then its stored
// last data, into the page's frame; nothing for any other page.
import { afterEach, describe, expect, it, vi } from "vitest";

import { ARTIFACT_DATA_MESSAGE } from "../../shared/artifacts";
import type { ReaderBoot } from "../../shared/page-reader";
import { followSourceData, linkDataChanged, parseLinkData } from "./source-data";

afterEach(() => { vi.unstubAllGlobals(); });

const boot = (refreshes: boolean): ReaderBoot => ({ v: 1, lang: "en", title: "Open tickets", kind: "html", version: 2, can: { share: false, annotate: false }, ...(refreshes ? { refreshes: true as const } : {}) });

function fakeStream() {
  const listeners = new Map<string, Array<(event: { data: string }) => void>>();
  const opened: string[] = [];
  let closed = false;
  return {
    opened,
    get closed() { return closed; },
    open: (url: string) => {
      opened.push(url);
      return {
        addEventListener: (type: string, fn: (event: { data: string }) => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
        close: () => { closed = true; },
      } as unknown as EventSource;
    },
    send: (type: string, data: string) => (listeners.get(type) ?? []).forEach((fn) => fn({ data })),
  };
}

function frameCatching() {
  const posted: unknown[] = [];
  const frame = Object.assign(new EventTarget(), { contentWindow: { postMessage: (message: unknown) => posted.push(message) } });
  return { posted, frame: frame as unknown as HTMLIFrameElement, loaded: () => frame.dispatchEvent(new Event("load")) };
}

function wrapper(readyState: DocumentReadyState) {
  vi.stubGlobal("location", { pathname: "/pages/view/tok.sig" });
  vi.stubGlobal("document", { readyState });
  const target = new EventTarget();
  vi.stubGlobal("window", target);
  return target;
}

describe("a reading link follows its self-refreshing page (D-20261211-002)", () => {
  it("reads the stored last data when its stream says the page refreshed, and hands it to the page's frame", async () => {
    wrapper("complete");
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return { ok: true, status: 200, json: async () => ({ value: { count: 7 }, at: 1_800_000_000_000 }) };
    });
    const stream = fakeStream();
    const { frame, posted } = frameCatching();
    const stop = followSourceData(frame, boot(true), stream.open);
    expect(stream.opened).toEqual(["/pages/live/tok.sig"]);
    stream.send("page.changed", JSON.stringify({ change: "data" }));
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(fetched).toEqual(["/pages/data/tok.sig"]);
    expect(posted[0]).toEqual({ type: ARTIFACT_DATA_MESSAGE, data: { count: 7 }, at: 1_800_000_000_000 });
    // anything else on the stream reads nothing
    stream.send("page.changed", JSON.stringify({ change: "version" }));
    stream.send("page.changed", "not json");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fetched).toHaveLength(1);
    stop();
    expect(stream.closed).toBe(true);
  });

  it("takes the authorized snapshot on open and reconnect, including before the frame is ready", async () => {
    const documentWindow = wrapper("interactive");
    let value = 7;
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ value, at: value }) }));
    vi.stubGlobal("fetch", fetch);
    const stream = fakeStream();
    const { frame, posted, loaded } = frameCatching();
    const stop = followSourceData(frame, boot(true), stream.open);

    stream.send("open", "");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetch).toHaveBeenCalledWith("/pages/data/tok.sig", expect.anything());
    expect(posted).toEqual([]);
    loaded();
    documentWindow.dispatchEvent(new Event("load"));
    expect(posted).toEqual([{ type: ARTIFACT_DATA_MESSAGE, data: 7, at: 7 }]);

    value = 9;
    stream.send("open", "");
    await vi.waitFor(() => expect(posted.at(-1)).toEqual({ type: ARTIFACT_DATA_MESSAGE, data: 9, at: 9 }));
    expect(posted).toHaveLength(2);
    stop();
  });

  it("flushes a snapshot when the wrapper finishes loading after an already loaded frame", async () => {
    const documentWindow = wrapper("interactive");
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ value: 3, at: 4 }) }));
    const stream = fakeStream();
    const { frame, posted } = frameCatching();
    const stop = followSourceData(frame, boot(true), stream.open);
    stream.send("open", "");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(posted).toEqual([]);
    documentWindow.dispatchEvent(new Event("load"));
    expect(posted).toEqual([{ type: ARTIFACT_DATA_MESSAGE, data: 3, at: 4 }]);
    stop();
  });

  it("drops an earlier read that returns after a newer event and drops reads after stop", async () => {
    wrapper("complete");
    const pending: Array<(value: number) => void> = [];
    vi.stubGlobal("fetch", () => new Promise((resolve) => {
      pending.push((value) => resolve({ ok: true, status: 200, json: async () => ({ value, at: value }) }));
    }));
    const stream = fakeStream();
    const { frame, posted } = frameCatching();
    const stop = followSourceData(frame, boot(true), stream.open);
    stream.send("open", "");
    stream.send("page.changed", '{"change":"data"}');
    pending[1]!(8);
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    pending[0]!(4);
    stream.send("open", "");
    stop();
    pending[2]!(12);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(posted).toEqual([{ type: ARTIFACT_DATA_MESSAGE, data: 8, at: 8 }]);
  });

  it("opens no stream for a page that does not refresh itself, nor outside a reading link", () => {
    const { frame } = frameCatching();
    vi.stubGlobal("location", { pathname: "/pages/view/tok.sig" });
    const plain = fakeStream();
    followSourceData(frame, boot(false), plain.open);
    expect(plain.opened).toEqual([]);
    vi.stubGlobal("location", { pathname: "/pages/preview/page1234/2" });
    const preview = fakeStream();
    followSourceData(frame, boot(true), preview.open);
    expect(preview.opened).toEqual([]);
  });

  it("takes only a data answer and a data change", () => {
    expect(parseLinkData({ value: { a: 1 }, at: 5 })).toEqual({ value: { a: 1 }, at: 5 });
    expect(parseLinkData({ value: null, at: null })).toEqual({ value: null, at: null });
    expect(parseLinkData({ error: "This page does not exist." })).toBeNull();
    expect(parseLinkData([1])).toBeNull();
    expect(linkDataChanged('{"change":"data"}')).toBe(true);
    expect(linkDataChanged('{"change":"version"}')).toBe(false);
    expect(linkDataChanged("")).toBe(false);
  });
});
