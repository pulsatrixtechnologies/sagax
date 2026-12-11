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
  return { posted, frame: { contentWindow: { postMessage: (message: unknown) => posted.push(message) } } as unknown as HTMLIFrameElement };
}

describe("a reading link follows its self-refreshing page (D-20261211-002)", () => {
  it("reads the stored last data when its stream says the page refreshed, and hands it to the page's frame", async () => {
    vi.stubGlobal("location", { pathname: "/pages/view/tok.sig" });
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
