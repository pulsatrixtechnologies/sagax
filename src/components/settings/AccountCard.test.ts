// @vitest-environment happy-dom
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetPersonLabelsForTests } from "@/lib/person-labels";
import { setLocale } from "@/lib/i18n";
import { keepQuestionDraft, readQuestionDraft } from "@/lib/question-drafts";

// Settings > General's one account card, clicked in a DOM: the reference's
// two rows (identity, Team), and Sign out is the desktop's own leave.
const fixture = vi.hoisted(() => ({
  name: "Ada Local",
  viewer: {} as Record<string, unknown>,
  org: null as null | { org: { name: string } },
  dispatch: vi.fn(),
}));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  useStore: () => ({ state: { config: { viewer: fixture.viewer, profile: { name: fixture.name, email: "ada@example.com" } } }, dispatch: fixture.dispatch }),
}));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => fixture.org,
}));
vi.mock("../DesktopWorkspaceSwitcher", () => ({ useDesktopWorkspace: () => ({ available: false, current: null, open: false, error: "", openMenu: () => {} }) }));

const { AccountCard } = await import("./AccountCard");

const LOCKED = { active: true as const, id: "w1", name: "Example Org", origin: "https://bot.example.test" };
let host: HTMLDivElement;
let root: Root;
let calls: Array<{ path: string; method?: string; body: unknown }>;

async function mount(lockedServer: Parameters<typeof AccountCard>[0]["lockedServer"]) {
  await act(async () => { root.render(createElement(AccountCard, { lockedServer })); });
}
const button = (text: string) => [...host.querySelectorAll("button")].find((node) => node.textContent?.includes(text) || node.getAttribute("aria-label") === text);

function checkCopyRow() {
  const copy = button("Copy email")!;
  const row = copy.closest("[data-ui-movable]")!.parentElement!;
  expect.soft(row.classList.contains("touch:min-h-11")).toBe(true);
  expect.soft(copy.classList.contains("touch:after:size-11")).toBe(true);
  expect.soft(copy.classList.contains("touch:after:-inset-y-2.5")).toBe(true);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLocale("en");
  resetPersonLabelsForTests();
  fixture.name = "Ada Local";
  fixture.dispatch.mockReset();
  fixture.org = { org: { name: "Example Org" } };
  fixture.viewer = { principalId: "pr_owner", name: "Alex Example", email: "owner@example.com", profileManagedBy: "perspicax", profileManageUrl: "https://px.example.test/console/me" };
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, method: init?.method, body });
    if (path.endsWith("/label")) return new Response(JSON.stringify({ principalId: "pr_owner", label: body?.label ?? null }), { status: 200 });
    return new Response(JSON.stringify({ labels: [] }), { status: 200 });
  }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  resetPersonLabelsForTests();
});

