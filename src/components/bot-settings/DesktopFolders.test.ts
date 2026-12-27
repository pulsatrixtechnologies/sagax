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
