// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DesktopFolders } from "./DesktopFolders";

afterEach(() => vi.unstubAllGlobals());

it("reports only confirmed rights, keeps failed folders private and isolates the next desktop", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const folder = "/Documents/Stage/Plans";
  let rows = [{ folder, access: "read" }];
  let fail = false;
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/instances")) return Response.json({ instances: [{ botId: "two", name: "Nimbus", managed: true }] });
    if (init?.method === "POST") {
      if (fail) return Response.json({}, { status: 409 });
      const body = JSON.parse(String(init.body));
      rows = body.change === "remove" ? [] : [{ folder, access: body.change }];
    }
    return Response.json({ mode: "per-bot", daemonUp: true, container: "running", persistence: "durable",
      shared_folders: url.includes("/two/") ? [] : rows });
  });
  vi.stubGlobal("fetch", request);
  const host = document.createElement("div");
  const root = createRoot(host);
  const change = async (index: number, value: string) => act(async () => {
    const select = host.querySelectorAll("select")[index]!;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  try {
    await act(async () => root.render(createElement(DesktopFolders, { bot: { id: "one", name: "Ada" } })));
    expect(host.textContent).toContain("Plans");
    await change(1, "edit");
    expect(rows[0]?.access).toBe("edit");
    expect(host.querySelectorAll("select")[1]?.value).toBe("edit");
    await act(async () => host.querySelector("button")!.click());
    expect(host.textContent).not.toContain("Plans");
    fail = true;
    vi.stubGlobal("ogb", { pickFolder: async () => folder });
    await act(async () => host.querySelector<HTMLButtonElement>("[data-share-folder]")!.click());
    expect(host.querySelector("[role=alert]")).toBeTruthy();
    expect(rows).toEqual([]);
    await change(0, "two");
    expect(host.textContent).not.toContain("Plans");
    expect(host.querySelector("[role=alert]")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it.each(["one", ""])("finishes a withdrawal from the panel once the turn ends (desktop %j)", async id => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const folder = "/Documents/Stage/Plans";
  let state: "shared" | "pending" | "done" = "shared";
  let busy = true;
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/instances")) return Response.json({ instances: [] });
    if (init?.method === "POST") {
      sent.push(JSON.parse(String(init.body)));
      state = busy ? "pending" : "done";
      if (busy) return Response.json({ error: "busy", code: "in_use" }, { status: 409 });
    }
    return Response.json({ mode: id ? "per-bot" : "shared", daemonUp: true, container: "running",
      persistence: state === "pending" ? "unsafe" : "durable",
      shared_folders: state === "shared" ? [{ folder, access: "edit" }] : [],
      shared_folder_retry: state === "pending" ? { folder, change: "remove" } : null });
  }));
  const open = async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => root.render(createElement(DesktopFolders, { bot: { id: "one", name: "Ada" } })));
    return { host, close: () => act(async () => root.unmount()) };
  };
  const retry = (host: HTMLElement) => act(async () => host.querySelector<HTMLButtonElement>("[data-folder-retry]")!.click());
  let panel = await open();
  await act(async () => [...panel.host.querySelectorAll("button")].find(button => button.className.includes("text-danger"))!.click());
  expect(panel.host.querySelector("[role=alert]")?.textContent).toContain("Plans");
  expect(panel.host.querySelector("[role=alert]")?.textContent).toContain("Stop that turn first");
  await retry(panel.host);
  expect(panel.host.querySelector("[role=alert]")).toBeTruthy();
  // still offered after the panel is opened again
  await panel.close();
  panel = await open();
  expect(panel.host.querySelector("[role=alert]")?.textContent).toContain("Plans");
  busy = false;
  await retry(panel.host);
  expect(sent).toEqual(Array(3).fill({ folder, change: "remove" }));
  expect(panel.host.querySelector("[role=alert]")).toBeNull();
  expect(panel.host.textContent).not.toContain("Plans");
  await panel.close();
});

