// @vitest-environment happy-dom
// The browser's own install of an app on the web (#6606), in the app's own
// window: its page links the app's own manifest (its id, its name, its window
// address), and "Install on this computer" shows only where the browser
// offered one (beforeinstallprompt came) or already has the app. Running it
// runs that prompt, so the browser's install names the app; where the browser
// offered nothing, no action shows. The product's manifest stays the page's.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const summary = {
  id: "abcdefgh12345678", title: "Timesheet", status: "published", access: "link", expiresAt: null, currentVersion: 1,
  botId: "b1", threadId: "t1", createdAt: 1, updatedAt: 1, expired: false, comments: 0,
  versions: [{ n: 1, kind: "html", title: "Timesheet", createdAt: 1, state: "published", previewPath: "/pages/preview/abcdefgh12345678/1", bytes: 10, botId: "b1" }],
};
let installedAppIds: string[] = [];
vi.mock("@/state/store", () => ({
  StoreProvider: ({ children }: { children: ReactNode }) => children,
  api: vi.fn(async (path: string) => {
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    const version = /\/versions\/(\d+)$/.exec(path);
    if (version) return { version: { n: 1, kind: "html", title: "Timesheet", state: "published", previewPath: "/pages/preview/abcdefgh12345678/1" } };
    const one = /^\/api\/pages\/([\w-]+)$/.exec(path);
    if (one) return { page: summary };
    return { page: summary };
  }),
  useStore: () => ({ state: { hydrated: true, config: { language: "en" } }, dispatch: vi.fn() }),
  ApiError: class extends Error {},
}));
vi.mock("../WidgetFrame", () => ({ useWidgetTheme: () => ({ scheme: "light", css: "", tokens: {} }) }));
vi.mock("@/lib/installed-apps", async (original) => ({
  ...await original<typeof import("@/lib/installed-apps")>(),
  useInstalledApps: () => null,
}));
vi.mock("../PageViewer", async () => {
  const { createElement } = await import("react");
  return {
    PageSurface: ({ pageId, install, extraAction }: { pageId: string; install?: { label: string; run(): void } | null; extraAction?: { label: string; run(): void } | null }) => {
      void pageId;
      const action = install ?? extraAction;
      return action ? createElement("button", { onClick: action.run }, action.label) : null;
    },
  };
});
vi.mock("./artifact-windows", async (original) => ({
  ...await original<typeof import("./artifact-windows")>(),
  dockArtifactWindow: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };

/** The app's own window on the web: its address, no desktop bridge. */
async function load() {
  vi.resetModules();
  (globalThis as { window?: unknown }).window = window;
  Object.defineProperty(window.navigator, "getApps", { value: () => installedAppIds.map((id) => ({ id })), configurable: true });
  const app = await import("./ArtifactStandaloneWindow");
  return app.ArtifactStandaloneWindow;
}

beforeEach(() => {
  location.hash = "#bot=b1&artifact=page%3Aabcdefgh12345678";
  installedAppIds = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  location.hash = "";
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.resetModules();
});

/** The browser's beforeinstallprompt of this window: the prompt it carries. */
const prompt = vi.fn(async () => undefined);
const offerInstall = () => act(() => {
  const event = new Event("beforeinstallprompt", { cancelable: true }) as Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
  event.prompt = prompt;
  event.userChoice = Promise.resolve({ outcome: "accepted" });
  window.dispatchEvent(event);
});


describe("an app's own window on the web (#6606)", () => {
  it("links the app's own manifest, not the product's", async () => {
    const Window = await load();
    await act(async () => { root!.render(createElement(Window)); });
    await flush();
    const links = [...document.head.querySelectorAll('link[rel="manifest"]')].map((link) => link.getAttribute("href"));
    expect(links).toEqual([`/api/pages/abcdefgh12345678/manifest`]);
  });

  it("offers Install on this computer only where the browser offered one, and runs that prompt", async () => {
    const Window = await load();
    await act(async () => { root!.render(createElement(Window)); });
    await flush();
    // the app draws; the browser has offered nothing: no action shows
    expect(host.querySelector("button")).toBeNull();
    // its beforeinstallprompt came: the action shows and runs the prompt
    offerInstall();
    expect(host.querySelector("button")?.textContent).toBe("Install on this computer");
    act(() => host.querySelector("button")!.click());
    await flush();
    expect(prompt).toHaveBeenCalledOnce();
  });

  it("offers Uninstall for the app the browser already has", async () => {
    installedAppIds = ["/apps/abcdefgh12345678"];
    const Window = await load();
    await act(async () => { root!.render(createElement(Window)); });
    await flush();
    expect(host.querySelector("button")?.textContent).toBe("Uninstall");
  });
});