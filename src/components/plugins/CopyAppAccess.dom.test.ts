// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api, type Bot } from "@/state/store";
import { CopyAccessDialog } from "./CopyAppAccess";

vi.mock("@/state/store", () => ({ api: vi.fn() }));
vi.mock("../Avatar", () => ({ BotAvatar: () => null }));

it("keeps hidden selections and retries only interrupted copies", async () => {
  const bots = ["Ada", "Nimbus", "Leaf"].map(name => ({ id: name, name, mcpServers: [] } as unknown as Bot));
  const root = createRoot(document.createElement("div"));
  const click = async (selector: string) => act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
  vi.mocked(api).mockResolvedValueOnce({}).mockRejectedValueOnce(new TypeError("offline"))
    .mockRejectedValueOnce({ status: 403 }).mockResolvedValueOnce({});
  try {
    await act(async () => root.render(createElement(CopyAccessDialog, {
      source: { id: "source", name: "Sky" } as Bot, bots, name: "notes", account: "default", subtitle: "Notes", close: () => {},
    })));
    for (const button of document.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')) await act(async () => button.click());
    const input = document.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "missing");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
    await click("[data-copy-confirm]");
    expect(api).toHaveBeenCalledTimes(3);
    expect(document.querySelectorAll("[data-copy-result]")).toHaveLength(3);
    await click("[data-copy-confirm]");
    expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual(["/api/bots/Ada", "/api/bots/Nimbus", "/api/bots/Leaf", "/api/bots/Nimbus"]);
    expect(document.querySelector("[data-copy-confirm]")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});
