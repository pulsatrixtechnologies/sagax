// @vitest-environment happy-dom
// #8306: a pending custom secret card offers "Use a saved one": a short menu
// of the person's own saved API keys already granted to this bot, by name
// only. Picking one fills the card with its name and source; saving posts its
// item id so the server copies the value from the vault.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";

const api = vi.fn();
const dispatch = vi.fn();
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  useStore: () => ({ dispatch }),
  api: (...args: unknown[]) => api(...args),
}));

import { SecretRequestCard } from "./SecretRequestCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, name: string, grants: Array<Record<string, unknown>>, over: Record<string, unknown> = {}) => ({
  id, kind: "apiKey", name, domains: [], hasPassword: false, hasTotp: false, hasApiKey: true, hasNotes: false,
  source: "local", grants, createdAt: 1, updatedAt: 1, ...over,
});
const GRANT_ALWAYS = { botId: "bot-1", mode: "always", grantedAt: 1 };
const GRANT_ONCE_OTHER = { botId: "bot-1", mode: "once", threadId: "thread-2", grantedAt: 1, expiresAt: Date.now() + 60_000 };
const GRANT_OTHER_BOT = { botId: "bot-2", mode: "always", grantedAt: 1 };

const card = (secret: Record<string, unknown>): Message => ({
  id: "secret-card",
  role: "bot",
  kind: "secret",
  at: 1,
  text: "Provide the webhook secret.",
  secret: {
    target: "customSecret",
    label: "Webhook secret",
    description: "Why it is needed.",
    placeholder: "",
    helpUrl: "",
    requestKey: "rk-1",
    delivery: "ref",
    reason: "To sign a webhook.",
    ...secret,
  },
});

let host: HTMLDivElement;
let root: Root;

function render(message: Message) {
  act(() => root.render(createElement(SecretRequestCard, { botId: "bot-1", threadId: "thread-1", message })));
}
const button = (text: string) =>
  Array.from(host.querySelectorAll("button")).find((row) => row.textContent?.includes(text));

beforeEach(() => {
  api.mockReset();
  dispatch.mockReset();
  api.mockResolvedValue({ items: [], onePassword: { available: false, reason: "absent" } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("SecretRequestCard use a saved one", () => {
  it("offers the link only on a pending custom card", () => {
    render(card({}));
    expect(button("Use a saved one")).toBeTruthy();
    const settings = card({ target: "openaiImageApiKey", label: "OpenAI API key", placeholder: "sk-…", helpUrl: "https://example.com/keys" });
    render(settings);
    expect(button("Use a saved one")).toBeUndefined();
  });

  it("lists only the saved keys this bot may use here, by name, and never a value", async () => {
    api.mockResolvedValue({
      items: [
        item("k1", "Shop webhook key", [GRANT_ALWAYS]),
        item("k2", "Old key of another chat", [GRANT_ONCE_OTHER]),
        item("k3", "Another bot's key", [GRANT_OTHER_BOT]),
        item("k4", "Login of the shop", [GRANT_ALWAYS], { kind: "login", hasApiKey: false }),
        item("k5", "Empty key", [GRANT_ALWAYS], { hasApiKey: false }),
      ],
      onePassword: { available: false, reason: "absent" },
    });
    render(card({}));
    await act(async () => { button("Use a saved one")!.click(); });
    expect(api).toHaveBeenCalledWith("/api/me/credentials/list", { method: "POST", body: "{}" });
    expect(button("Shop webhook key")).toBeTruthy();
    expect(button("Old key of another chat")).toBeUndefined();
    expect(button("Another bot's key")).toBeUndefined();
    expect(button("Login of the shop")).toBeUndefined();
    expect(button("Empty key")).toBeUndefined();
  });

  it("says so when there is none", async () => {
    render(card({}));
    await act(async () => { button("Use a saved one")!.click(); });
    expect(host.textContent).toContain("No saved keys that this bot may use yet.");
  });

  it("fills the card with the picked key's name and source and posts its item id", async () => {
    api.mockResolvedValue({
      items: [item("k1", "Shop webhook key", [GRANT_ALWAYS], { secretValue: "must-never-appear" })],
      onePassword: { available: false, reason: "absent" },
    });
    render(card({}));
    await act(async () => { button("Use a saved one")!.click(); });
    await act(async () => { button("Shop webhook key")!.click(); });
    expect(host.querySelector('input[type="password"]')).toBeNull();
    expect(host.textContent).toContain("Shop webhook key");
    expect(host.textContent).toContain("Saved in your Vault");
    expect(host.textContent).not.toContain("must-never-appear");
    await act(async () => { button("Save securely")!.click(); });
    const save = api.mock.calls.find(([url]) => String(url).endsWith("/save"));
    expect(save?.[1].body).toBe(JSON.stringify({ threadId: "thread-1", itemId: "k1" }));
    expect(host.textContent).not.toContain("must-never-appear");
  });

  it("lets the person go back to typing a new one", async () => {
    api.mockResolvedValue({
      items: [item("k1", "Shop webhook key", [GRANT_ALWAYS])],
      onePassword: { available: false, reason: "absent" },
    });
    render(card({}));
    await act(async () => { button("Use a saved one")!.click(); });
    await act(async () => { button("Shop webhook key")!.click(); });
    await act(async () => { button("Type a new one")!.click(); });
    expect(host.querySelector('input[type="password"]')).toBeTruthy();
    expect(button("Shop webhook key")).toBeUndefined();
  });

  it("says a saved custom card comes back by name next time, with no new card", () => {
    render(card({ provided: true, resumed: true }));
    expect(host.textContent).toContain("Next time your bot asks for it, Sagax fills it in by name, with no new card.");
  });
});