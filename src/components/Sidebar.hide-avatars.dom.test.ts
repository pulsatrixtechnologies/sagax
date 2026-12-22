// @vitest-environment happy-dom
// The personal switch "Hide bot avatars in the sidebar" (off by default, the
// personalization pattern of src/lib/personalize-preferences.ts). Off, every
// bot row draws its avatar as before. On, a bot row is its name and role
// only, in every density that draws text; the live signals the avatar's
// corner carried (working, waiting, a teammate wait, queued, a failed step)
// move to a small dot beside the name. The collapsed rail is avatars only,
// so it keeps them; the pinned tiles keep their pictures.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { AppSidebar } = await import("./AppSidebar");
const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
const { setSidebarDensity } = await import("@/lib/sidebar-preferences");
const { personalizeEntry } = await import("@/lib/personalize-preferences");
type SidebarDensity = import("@/lib/sidebar-preferences").SidebarDensity;
setLocale("en");

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false, section: "Ops",
  modelSelection: { instanceId: "test", model: "m" },
  messages: [{ id: `m-${id}`, role: "bot", kind: "text", text: `Last words of ${name}.`, at: 1 }],
  tasks: [{ threadId: `t-${id}`, title: "General", createdAt: 1 }],
  ...extra,
} as Bot);

let state: AppState;
let root: Root;
let host: HTMLDivElement;
const sidebar = createElement(AppSidebar, { drawerOpen: false, onDrawerOpenChange: () => {}, composeOpen: false, onCompose: () => {} });
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function dispatch(action: Action) {
  try { state = reducer(state, action); } catch { /* an action the test store does not hold */ }
}
async function draw(density: SidebarDensity, hidden: boolean) {
  await act(async () => {
    setSidebarDensity(density);
    personalizeEntry("hideSidebarAvatars").choice.set(hidden ? "on" : "off");
  });
  const value = { state, dispatch, ...commands };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: sidebar })); });
}

const row = (id: string) => host.querySelector<HTMLElement>(`[data-sidebar-bot-row="${id}"][role="button"]`)!;
const rowIds = () => [...host.querySelectorAll<HTMLElement>('[data-sidebar-bot-row][role="button"]')].map((node) => node.dataset.sidebarBotRow!);
const avatar = (id: string) => row(id).querySelector("[data-sidebar-row-avatar]");
const dotSlot = (id: string) => row(id).querySelector<HTMLElement>("[data-sidebar-row-dot]");

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  try { localStorage.clear(); } catch { /* none */ }
  state = {
    ...initialState, hydrated: true, selectedId: "ada", activeView: "chat",
    bots: [
      bot("nimbus", "Nimbus", { title: "Right hand", pinned: true, chiefOfStaff: true }),
      bot("ada", "Ada", { title: "Writing" }),
      bot("orion", "Orion", { title: "Reminders", busy: true, activity: "working" }),
      bot("quill", "Quill", { title: "Minutes", busy: true, activity: "waiting-on-you", waitingOn: { threadId: "t-quill", messageId: "m-quill", text: "send the minutes?" } as Bot["waitingOn"] }),
      bot("gitto", "Gitto", { title: "Git", messages: [{ id: "m-gitto", role: "bot", kind: "activity", text: "", at: 1, tool: { name: "Bash", ok: false } }] as unknown as Bot["messages"] }),
      bot("vex", "Vex", { title: "Watcher", mascotExpression: "alerting" }),
      bot("dahlia", "Dahlia", {
        title: "Branches", activeLeafId: "m-dahlia-reply",
        messages: [
          { id: "m-dahlia-root", role: "user", kind: "text", text: "Go.", at: 1 },
          { id: "m-dahlia-reply", parentId: "m-dahlia-root", role: "bot", kind: "text", text: "Done, cleanly.", at: 2 },
          { id: "m-dahlia-failed", parentId: "m-dahlia-root", role: "bot", kind: "activity", text: "", at: 3, tool: { name: "Bash", ok: false } },
        ] as unknown as Bot["messages"],
      }),
    ],
    groups: [], sections: ["Ops"],
  } as AppState;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  await act(async () => { setSidebarDensity("comfortable"); personalizeEntry("hideSidebarAvatars").choice.set("off"); });
  vi.unstubAllGlobals();
});

