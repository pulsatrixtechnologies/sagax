// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, type Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { ShareBotButton } from "./ShareBotButton";

vi.mock("@/state/store", async (load) => ({
  ...await load<typeof import("@/state/store")>(),
  api: vi.fn(),
  useStore: () => ({ state: { config: {} } }),
}));
vi.mock("../bot-settings/SharingSection", () => ({
  useBotSharing: () => ({
    directory: { people: [{ principalId: "ada", name: "Ada" }], teams: [] },
    rows: [], administer: { any: true }, isOwner: true, mayShare: true,
  }),
}));
vi.mock("../bot-settings/GrantEditor", async (load) => ({
  ...await load<typeof import("../bot-settings/GrantEditor")>(),
  useGrantEditor: () => ({
    grants: [], administer: { any: true }, canAdd: true, query: "", candidates: [], levels: [],
  }),
}));
vi.mock("@/lib/perspicax-org", async (load) => ({
  ...await load<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => ({ org: { name: "Example" } }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
const mode = () => document.querySelector("[data-bot-share-access-mode]")?.getAttribute("data-bot-share-access-mode");
const field = () => document.querySelector<HTMLTextAreaElement>("[data-bot-share-people]");
function render(visibility: Bot["visibility"]) {
  const bot = { id: "demo", name: "Nimbus", visibility } as Bot;
  act(() => root.render(createElement(ShareBotButton, {
    bot, visibility: true, grants: true, open: true, onOpenChange: vi.fn(),
  })));
}

async function choose(label: string) {
  act(() => document.querySelector<HTMLButtonElement>("[data-pill-select]")!.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent?.startsWith(label));
  await act(async () => { option!.click(); });
}

beforeEach(() => {
  setLocale("en");
  vi.mocked(api).mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("focuses the grant editor without claiming a private bot is shared", async () => {
  render(undefined);
  await choose("These people");
  expect(document.activeElement).toBe(document.querySelector("[data-bot-share-search]"));
  expect(mode()).toBe("onlyYou");
  expect(field()).toBeNull();
  expect(api).not.toHaveBeenCalled();
});

it("narrows organization access only when the server confirms the people list", async () => {
  vi.mocked(api).mockResolvedValue({});
  render("everyone");
  await choose("These people");
  expect(mode()).toBe("everyone");
  expect(api).not.toHaveBeenCalled();
  const input = field()!;
  const save = input.nextElementSibling as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "ada@example.test");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { save.click(); });
  expect(api).toHaveBeenCalledWith("/api/bots/demo", { method: "PATCH", body: JSON.stringify({ visibility: { people: ["ada@example.test"] } }) });
  expect(mode()).toBe("everyone");
  render({ people: ["ada@example.test"] });
  expect(mode()).toBe("people");
  expect(field()?.value).toBe("ada@example.test");
  render("admins");
  expect(mode()).toBe("admins");
  expect(field()).toBeNull();
});

it("keeps confirmed access on a failed PATCH and follows the next server update", async () => {
  vi.mocked(api).mockRejectedValueOnce(new Error("Rejected"));
  render("everyone");
  await choose("Admins only");
  expect(api).toHaveBeenCalledWith("/api/bots/demo", { method: "PATCH", body: JSON.stringify({ visibility: "admins" }) });
  expect(mode()).toBe("everyone");
  expect(document.querySelector('[role="alert"]')).toBeTruthy();
  render("admins");
  expect(mode()).toBe("admins");
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it("keeps bot sharing open when Escape cancels IME composition", async () => {
  const onOpenChange = vi.fn();
  act(() => root.render(createElement(ShareBotButton, {
    bot: { id: "demo", name: "Nimbus", visibility: "everyone" } as Bot,
    visibility: true, grants: true, open: true, onOpenChange,
  })));
  await choose("These people");
  const escape = (init: KeyboardEventInit) => {
    act(() => { field()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, ...init })); });
  };
  escape({ isComposing: true });
  expect(onOpenChange).not.toHaveBeenCalled();
  escape({ keyCode: 229 });
  expect(onOpenChange).not.toHaveBeenCalled();
  escape({});
  expect(onOpenChange).toHaveBeenCalledWith(false);
});