describe("Settings > General account card", () => {
  it("shows the organization below the identity and keeps the server details in the name tooltip", async () => {
    vi.stubGlobal("ogb", undefined);
    await mount(LOCKED);
    const card = host.querySelector('[data-settings-card="general.account"]')!;
    expect(card).not.toBeNull();
    // the identity row is the reference's two lines: name, then email
    const identity = card.querySelector('[data-testid="account-identity"]')!.textContent ?? "";
    expect(identity.indexOf("Alex Example")).toBeLessThan(identity.indexOf("owner@example.com"));
    expect(identity).not.toContain("Add a label");
    expect(card.querySelector("[data-my-label]")).toBeNull();
    expect(card.querySelector("[data-account-team]")?.textContent).toBe("TeamExample Org");
    const visibleRows = [...card.children].filter((node) => node.textContent);
    expect(visibleRows[0]?.getAttribute("data-testid")).toBe("account-identity");
    expect(visibleRows[1]?.hasAttribute("data-account-team")).toBe(true);
    const name = card.querySelector<HTMLButtonElement>("[data-account-server]")!;
    expect(name.textContent).toBe("Alex Example");
    expect(name.getAttribute("title")).toBe("Connected to bot.example.test · Managed by your organization · Edit in Perspicax");
    expect(card.querySelector("[data-server-connected]")).toBeNull();
    expect(card.textContent).not.toContain("Server");
    expect(card.textContent).not.toContain("Managed by your organization");
    // Sign out at the right of the row, no help paragraph
    expect(button("Sign out")?.closest("[data-account-action]")).not.toBeNull();
    expect(card.querySelector("[data-account-help]")).toBeNull();
    checkCopyRow();
  });

  it("uses the saved organization name when the organization response is unavailable", async () => {
    fixture.org = null;
    await mount({ ...LOCKED, orgName: "Example Team" });
    expect(host.querySelector("[data-account-team]")?.textContent).toBe("TeamExample Team");
  });

  it("shows the connected organization without the desktop bridge", async () => {
    await mount(null);
    expect(host.querySelector("[data-account-team]")?.textContent).toBe("TeamExample Org");
    expect(button("Sign out")).toBeUndefined();
  });

  it("the person's name opens the Perspicax profile", async () => {
    const open = vi.fn();
    (window as unknown as { ogb: unknown }).ogb = { openExternal: open };
    await mount(LOCKED);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-account-server]")!.click(); });
    expect(open).toHaveBeenCalledWith("https://px.example.test/console/me");
    delete (window as unknown as { ogb?: unknown }).ogb;
  });

  it("Sign out calls the desktop's leave, and says so when it fails", async () => {
    const leave = vi.fn(async () => { throw new Error("no"); });
    (window as unknown as { ogb: unknown }).ogb = { serverMode: { state: vi.fn(), leave } };
    await mount(LOCKED);
    await act(async () => { button("Sign out")!.click(); });
    expect(leave).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not sign out");
    delete (window as unknown as { ogb?: unknown }).ogb;
  });

  it("Sign out keeps no words typed on a question card", async () => {
    keepQuestionDraft("main:req-1", { drafts: { 0: { custom: "words of my own" } }, at: 0 });
    let keptAtLeave: unknown = "not left";
    // read at the moment of leaving: the page is gone right after
    (window as unknown as { ogb: unknown }).ogb = { serverMode: { state: vi.fn(), leave: async () => { keptAtLeave = readQuestionDraft("main:req-1"); } } };
    await mount(LOCKED);
    await act(async () => { button("Sign out")!.click(); });
    expect(keptAtLeave).toBeUndefined();
    delete (window as unknown as { ogb?: unknown }).ogb;
  });

  it("solo install: one row, editable profile, no Team nor Server row, no Managed by your organization nor Edit in Perspicax", async () => {
    fixture.org = null;
    fixture.viewer = { principalId: "pr_me", operator: true };
    await mount(null);
    const text = host.textContent ?? "";
    expect.soft(host.querySelector('input[type="email"]')?.classList.contains("touch:h-11")).toBe(true);
    checkCopyRow();

    expect(host.querySelector<HTMLInputElement>('input[aria-label="Your name"]')?.value).toBe("Ada Local");
    expect(text).not.toContain("Add a label");
    expect(host.querySelector("[data-account-team]")).toBeNull();
    expect(host.querySelector("[data-server-connected]")).toBeNull();
    expect(text).not.toContain("Managed by your organization");
    expect(text).not.toContain("Edit in Perspicax");
  });

  it("reads in French", async () => {
    setLocale("fr");
    await mount(LOCKED);
    const text = host.textContent ?? "";
    expect(host.querySelector("[data-account-team]")?.textContent).toBe("ÉquipeExample Org");
    expect(text).not.toContain("Serveur");
    expect(text).toContain("Se déconnecter");
    expect(host.querySelector("[data-account-server]")?.getAttribute("title")).toBe("Connecté à bot.example.test · Géré par ton organisation · Modifier dans Perspicax");
  });
});

async function editOperatorName() {
  fixture.viewer = { principalId: "pr_me", operator: true };
  await mount(null);
  const input = host.querySelector<HTMLInputElement>('[data-testid="account-identity"] input[aria-label="Your name"]')!;
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Mira");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

it.each([403, 500, 0])("reports a rejected profile update (%i) and clears the alert after retry", async (status) => {
  const input = await editOperatorName();
  const request = vi.mocked(fetch);
  if (status) request.mockResolvedValueOnce(new Response(null, { status }));
  else request.mockRejectedValueOnce(new TypeError("Offline"));
  await act(async () => { input.blur(); });
  expect(input.value).toBe("Mira");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Profile save failed");
  expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "profileSaved" }));
  request.mockResolvedValueOnce(Response.json({ profile: { name: "Mira" } }));
  await act(async () => { input.focus(); input.blur(); });
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(fixture.dispatch).toHaveBeenCalledWith({ type: "profileSaved", profile: { name: "Mira" } });
});

it.each(["Escape", "remote update"])("keeps an edit through %s", async (action) => {
  const input = await editOperatorName();
  if (action === "remote update") {
    fixture.name = "Lin";
    await mount(null);
    expect(input.value).toBe("Mira");
  } else {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ profile: { name: "Mira" } }));
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "profileSaved", profile: { name: "Mira" } });
  }
});

it("sends only the field that changed, so a picture on its way is not taken back", async () => {
  const input = await editOperatorName();
  const request = vi.mocked(fetch);
  request.mockResolvedValueOnce(Response.json({ profile: { name: "Mira" } }));
  request.mockClear();
  await act(async () => { input.blur(); });
  expect(JSON.parse(String(request.mock.calls.find(([path]) => path === "/api/config")![1]!.body))).toEqual({ profile: { name: "Mira" } });
});

it("reports an unreadable local profile picture without sending it", async () => {
  fixture.viewer = { principalId: "pr_me", operator: true };
  await mount(null);
  vi.stubGlobal("FileReader", class {
    onerror?: () => void;
    readAsDataURL() { this.onerror?.(); }
  });
  const input = host.querySelector<HTMLInputElement>('[data-testid="account-identity"] input[type="file"]')!;
  Object.defineProperty(input, "files", { value: [new File(["broken"], "broken.png", { type: "image/png" })] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not read the image");
  expect(calls.some((call) => call.path === "/api/config" && call.method === "PUT")).toBe(false);
});
