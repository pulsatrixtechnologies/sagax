// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, type InstanceInfo, type useStore } from "@/state/store";
import { EngineSetup } from "./EngineSetup";
import { RefreshEngines } from "./EngineLibrary";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const refresh = vi.fn();
const dispatch = vi.fn();
const refreshModels = vi.fn().mockResolvedValue(undefined);
const engine: InstanceInfo = {
  instanceId: "kimi", driverKind: "kimiAgent", displayName: "Kimi",
  snapshot: { state: "unavailable", reason: "Fixture missing CLI" }, models: { default: "", options: [] },
  install: { platform: "linux", command: { linux: "fixture-install" }, signInCommand: "kimi login", server: { package: "kimi-fixture" } },
};
function mount(child: ReactNode = createElement(RefreshEngines)) {
  const store = { state: initialState, dispatch, refreshInstances: refresh, refreshModels } as unknown as ReturnType<typeof useStore>;
  act(() => root.render(createElement(BotEditorStore, { value: store, children: child })));
}
const button = (name: string) => Array.from(host.querySelectorAll("button")).find((node) => node.textContent?.includes(name))!;
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  refresh.mockReset(); dispatch.mockReset(); refreshModels.mockClear();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("shows refresh failure and offers a working retry", async () => {
  refresh.mockRejectedValueOnce(new Error("Fixture server offline")).mockResolvedValueOnce(undefined);
  mount();
  await act(async () => button("Check again").click());
  expect(refresh).toHaveBeenCalledWith({ reportErrors: true });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("previous status is still shown");
  expect(button("Check again").disabled).toBe(false);
  await act(async () => button("Check again").click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toContain("refreshed");
});

it("disables recheck while a probe is running", async () => {
  let finish!: () => void;
  refresh.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  mount();
  act(() => button("Check again").click());
  expect(button("Checking").disabled).toBe(true);
  await act(async () => finish());
  expect(button("Check again").disabled).toBe(false);
});

it("does not claim install success when the returned provider probe is unavailable", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ instances: [engine] }))));
  mount(createElement(EngineSetup, { instance: engine }));
  await act(async () => button("Install Kimi on this server").click());
  expect(host.textContent).toContain("installer finished, but the provider is not usable yet");
  expect(host.textContent).not.toContain("Installation verified");
  expect(refreshModels).not.toHaveBeenCalled();
  expect(dispatch).toHaveBeenCalledWith({ type: "instances", instances: [engine] });
});

it("uses the verified install response instead of relying on another status request", async () => {
  const installed = { ...engine, snapshot: { state: "available", authenticated: false } };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ instances: [installed] }))));
  mount(createElement(EngineSetup, { instance: engine }));
  await act(async () => button("Install Kimi on this server").click());
  expect(dispatch).toHaveBeenCalledWith({ type: "instances", instances: [installed] });
  expect(refresh).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Installation verified. Sign in if requested.");
});

it("never opens a local terminal to install on a paired remote server", () => {
  vi.stubGlobal("window", Object.assign(window, { ogb: { platform: "win32", openInstallTerminal: vi.fn(), remoteClient: { active: true } } }));
  mount(createElement(EngineSetup, { instance: engine }));
  expect(host.textContent).not.toContain("Open install in Terminal");
  expect(host.textContent).toContain("fixture-install");
  expect(host.textContent).toContain("server, not this device");
});

const antigravity: InstanceInfo = {
  instanceId: "antigravity-fixture",
  driverKind: "antigravityAgent",
  displayName: "Antigravity",
  snapshot: { state: "available", authenticated: false },
  models: { default: "", options: [] },
  install: { managed: { label: "Install Antigravity", downloadBytes: 1024 } },
};

const authorizationUrl = "https://example.com/sign-in";
const authBase = "/api/instances/antigravity-fixture/auth";
const authStatus = authBase + "/status?flowId=fixture-flow";

function mountGoogleSignIn(...phases: string[]) {
  const fetch = vi.fn((url: string) => {
    const auth = url === authBase + "/start"
      ? { phase: "waiting", flowId: "fixture-flow", authorizationUrl, expiresAt: null }
      : { phase: phases.shift() };
    return Promise.resolve(new Response(JSON.stringify({ auth })));
  });
  const openExternal = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("ogb", { openExternal });
  refresh.mockResolvedValue(undefined);
  mount(createElement(EngineSetup, { instance: antigravity }));
  return { fetch, openExternal };
}

it("reopens the same Google link until the flow expires and then starts over", async () => {
  vi.useFakeTimers();
  try {
    const { fetch, openExternal } = mountGoogleSignIn("waiting", "waiting", "expired");
    await act(async () => button("Sign in with Google").click());
    expect(fetch).toHaveBeenLastCalledWith(authStatus, expect.anything());

    await act(async () => button("Open Google sign-in again").click());
    expect(openExternal.mock.calls).toEqual([[authorizationUrl], [authorizationUrl]]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([authBase + "/start", authStatus, authStatus]);

    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("The sign-in expired. Sign in again.");
    expect(host.querySelector("input")).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => button("Sign in with Google").click());
    expect(fetch.mock.calls.filter(([url]) => url === authBase + "/start")).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

it("clears a successful Google sign-in and refreshes the engine and its models", async () => {
  const { fetch } = mountGoogleSignIn("succeeded");
  await act(async () => button("Sign in with Google").click());
  expect(fetch).toHaveBeenLastCalledWith(authStatus, expect.anything());
  expect(host.querySelector("input")).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(refreshModels).toHaveBeenCalledExactlyOnceWith(antigravity.instanceId);
});