describe("Hide bot avatars in the sidebar", () => {
  it("is off by default and changes nothing while off: every bot row keeps its avatar", async () => {
    expect(personalizeEntry("hideSidebarAvatars").choice.get()).toBe("off");
    for (const density of ["comfortable", "compact", "tight"] as const) {
      await draw(density, false);
      for (const id of ["ada", "orion", "quill", "gitto", "vex"]) {
        expect(avatar(id), `${density} ${id}`).not.toBeNull();
        expect(dotSlot(id), `${density} ${id}`).toBeNull();
      }
    }
  });

  for (const density of ["comfortable", "compact", "tight"] as const) {
    it(`on, ${density}: a bot row is its name and role, no avatar`, async () => {
      await draw(density, true);
      for (const id of rowIds()) {
        expect(avatar(id), id).toBeNull();
        expect(row(id).querySelector("svg[data-mascot], canvas, img"), id).toBeNull();
      }
      expect(row("ada").textContent).toContain("Ada");
      expect(row("ada").textContent).toContain("Writing");
    });

    it(`on, ${density}: working, waiting and a failed step stay visible as a small dot beside the name`, async () => {
      await draw(density, true);
      expect(dotSlot("orion")?.querySelector('[data-testid="working-dot"]')).not.toBeNull();
      expect(dotSlot("quill")?.querySelector('[data-testid="waiting-dot"]')).not.toBeNull();
      // by shape too: a ring for the wait, a full disc for the work; no ring
      // border eats into the 8px disc, so the ring's centre stays readable
      const waitingDot = dotSlot("quill")!.querySelector('[data-testid="waiting-dot"]')!;
      expect(waitingDot.querySelector("[data-dot-hole]")).not.toBeNull();
      expect(waitingDot.classList.contains("border-0")).toBe(true);
      expect(waitingDot.classList.contains("border-2")).toBe(false);
      expect(dotSlot("orion")!.querySelector("[data-dot-hole]")).toBeNull();
      // a contrast theme repaints fills away: there the dot is drawn by its
      // clear border alone, so it gets it back in that mode
      for (const dot of [waitingDot, dotSlot("orion")!.querySelector('[data-testid="working-dot"]')!]) {
        expect(dot.classList.contains("border-transparent")).toBe(true);
        expect(dot.classList.contains("forced-colors:border-2")).toBe(true);
      }
      expect(dotSlot("gitto")?.querySelector("[data-sidebar-step-failed]")).not.toBeNull();
      // an idle bot keeps the empty slot, so every name starts at the same place
      expect(dotSlot("ada")).not.toBeNull();
      expect(dotSlot("ada")!.children.length).toBe(0);
      // the slot sits before the name, inside the row
      const name = row("orion").querySelector("[data-sidebar-row-name]")!;
      expect(dotSlot("orion")!.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  }

  it("on: an alerting face shows the failure mark beside the name, in every density that hides the avatar", async () => {
    // Vex's expression is pinned to "alerting" and no step failed. With the
    // picture hidden, that face is gone, so the same failure mark stands in
    // for it. Off, the picture stays and the mark does not appear.
    for (const density of ["comfortable", "compact", "tight"] as const) {
      await draw(density, false);
      expect(avatar("vex"), density).not.toBeNull();
      expect(row("vex").querySelector("[data-sidebar-step-failed]"), density).toBeNull();
      await draw(density, true);
      expect(avatar("vex"), density).toBeNull();
      expect(dotSlot("vex"), density).not.toBeNull();
      expect(dotSlot("vex")!.querySelector("[data-sidebar-step-failed]"), density).not.toBeNull();
    }
  });

  it("on: the failed signal reads the visible branch only: a failure on a branch the row is not showing carries no mark, and the same bot shows it once that branch is the one on screen", async () => {
    await draw("comfortable", true);
    // Dahlia has two branches under the root: the shown one (activeLeafId)
    // ends on a normal reply, the other ends on a failed step. The row's
    // signals read the visible branch, so the slot stays empty.
    expect(dotSlot("dahlia")).not.toBeNull();
    expect(dotSlot("dahlia")!.querySelector("[data-sidebar-step-failed]")).toBeNull();
    expect(dotSlot("dahlia")!.children.length).toBe(0);
    // with the failed branch as the one on screen, the mark appears: one
    // rule, the same visible branch the row's preview reads
    state = { ...state, bots: state.bots.map((b) => (b.id === "dahlia" ? { ...b, activeLeafId: "m-dahlia-failed" } : b)) };
    await draw("comfortable", true);
    expect(dotSlot("dahlia")!.querySelector("[data-sidebar-step-failed]")).not.toBeNull();
  });

  it("on, the collapsed rail keeps the avatars: it draws nothing else", async () => {
    await draw("icons", true);
    for (const id of rowIds()) expect(avatar(id), id).not.toBeNull();
  });
});

it("keeps a model mark beside the role even with avatars hidden", async () => {
  state.instances = [{ instanceId: "test", driverKind: "codex" } as AppState["instances"][number]];
  await draw("comfortable", true);
  const role = row("ada").querySelector("[data-bot-role-tag]")!;
  expect(role.parentElement!.querySelector('[title="m"] svg')).toBeTruthy();
});
