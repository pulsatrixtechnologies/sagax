// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CONNECTION_NOTICE_DEBOUNCE_MS, RECONNECTED_SHOW_MS, resetConnectionNoticeForTests, type ConnectorStatus } from "@/lib/connection-notice";
import { publishLiveFrame } from "@/lib/live-events";
import { ConnectionNotice } from "./ConnectionNotice";

const connection = vi.hoisted(() => ({ connected: true, everConnected: true, disconnectedAt: null as number | null }));
vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: typeof connection) => unknown) => select(connection),
}));

const request = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: Root;
const render = () => act(async () => root.render(createElement(ConnectionNotice)));
const kind = () => host.querySelector("[data-connection-notice]")?.getAttribute("data-connection-notice");
const send = (status: ConnectorStatus) => act(async () => publishLiveFrame({ kind: "connector.status", perspicax: status }));
const outage = (): ConnectorStatus => ({ state: "unreachable", since: Date.now() - CONNECTION_NOTICE_DEBOUNCE_MS });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  request.mockReset().mockResolvedValue(Response.json({ perspicax: null }));
  window.localStorage.clear();
  Object.assign(connection, { connected: true, disconnectedAt: null });
  resetConnectionNoticeForTests();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps the close button outside the desktop drag region and dismisses only this outage", async () => {
  await render();
  const first = outage();
  await send(first);
  const close = host.querySelector("button")!;
  expect(close.closest(".window-no-drag")).not.toBeNull();
  expect(host.querySelector("[data-connection-notice-layer]")?.className).not.toMatch(/translate/);
  await act(async () => close.click());
  await send(first);
  expect(kind()).toBeUndefined();
  await send({ state: "ok", since: Date.now() });
  expect(kind()).toBeUndefined();
  await act(async () => vi.advanceTimersByTime(CONNECTION_NOTICE_DEBOUNCE_MS + 1));
  await send(outage());
  expect(kind()).toBe("perspicax_unreachable");
});

it.each(["healthy", "unconfigured"])("clears an old live outage when the reconnected server reports %s", async (state) => {
  await render();
  await send(outage());
  expect(kind()).toBe("perspicax_unreachable");
  Object.assign(connection, { connected: false, disconnectedAt: Date.now() });
  await render();
  request.mockResolvedValueOnce(Response.json({ perspicax: state === "healthy" ? { state: "ok", since: Date.now() } : null }));
  Object.assign(connection, { connected: true, disconnectedAt: null });
  await render();
  expect(kind()).not.toBe("perspicax_unreachable");
  await act(async () => vi.advanceTimersByTime(RECONNECTED_SHOW_MS + 500));
  expect(kind()).toBeUndefined();
});

it("keeps a new live outage when an earlier status request finishes late", async () => {
  const pending = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(pending.promise);
  await render();
  await send(outage());
  await act(async () => pending.resolve(Response.json({ perspicax: { state: "ok", since: Date.now() } })));
  expect(kind()).toBe("perspicax_unreachable");
});
