// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api } from "@/state/store";
import { EmailApproval } from "./EmailApproval";
import { EmailCard } from "./EmailCard";

vi.mock("@/state/store", async importOriginal => ({
  ...await importOriginal<typeof import("@/state/store")>(), api: vi.fn(),
}));

it("changes only the sender on the open request and restores it when the original draft reopens", async () => {
  const from = "team@example.test";
  const alias = "sales@example.test";
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    vi.mocked(api).mockResolvedValueOnce({ addresses: [from, alias] }).mockResolvedValueOnce({ requestId: "second" });
    await act(async () => root.render(h(EmailApproval, {
      requestId: "first", threadId: "thread", botId: "bot", from, children: h("button", { id: "answer" }, "Allow"),
    })));
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="From"]')!;
    expect(trigger.textContent).toContain(from);
    await act(async () => trigger.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(row => row.textContent.includes(alias));
    await act(async () => option!.click());
    expect(vi.mocked(api).mock.calls[1]?.[0]).toBe("/api/threads/thread/email-drafts");
    expect(JSON.parse(String(vi.mocked(api).mock.calls[1]?.[1]?.body))).toEqual({
      action: "changeSender", requestId: "first", botId: "bot", from: alias,
    });
    expect(host.querySelector("#answer")?.closest("[inert]")).toBeTruthy();
    vi.mocked(api).mockResolvedValueOnce({ send: { from: alias, status: "pending" } });
    await act(async () => root.render(h(EmailCard, { threadId: "thread", botId: "bot",
      draft: { from, to: ["ada@example.test"], cc: [], bcc: [], subject: "Agenda", body: "Agenda" },
    })));
    expect(host.textContent).toContain(alias);
    expect(host.textContent).not.toContain(from);
    expect(host.querySelector("[data-email-send]")).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("locks both copies and removes a refused choice from both menus", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const from = "team@example.test";
  const alias = "sales@example.test";
  let reject!: (error: Error) => void;
  try {
    vi.mocked(api).mockResolvedValueOnce({ addresses: [from, alias] }).mockResolvedValueOnce({ addresses: [from, alias] })
      .mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
      .mockResolvedValue({ addresses: [from] });
    await act(async () => root.render(["chat", "sheet"].map(key => h(EmailApproval, {
      key, threadId: "thread", requestId: "shared", from, children: h("button", {}, "Allow"),
    }))));
    await act(async () => host.querySelector<HTMLButtonElement>("[data-pill-select]")!.click());
    await act(async () => document.querySelectorAll<HTMLElement>('[role="option"]')[1]!.click());
    expect(host.querySelectorAll("[inert] button")).toHaveLength(2);
    await act(async () => reject(new Error("refused")));
    expect(host.querySelectorAll("[inert]")).toHaveLength(0);
    expect(host.querySelectorAll("[data-pill-select]")).toHaveLength(0);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
