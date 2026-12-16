// @vitest-environment happy-dom
// [D-20261211-016] A bot whose engine access was refused is ONE notice of
// the Inbox, naming the bot really stopped and the access it lost, with the
// button that fixes it; closed, it stays closed for that stretch.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ dispatched: [] as unknown[], modelWindows: [] as string[], engines: [] as unknown[] }));

vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: unknown) => unknown) => select({ activeView: "chat", welcomeOpen: false, appSettingsOpen: false, bots: [], routineRuns: [] }),
  useStoreDispatch: () => (action: unknown) => { fx.dispatched.push(action); },
  shallowEqual: (a: unknown, b: unknown) => a === b,
}));
vi.mock("@/lib/connection-notice", () => ({ useConnectionNotice: () => null }));
vi.mock("../ConnectionNotice", () => ({ canOpenPersonalHere: () => false, connectionNoticeText: (kind: string) => kind, openPersonal: () => {} }));
vi.mock("../ReleaseNotesPrompt", () => ({ useWhatsNewNotice: () => null }));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => null }));
vi.mock("@/lib/limit-resets", () => ({ useEngineLimits: () => [], limitLine: () => "" }));
vi.mock("@/lib/perspicax-org", () => ({ useMyEngines: () => fx.engines }));
// [M-20261216-008] the notice counts routines with news; the real shared logic reads the empty run list.
vi.mock("@/lib/routines", async () => await import("../../../shared/routines"));
vi.mock("@/lib/update-prompt", () => ({ openUpdatePrompt: () => {}, requestUpdateCheck: () => {} }));
vi.mock("@/lib/live-events", () => ({ retryLiveEventsNow: () => {} }));
vi.mock("@/lib/model-window", () => ({ openModelWindow: (botId: string) => { fx.modelWindows.push(botId); } }));

import type { InboxLostAccess } from "../../../shared/approvals-inbox";
import en from "@/locales/en.json";
import fr from "@/locales/fr.json";
import { inboxWaitingTotal, useInboxNotices, useSidebarNotices } from "@/lib/inbox-notices";
import { publishLostEngineAccess } from "@/lib/lost-engine-access";
import { InboxNoticesSource } from "./InboxNotices";
// [D-20261212-052] the Inbox tray draws a notice as a row; open, it carries its words, its action and its close
import { InboxNoticeItem } from "./InboxTrayRows";

let counted = 0;
let inSidebar = 0;
function Inbox() {
  const notices = useInboxNotices();
  counted = inboxWaitingTotal(0, notices);
  inSidebar = useSidebarNotices().length;
  return createElement("div", null, notices.map((notice) => createElement(InboxNoticeItem, { key: notice.id, notice, open: true, onOpen: () => {} })));
}

const lost = (patch: Partial<InboxLostAccess> = {}): InboxLostAccess => ({ botId: "b-scout", botName: "Scout", cause: "plan_access", instanceId: "engine-a", engine: "Engine A", at: 100, ...patch });

let host: HTMLDivElement;
let root: Root;
const render = () => act(async () => root.render(createElement("div", null, createElement(InboxNoticesSource), createElement(Inbox))));
const serve = (rows: InboxLostAccess[] | undefined) => act(async () => { publishLostEngineAccess(rows); });
const remount = async () => { await act(async () => root.unmount()); root = createRoot(host); await render(); };
const items = () => [...host.querySelectorAll<HTMLElement>("[data-inbox-notice]")];
const titles = () => items().map((node) => node.querySelector("[data-inbox-notice-title]")?.textContent);
const click = (node: Element | null | undefined) => act(async () => { (node as HTMLElement).click(); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  fx.dispatched = []; fx.modelWindows = []; fx.engines = [];
  publishLostEngineAccess([]);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); publishLostEngineAccess([]); vi.unstubAllGlobals(); });

it("subscription access turned off: one notice to fix, in the Inbox and never in the sidebar, naming the bot and the engine, with the model window as its button", async () => {
  await render();
  await serve([lost()]);
  expect(titles()).toEqual(["Scout lost its access to Engine A"]);
  expect(items()[0]!.dataset.inboxNotice).toBe("fix");
  expect(items()[0]!.textContent).toContain("The account's organization or plan no longer allows subscription access. Connect a key, or choose another model for this bot.");
  // the bell counts it with the requests; nothing joins the sidebar's stack [M-20261210-022]
  expect(counted).toBe(1);
  expect(inSidebar).toBe(0);
  const button = items()[0]!.querySelector("[data-inbox-notice-action]");
  expect(button?.textContent).toBe("Choose a model");
  await click(button);
  expect(fx.modelWindows).toEqual(["b-scout"]);
  expect(fx.dispatched).toEqual([]);
});

