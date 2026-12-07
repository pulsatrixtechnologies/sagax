// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CONNECTION_NOTICE_DEBOUNCE_MS, RECONNECTED_SHOW_MS, resetConnectionNoticeForTests, type ConnectorStatus } from "@/lib/connection-notice";
import { publishLiveFrame } from "@/lib/live-events";
import { canOpenPersonalHere, ConnectionNotice, LaunchOpenPersonal } from "./ConnectionNotice";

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

// #6578: the desktop app on an organization server's page offers Personal,
// this computer's own Sagax, when that server cannot be reached.
const serverDown = async () => {
  request.mockImplementation(async (input) => {
    if (String(input).includes("/api/health")) throw new TypeError("Failed to fetch");
    return Response.json({ perspicax: null });
  });
  Object.assign(connection, { connected: false, disconnectedAt: Date.now() });
  await render();
  await act(async () => vi.advanceTimersByTime(CONNECTION_NOTICE_DEBOUNCE_MS + 1_500));
};
const personalAction = () => host.querySelector<HTMLButtonElement>("[data-connection-notice-action='personal']");

it("offers Personal when the organization server is unreachable, through the desktop bridge (#6578)", async () => {
  const openPersonal = vi.fn(async () => {});
  vi.stubGlobal("ogb", { accounts: { openPersonal } });
  await serverDown();
  expect(kind()).toBe("server_unreachable");
  expect(personalAction()?.textContent).toBe("Open Personal");
  expect(personalAction()?.closest(".window-no-drag, [class*='window-no-drag']")).not.toBeNull();
  await act(async () => personalAction()!.click());
  expect(openPersonal).toHaveBeenCalledTimes(1);
});

it("offers nothing more on Personal's own page, in a browser, or for Perspicax (#6578)", async () => {
  vi.stubGlobal("ogb", { accounts: { openPersonal: vi.fn() }, environments: { switch: vi.fn() } });
  await serverDown();
  expect(kind()).toBe("server_unreachable");
  expect(personalAction()).toBeNull();
  vi.stubGlobal("ogb", undefined);
  await render();
  expect(personalAction()).toBeNull();
  vi.stubGlobal("ogb", { accounts: { openPersonal: vi.fn() } });
  Object.assign(connection, { connected: true, disconnectedAt: null });
  await render();
  await send(outage());
  expect(kind()).toBe("perspicax_unreachable");
  expect(personalAction()).toBeNull();
});

it("tells an organization server's page from Personal's own (#6578)", () => {
  expect(canOpenPersonalHere({ accounts: { openPersonal: async () => {} } })).toBe(true);
  expect(canOpenPersonalHere({ accounts: { openPersonal: async () => {} }, environments: { switch: async () => {} } })).toBe(false);
  expect(canOpenPersonalHere({})).toBe(false);
  expect(canOpenPersonalHere(undefined)).toBe(false);
});

it("the launch screen of a server that never answered offers Personal after the notice's wait (#6578)", async () => {
  const openPersonal = vi.fn(async () => {});
  vi.stubGlobal("ogb", { accounts: { openPersonal } });
  await act(async () => root.render(createElement(LaunchOpenPersonal)));
  expect(host.querySelector("[data-launch-open-personal]")).toBeNull();
  await act(async () => vi.advanceTimersByTime(CONNECTION_NOTICE_DEBOUNCE_MS + 1));
  const button = host.querySelector<HTMLButtonElement>("[data-launch-open-personal] button");
  expect(button?.textContent).toBe("Open Personal");
  await act(async () => button!.click());
  expect(openPersonal).toHaveBeenCalledTimes(1);
});
