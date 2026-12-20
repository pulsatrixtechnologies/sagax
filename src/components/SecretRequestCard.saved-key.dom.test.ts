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
// The person looking. A card names whose pick can succeed (`savedFor`).
let viewerPrincipal: string | null = null;
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  useStore: () => ({ dispatch, state: { config: { viewer: { principalId: viewerPrincipal } } } }),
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

const card = (secret: Record<string, unknown>, id = "secret-card"): Message => ({
  id,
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
  // The chat lists cards by message id; the key remounts each card like it does there.
  act(() => root.render(createElement(SecretRequestCard, { key: message.id, botId: "bot-1", threadId: "thread-1", message })));
}
/** Let the preload of the saved-keys list settle. */
async function flush() {
  await act(async () => {});
}
const button = (text: string) =>
  Array.from(host.querySelectorAll("button")).find((row) => row.textContent?.includes(text));

beforeEach(() => {
  api.mockReset();
  dispatch.mockReset();
  viewerPrincipal = null;
  api.mockResolvedValue({ items: [], onePassword: { available: false, reason: "absent" } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const ONE_KEY = {
  items: [item("k1", "Shop webhook key", [GRANT_ALWAYS])],
  onePassword: { available: false, reason: "absent" },
};

describe("SecretRequestCard use a saved one", () => {
  it("offers the link only on a pending custom card that has a key here", async () => {
    api.mockResolvedValue(ONE_KEY);
    render(card({}));
    // While the list is unknown the link is not drawn: a key must exist first.
    expect(button("Use a saved one")).toBeUndefined();
    await flush();
    expect(button("Use a saved one")).toBeTruthy();
    // Nothing this bot may use here: no link at all.
    api.mockResolvedValue({ items: [], onePassword: { available: false, reason: "absent" } });
    render(card({}, "empty-card"));
    await flush();
    expect(button("Use a saved one")).toBeUndefined();
    // A non-custom card never offers it.
    render(card({ target: "openaiImageApiKey", label: "OpenAI API key", placeholder: "sk-…", helpUrl: "https://example.com/keys" }, "settings-card"));
    await flush();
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
    await flush();
    expect(api).toHaveBeenCalledWith("/api/me/credentials/list", { method: "POST", body: "{}" });
    await act(async () => { button("Use a saved one")!.click(); });
    // The list loaded for the link is the same one the menu shows.
    expect(api.mock.calls.filter(([url]) => String(url).endsWith("/list"))).toHaveLength(1);
    expect(button("Shop webhook key")).toBeTruthy();
    expect(button("Old key of another chat")).toBeUndefined();
    expect(button("Another bot's key")).toBeUndefined();
    expect(button("Login of the shop")).toBeUndefined();
    expect(button("Empty key")).toBeUndefined();
  });

  // #8620: a linked password-manager item is offered as a card secret by
  // name, as a ref only: a file card does not offer it.
  it("offers a granted password-manager key on a ref card and hides it on a file card", async () => {
    api.mockResolvedValue({
      items: [
        // As the server really lists one (review of #8620): a linked item
        // never carries a local apiKey value, so hasApiKey stays false.
        item("k6", "Shop deploy key", [GRANT_ALWAYS], { source: "1password", hasApiKey: false }),
        item("k7", "Other chat's op key", [GRANT_ONCE_OTHER], { source: "1password", hasApiKey: false }),
      ],
      onePassword: { available: true, reason: "ready" },
    });
    render(card({}));
    await flush();
    expect(button("Use a saved one")).toBeTruthy();
    await act(async () => { button("Use a saved one")!.click(); });
    expect(button("Shop deploy key")).toBeTruthy();
    expect(button("Other chat's op key")).toBeUndefined();
    // The same item on a file-delivery card: nothing to offer, no link.
    render(card({ delivery: "file" }, "file-card"));
    await flush();
    expect(button("Use a saved one")).toBeUndefined();
  });

  it("says so and retries when the list fails, instead of showing an empty vault", async () => {
    api.mockRejectedValueOnce(new Error("down"));
    render(card({}));
    await flush();
    expect(host.textContent).toContain("Could not check your saved keys.");
    expect(button("Use a saved one")).toBeUndefined();
    api.mockResolvedValue(ONE_KEY);
    await act(async () => { button("Try again")!.click(); });
    await flush();
    expect(api.mock.calls.filter(([url]) => String(url).endsWith("/list"))).toHaveLength(2);
    expect(button("Use a saved one")).toBeTruthy();
    expect(host.textContent).not.toContain("Could not check your saved keys.");
  });

  it("moves focus into the menu, back to the link on Escape, and onto the chosen row", async () => {
    api.mockResolvedValue(ONE_KEY);
    render(card({}));
    await flush();
    const trigger = button("Use a saved one")!;
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    const menuId = trigger.getAttribute("aria-controls");
    expect(menuId).toBeTruthy();
    await act(async () => { trigger.click(); });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const menu = menuId ? host.querySelector(`[role="menu"][id="${CSS.escape(menuId)}"]`) : null;
    expect(menu).toBeTruthy();
    expect(document.activeElement).toBe(menu!.querySelector('[role="menuitem"]'));
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(button("Use a saved one"));
    await act(async () => { button("Use a saved one")!.click(); });
    await act(async () => { button("Shop webhook key")!.click(); });
    expect(document.activeElement?.textContent).toContain("Shop webhook key");
  });

  it("announces its states in a polite live region and keeps the menu off the card flow", async () => {
    api.mockResolvedValue(ONE_KEY);
    render(card({}));
    await flush();
    expect(host.querySelector('[aria-live="polite"]')).toBeTruthy();
    await act(async () => { button("Use a saved one")!.click(); });
    const menu = host.querySelector('[role="menu"]')!;
    expect(menu.className).toContain("absolute");
    await act(async () => { button("Shop webhook key")!.click(); });
    expect(host.querySelector('[aria-live="polite"]')!.textContent).toContain("Shop webhook key");
  });

  it("fills the card with the picked key's name and source and posts its item id", async () => {
    api.mockResolvedValue({
      items: [item("k1", "Shop webhook key", [GRANT_ALWAYS], { secretValue: "must-never-appear" })],
      onePassword: { available: false, reason: "absent" },
    });
    render(card({}));
    await flush();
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
    api.mockResolvedValue(ONE_KEY);
    render(card({}));
    await flush();
    await act(async () => { button("Use a saved one")!.click(); });
    await act(async () => { button("Shop webhook key")!.click(); });
    await act(async () => { button("Type a new one")!.click(); });
    const field = host.querySelector('input[type="password"]');
    expect(field).toBeTruthy();
    expect(document.activeElement).toBe(field);
    expect(button("Shop webhook key")).toBeUndefined();
  });

  it("says a saved custom card comes back by name next time, with no new card", () => {
    render(card({ provided: true, resumed: true }));
    expect(host.textContent).toContain("Next time your bot asks for it, Sagax fills it in by name, with no new card.");
  });

  it("names the return only on a saved card, not on a declined card that failed", () => {
    render(card({ dismissed: true, error: "could not resume" }));
    expect(host.textContent).toContain("could not resume");
    expect(host.textContent).not.toContain("by name");
  });

  it("hides the saved-key link when a pick cannot succeed for this person", async () => {
    api.mockResolvedValue(ONE_KEY);
    viewerPrincipal = "person-b";
    render(card({ savedFor: "person-a" }));
    await flush();
    expect(button("Use a saved one")).toBeUndefined();
    expect(api.mock.calls.filter(([url]) => String(url).endsWith("/list"))).toHaveLength(0);
    // The turn's own person still gets the link, whatever the letter case.
    viewerPrincipal = "Person-A";
    render(card({ savedFor: "person-a" }, "own-card"));
    await flush();
    expect(button("Use a saved one")).toBeTruthy();
    // No known turn person: a pick is refused, so the link stays off.
    viewerPrincipal = "person-a";
    render(card({ savedFor: "" }, "nobody"));
    await flush();
    expect(button("Use a saved one")).toBeUndefined();
  });

  it("gives each card its own menu id", async () => {
    api.mockResolvedValue(ONE_KEY);
    act(() => root.render(createElement("div", null,
      createElement(SecretRequestCard, { botId: "bot-1", threadId: "thread-1", message: card({}, "card-a") }),
      createElement(SecretRequestCard, { botId: "bot-1", threadId: "thread-1", message: card({}, "card-b") }),
    )));
    await flush();
    const triggers = Array.from(host.querySelectorAll("button")).filter((row) => row.textContent?.includes("Use a saved one"));
    const ids = triggers.map((row) => row.getAttribute("aria-controls"));
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBeTruthy();
    expect(ids[0]).not.toBe(ids[1]);
    expect(host.querySelectorAll(`[role="menu"]`)).toHaveLength(0);
    expect(new Set(ids).size).toBe(2);
  });

  it("reads as a link: the accent token and an underline, with no literal color", async () => {
    api.mockResolvedValue(ONE_KEY);
    render(card({}));
    await flush();
    const trigger = button("Use a saved one")!;
    expect(trigger.className).toContain("text-accent-text");
    expect(trigger.className).toContain("underline");
    expect(trigger.className).not.toMatch(/#[0-9a-f]{3,8}/i);
  });
});