it("the same list served again and again is still one notice; another bot or cause is its own", async () => {
  await render();
  await serve([lost()]);
  await serve([lost()]);
  await serve([lost()]);
  expect(titles()).toHaveLength(1);
  await serve([lost(), lost({ cause: "signed_out", at: 200 }), lost({ botId: "b-nova", botName: "Nova", cause: "key_refused", at: 300 })]);
  expect(titles()).toEqual(["Scout lost its access to Engine A", "Scout lost its access to Engine A", "Nova lost its access to Engine A"]);
  expect(items().map((node) => node.querySelector("[data-inbox-notice-title]")?.nextElementSibling?.textContent)).toEqual([
    "The account's organization or plan no longer allows subscription access. Connect a key, or choose another model for this bot.",
    "The sign-in was refused.",
    "The provider refused the key.",
  ]);
});

it("a refused sign-in and a refused key open the provider settings, which the page map sends to their place", async () => {
  await render();
  await serve([lost({ cause: "signed_out" }), lost({ botId: "b-nova", botName: "Nova", cause: "key_refused" })]);
  const buttons = items().map((node) => node.querySelector("[data-inbox-notice-action]"));
  expect(buttons.map((node) => node?.textContent)).toEqual(["Reconnect Engine A", "Connected accounts"]);
  await click(buttons[0]);
  await click(buttons[1]);
  expect(fx.dispatched).toEqual([
    { type: "toggleAppSettings", open: true, section: "providers" },
    { type: "toggleAppSettings", open: true, section: "providers" },
  ]);
  expect(fx.modelWindows).toEqual([]);
});

it("an expired sign-in that stopped a bot is said once, by the notice that names the bot; with no bot stopped the account's own notice stays", async () => {
  fx.engines = [{ instanceId: "engine-a", displayName: "Engine A", myTurns: "expired", subscription: { expired: true } }];
  await render();
  expect(titles()).toEqual(["Engine A"]);
  await serve([lost({ cause: "signed_out" })]);
  expect(titles()).toEqual(["Scout lost its access to Engine A"]);
  // another cause on that engine is another state: both are said
  await serve([lost({ cause: "plan_access" })]);
  expect(titles()).toEqual(["Engine A", "Scout lost its access to Engine A"]);
});

it("clears when the server no longer serves it (the access works again)", async () => {
  await render();
  await serve([lost()]);
  expect(titles()).toHaveLength(1);
  await serve(undefined);
  expect(host.querySelector("[data-inbox-notice]")).toBeNull();
});

it("closed, it stays closed for that stretch through a restart; the same access lost again later is said again", async () => {
  await render();
  await serve([lost()]);
  await click(items()[0]!.querySelector("[data-inbox-notice-close]"));
  expect(titles()).toEqual([]);
  await serve([]);
  await serve([lost()]);
  expect(titles()).toEqual([]);
  await remount();
  expect(titles()).toEqual([]);
  await serve([lost({ at: 900 })]);
  expect(titles()).toHaveLength(1);
});

it("a row the client cannot read is left out", async () => {
  await render();
  await serve([{ ...lost(), cause: "other" } as never, lost({ botId: "b-nova", botName: "" })]);
  expect(titles()).toEqual(["this bot lost its access to Engine A"]);
});

it("the notice's words, in English and in French", () => {
  const words = (pack: Record<string, string>) => ["title", "signedOut", "planAccess", "keyRefused"].map((key) => pack[`inbox.lostAccess.${key}`]);
  expect(words(en)).toEqual([
    "{bot} lost its access to {engine}",
    "The sign-in was refused.",
    "The account's organization or plan no longer allows subscription access. Connect a key, or choose another model for this bot.",
    "The provider refused the key.",
  ]);
  expect(words(fr)).toEqual([
    "{bot} a perdu son accès à {engine}",
    "La connexion a été refusée.",
    "L'organisation ou le forfait du compte ne permet plus l'accès par abonnement. Connecte une clé, ou choisis un autre modèle pour ce bot.",
    "Le fournisseur a refusé la clé.",
  ]);
});