it("sends the withdrawal again when access could not be read", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const folder = "/Documents/Stage/Plans";
  let down = false;
  let rows = [{ folder, access: "edit" }];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/instances")) return Response.json({ instances: [] });
    if (init?.method === "POST") {
      if (down) return Response.json({ code: "shared_folder_unverified" }, { status: 409 });
      rows = [];
    }
    return Response.json({ mode: "per-bot", daemonUp: !down, container: "running", persistence: "durable", shared_folders: rows });
  }));
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(DesktopFolders, { bot: { id: "one", name: "Ada" } })));
  down = true;
  await act(async () => host.querySelector("button")!.click());
  expect(host.querySelector("[role=alert]")).toBeTruthy();
  down = false;
  await act(async () => host.querySelector<HTMLButtonElement>("[role=alert] button")!.click());
  expect(rows).toEqual([]);
  expect(host.querySelector("[role=alert]")).toBeNull();
  await act(async () => root.unmount());
});

it("lets the person choose an edit folder of an earlier version again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const folder = "/Documents/Stage/Plans";
  let chosen = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/instances")) return Response.json({ instances: [] });
    if (init?.method === "POST") {
      expect(JSON.parse(String(init.body))).toEqual({ folder, change: "edit" });
      chosen = true;
    }
    return Response.json({ mode: "per-bot", daemonUp: true, container: "running", persistence: chosen ? "durable" : "unsafe",
      shared_folders: [{ folder, access: "edit" }], shared_folder_retry: chosen ? null : { folder, change: "edit" } });
  }));
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(DesktopFolders, { bot: { id: "one", name: "Ada" } })));
  expect(host.querySelector("[role=alert]")?.textContent).toMatch(/connected again.*earlier version/);
  await act(async () => host.querySelector<HTMLButtonElement>("[data-share-folder]")!.click());
  expect(chosen).toBe(true);
  expect(host.querySelector("[role=alert]")).toBeNull();
  await act(async () => root.unmount());
});

it("names the engine a withdrawal waits for, and still shares another folder", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const folder = "/Documents/Stage/Plans";
  const second = "/Documents/Stage/Notes";
  let rows: object[] = [];
  const sent: unknown[] = [];
  vi.stubGlobal("ogb", { pickFolder: async () => second });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/instances")) return Response.json({ instances: [] });
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      sent.push(body);
      if (body.change === "remove") return Response.json({ error: "unconfirmed", code: "shared_folder_unverified" }, { status: 409 });
      rows = [{ folder: second, access: "read" }];
    }
    return Response.json({ mode: "per-bot", daemonUp: true, container: "missing", persistence: "unknown", shared_folders: rows,
      shared_folder_retry: { folder, change: "remove", engines: ["podman"] } });
  }));
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(DesktopFolders, { bot: { id: "one", name: "Ada" } })));
  const alert = () => host.querySelector("[role=alert]")?.textContent ?? "";
  await act(async () => host.querySelector<HTMLButtonElement>("[data-folder-retry]")!.click());
  expect(alert()).toContain("Podman");
  expect(alert()).not.toMatch(/turn|unconfirmed/);
  await act(async () => host.querySelector<HTMLButtonElement>("[data-share-folder]")!.click());
  expect(sent).toEqual([{ folder, change: "remove" }, { folder: second, change: "read" }]);
  expect(host.textContent).toContain("Notes");
  expect(alert()).toContain("Plans");
  await act(async () => root.unmount());
});

it("says why a folder could not be shared to edit", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const folder = "/Documents/Stage/Plans";
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/instances")) return Response.json({ instances: [] });
    if (init?.method === "POST") return Response.json({ error: "x", code: "shared_folder_not_writable" }, { status: 409 });
    return Response.json({ mode: "per-bot", daemonUp: true, container: "running", persistence: "durable", shared_folders: [{ folder, access: "read" }] });
  }));
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(DesktopFolders, { bot: { id: "one", name: "Ada" } })));
  await act(async () => {
    const select = host.querySelectorAll("select")[1]!;
    select.value = "edit";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host.querySelector("[role=alert]")?.textContent).toContain("could not write in this folder");
  await act(async () => root.unmount());
});
