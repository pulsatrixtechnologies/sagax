// A person's profile for the DOM tests of My profile's own page, its tabs and its settings window (#6179; My profile
// v2, lot 1): the profile's host on a real store, with the achievements, the bots, the routines and the answers of the
// routes the page reads. The pages of the other views are stand-ins: only where a click lands matters here. The
// settings window is drawn over the page in the body, so a selector the container lacks is looked for there.
// Fictional names only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";

import { ACHIEVEMENTS } from "../../../shared/achievements-catalog";
import { levelFor, type AchievementSnapshot } from "../../../shared/achievements";
import { isEmptyProfileCard, mergeProfileCard, type ProfileCard, type ProfileCardPatch } from "../../../shared/profile-card";
import { resetAchievementsForTests, setAchievementsFetcher } from "@/lib/achievements";
import { resetServerFeatures } from "@/lib/server-features";
import type { Routine, RoutineRun } from "@/lib/routines";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Group } from "@/state/store";
import type { WebhookTrigger } from "../../../shared/webhooks";

export const NOW = Date.now();
const HOUR = 3_600_000;
export const PIN = "bot:ada|memory/release-checklist.md";

export interface ProfileFixture {
  /** An organization server (default) or not. */
  organization?: boolean;
  /** "full": a person at work; "empty": a first day; "none": a server without achievements or the summary route. */
  data?: "full" | "empty" | "none";
  remoteClient?: boolean;
  settings?: Partial<AchievementSnapshot["settings"]>;
  snapshot?: AchievementSnapshot;
  /** The signed-in person as the server names them (an organization member whose profile Perspicax keeps); absent,
   * the operator of a personal server. */
  viewer?: Record<string, unknown>;
  /** Extra routines, rooms and webhooks for one case. The default fixture stays a single bot routine. */
  routines?: Routine[];
  groups?: Group[];
  webhooks?: WebhookTrigger[];
  /** Published apps `GET /api/pages` answers with. Absent: an empty list. */
  pages?: Array<{ id: string; title: string; status: string; expired?: boolean; expiresAt?: number | null }>;
  /** Bot ids marked hidden, so a featured bot of theirs drops its tile. */
  hiddenBotIds?: string[];
}

export function profileSnapshot(data: "full" | "empty", settings: Partial<AchievementSnapshot["settings"]> = {}): AchievementSnapshot {
  const unlocked = new Set(data === "full" ? ACHIEVEMENTS.filter((item) => !item.hidden).slice(0, 12).map((item) => item.id) : []);
  const points = ACHIEVEMENTS.filter((item) => unlocked.has(item.id)).reduce((sum, item) => sum + item.points, 0);
  return {
    points, maxPoints: 10_000, level: levelFor(points), unlockedCount: unlocked.size, count: ACHIEVEMENTS.length, streak: data === "full" ? 6 : 0, rewards: [],
    recent: [...unlocked].slice(-4).reverse(),
    items: ACHIEVEMENTS.map((item) => ({ id: item.id, current: unlocked.has(item.id) ? 1 : 0, target: 1, ...(unlocked.has(item.id) ? { unlockedAt: NOW - HOUR } : {}) })),
    settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: true, ...(data === "full" ? { title: "rookie" } : {}), ...settings },
  };
}

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({ id, threadId: `t-${id}`, name, title: "", description: "", color: "green", modelSelection: { instanceId: "i", model: "m", auto: true }, messages: [], tasks: [], ...extra } as Bot);
const BOTS = [bot("ada", "Ada", { chiefOfStaff: true, activity: "working" }), bot("nimbus", "Nimbus", { title: "Research", activity: "waiting-on-you", section: "Research" }), bot("orion", "Orion", { section: "Research" }), bot("pixel", "Pixel", { section: "Design" })] as Bot[];
const ROUTINES = [{ id: "r-brief", name: "Morning brief", botId: "ada", enabled: true, nextRunAt: NOW + 20 * HOUR, schedule: { type: "daily", time: "08:00", weekdays: [1, 2, 3, 4, 5] } }] as unknown as Routine[];
const RUNS = [0, 1, 2, 3].map((index) => ({ id: `run-${index}`, routineId: "r-brief", botId: "ada", target: "bot", status: index === 3 ? "failed" : "completed", scheduledFor: NOW - (index * 24 + 2) * HOUR, createdAt: NOW - (index * 24 + 2) * HOUR })) as unknown as RoutineRun[];

/** What GET /api/me/usage answers for the Analytics tab (lot 13): the person's own turns over a range, the hours
 * their bots worked and each bot's share. Fictional figures. */
export const usageFixture = {
  total: { turns: 1_000 },
  hoursSaved: 12.5,
  turnsByBot: [
    { botId: "ada", botName: "Ada", turns: 600 },
    { botId: "nimbus", botName: "Nimbus", turns: 400 },
  ],
  hoursByBot: [8.5, 4],
};

const UTC_DAY = 86_400_000;

/** GET /api/me/usage for the range the page asked: one group per UTC day of that range, the newest days carrying
 * more so the chart is not flat. `empty` is a first day: the route answers, with nothing in it. */
function usageAnswer(query: string, empty = false): unknown {
  const params = new URLSearchParams(query);
  const from = Date.parse(`${params.get("from")}T00:00:00Z`);
  const to = Date.parse(`${params.get("to")}T00:00:00Z`);
  const days = Math.round((to - from) / UTC_DAY) + 1;
  if (!Number.isFinite(days) || days <= 0) return { from: "", to: "", groupBy: "day", groups: [], total: { turns: 0 }, billing: null };
  if (empty) return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), groupBy: "day", groups: [], total: { turns: 0 }, hoursSaved: null, turnsByBot: [], hoursByBot: [], billing: null };
  const groups = Array.from({ length: days }, (_, offset) => {
    const at = from + (days - 1 - offset) * UTC_DAY;
    return { key: `day:${new Date(at).toISOString().slice(0, 10)}`, label: new Date(at).toISOString().slice(0, 10), turns: 5 + (offset % 4) * 3 };
  });
  return {
    from: new Date(from).toISOString(), to: new Date(to).toISOString(), groupBy: "day", groups,
    total: usageFixture.total, hoursSaved: usageFixture.hoursSaved,
    turnsByBot: usageFixture.turnsByBot, hoursByBot: usageFixture.hoursByBot, billing: null,
  };
}

function answer(path: string, options: Required<Pick<ProfileFixture, "organization" | "data">> & Pick<ProfileFixture, "pages">): unknown {
  const full = options.data === "full";
  if (path.startsWith("/api/me/usage")) {
    // a server from before the per-person usage route: the tab says so, it never invents a figure
    if (options.data === "none") return null;
    const query = path.includes("?") ? path.slice(path.indexOf("?") + 1) : "";
    return usageAnswer(query, options.data === "empty");
  }
  if (path === "/api/pages") return { pages: options.pages ?? [] };
  if (path === "/api/me/profile-summary") {
    return options.data === "none" ? null : {
      memory: full ? { notes: 128, proposals: 2, pinned: null } : { notes: 0, proposals: 0, pinned: null },
      computers: options.organization ? null : { devices: full ? [{ name: "Studio Mac", kind: "computer", lastSeenAt: NOW - 60_000 }, { name: "Pocket phone", kind: "phone", lastSeenAt: NOW - 5 * HOUR }, { name: "Tablet", kind: "phone", lastSeenAt: 0 }] : [] },
    };
  }
  if (path === "/api/memory-manager/sources") return { sources: [{ id: "bot:ada", kind: "bot", name: "Ada's memory", mayWrite: true, botId: "ada" }], perspicax: { available: false } };
  if (path === "/api/bots/ada/memory") return { botId: "ada", workspacePath: "", index: { bytes: 0 }, logs: [], topics: [{ path: "memory/release-checklist.md", name: "Release checklist.md", modifiedAt: NOW - 2 * HOUR }] };
  if (path === "/api/admin/remote-sessions/hosts") return { available: true, hosts: full ? [{ hostId: "host-1", hostname: "demo-server", org: null, scope: "user", installedBy: null, enrolledAt: new Date(NOW - 9 * HOUR).toISOString(), expiresAt: new Date(NOW + 900 * HOUR).toISOString(), lastSeenAt: new Date(NOW - 5_000).toISOString(), revokedAt: null, state: "enrolled", os: "linux" }] : [] };
  if (path === "/api/me/desktop-bridge") {
    return { connected: true, tunnel: false, desktops: [], workplace: { place: "computer", network: "all" }, activity: [], devices: full ? [
      { key: "studio", name: "Studio Mac", kind: "computer", platform: "darwin", online: true, lastSeenAt: NOW, access: "always", current: true, desktopId: "d1" },
      { key: "phone", name: "Pocket phone", kind: "phone", platform: "ios", online: false, lastSeenAt: NOW - 5 * HOUR, access: null, current: false, desktopId: null },
    ] : [] };
  }
  // Knowledge (lot 11): an older server has none of these routes. Empty lists still show the rows, with a zero.
  if (path === "/api/custom-rules") return options.data === "none" ? null : { rules: full ? [
    { id: "r-all", when: "send the weekly note", behavior: "ask", botId: null, enabled: true, riskScope: [], createdAt: 1, updatedAt: 1, compiled: { recognized: true } },
    { id: "r-ada", when: "delete a folder", behavior: "deny", botId: "ada", enabled: true, riskScope: [], createdAt: 2, updatedAt: 2 },
    { id: "r-org", when: "pay an invoice", behavior: "deny", botId: null, org: true, enabled: true, riskScope: [], createdAt: 3, updatedAt: 3, compiled: { recognized: true } },
  ] : [], orgPolicy: { alwaysAllow: true }, products: [] };
  if (path === "/api/approval-rules") return options.data === "none" ? null : { rules: full ? [
    { id: "a-all", botId: null, tool: "bash", scope: {}, behavior: "ask", description: "Ask before a shell command" },
    { id: "a-ada", botId: "ada", tool: "bash", scope: {}, behavior: "allow", description: "Allow reading notes", botName: "Ada" },
  ] : [] };
  if (/^\/api\/people\/[\w-]+\/library$/.test(path)) return options.data === "none" ? null : { files: full ? [
    { id: "aaaaaaaaaaaaaaaaaaaaaaaa", messageId: "m1", source: "upload", path: "/x/notes.md", name: "notes.md", at: 3, size: 12, available: true, threadId: "t-ops", groupId: "ops", groupName: "Design review" },
    { id: "bbbbbbbbbbbbbbbbbbbbbbbb", messageId: "m2", source: "written", path: "/x/brief.txt", name: "brief.txt", at: 2, size: 4, available: true, threadId: "t-nimbus", groupId: "nimbus", groupName: "Nimbus" },
  ] : [] };
  if (path === "/api/me/skills-library") return options.data === "none" ? null : { skills: full ? [
    { name: "release-notes", description: "Draft a release note", source: "local-import", enabled: true, tags: [], version: null, importedAt: "2026-12-01T00:00:00.000Z", warnings: [], assignedBots: [{ id: "ada", name: "Ada" }] },
    { name: "standup", description: "Write the morning standup", source: "local-import", enabled: false, tags: [], version: null, importedAt: "2026-12-01T00:00:00.000Z", warnings: [], assignedBots: [] },
  ] : [] };
  return null;
}

export interface MountedProfile {
  container: HTMLDivElement;
  state: () => AppState;
  /** The paths the page asked the server for. */
  asked: string[];
  /** The settings saves sent to the server. */
  saved: unknown[];
  /** The card patches sent to the server (`card` on the same route). */
  cards: unknown[];
  send: (action: Action) => Promise<void>;
  click: (selector: string) => Promise<void>;
  press: (init: KeyboardEventInit) => Promise<void>;
  unmount: () => void;
}

/** Mounts the profile's host on `view` and waits for what the page reads. */
export async function mountProfile(MyProfileHost: (props: { organization: boolean; onRoutinesBack: () => void; onOpenRoom: (id: string) => void }) => unknown, view: "profile" | "profile-edit" | "achievements", fixture: ProfileFixture = {}): Promise<MountedProfile> {
  const options = { organization: fixture.organization ?? true, data: fixture.data ?? "full", pages: fixture.pages ?? [] };
  const asked: string[] = [];
  const saved: unknown[] = [];
  const cards: unknown[] = [];
  const reply = (body: unknown) => new Response(JSON.stringify(body ?? { error: "no route: GET" }), { status: body === null ? 404 : 200, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(typeof input === "string" || input instanceof URL ? input : input.url), "http://localhost");
    // a read that carries a range (the Analytics tab's usage) is kept whole, its query and all; the rest by path
    const asked_path = url.search ? `${url.pathname}?${url.searchParams.toString()}` : url.pathname;
    asked.push(asked_path);
    if (url.pathname === "/api/me/avatar") return reply({ ok: true, avatarUrl: init?.method === "DELETE" ? null : "/api/people/pr_sam/avatar?v=2" });
    if (url.pathname === "/api/config" && init?.method === "PUT") {
      const profile = (JSON.parse(String(init.body)) as { profile?: unknown }).profile ?? {};
      return reply({ profile });
    }
    return reply(answer(asked_path, options));
  }));
  const snapshot = fixture.snapshot ?? profileSnapshot(options.data === "none" ? "empty" : options.data, fixture.settings);
  resetServerFeatures();
  resetAchievementsForTests(options.data === "none" ? { status: "unavailable" } : { status: "ready", snapshot });
  // the server's side of the settings: each save adds to what it keeps.
  // A card patch is recorded beside the settings patches, and the answer is the stored card.
  let kept = snapshot.settings;
  let storedCard: ProfileCard = snapshot.card ?? {};
  setAchievementsFetcher(async (path, init) => {
    if (init?.method === "PUT" && path.endsWith("/settings")) {
      const body = JSON.parse(String(init.body)) as { settings?: Partial<AchievementSnapshot["settings"]>; card?: ProfileCardPatch };
      if (body.settings) {
        saved.push(body.settings);
        kept = { ...kept, ...body.settings };
      }
      if (body.card) {
        cards.push(body.card);
        saved.push(body.card);
        storedCard = mergeProfileCard(storedCard, body.card);
        if (isEmptyProfileCard(storedCard)) delete snapshot.card;
        else snapshot.card = storedCard;
      }
      const stored = isEmptyProfileCard(storedCard) ? undefined : storedCard;
      return reply({ settings: kept, ...(stored ? { card: stored } : {}) });
    }
    return path.endsWith("/api/me/achievements") && options.data !== "none" ? reply(snapshot) : reply(options.data === "none" ? null : { ok: true });
  });
  if (options.data === "full") window.localStorage.setItem("sagax.memory.pins", JSON.stringify([PIN]));
  else window.localStorage.removeItem("sagax.memory.pins");
  (window as unknown as { ogb?: unknown }).ogb = fixture.remoteClient ? { remoteClient: { active: true } } : undefined;

  const full = options.data === "full";
  const hiddenBots = new Set(fixture.hiddenBotIds ?? []);
  let state: AppState = reducer({
    ...initialState, connected: true, hydrated: true,
    bots: full ? BOTS.map((entry) => hiddenBots.has(entry.id) ? { ...entry, hidden: true } : entry) : [], routines: full ? [...ROUTINES, ...(fixture.routines ?? [])] : [], routineRuns: full ? RUNS : [],
    groups: fixture.groups ?? [], webhooks: fixture.webhooks ?? [],
    config: { profile: { name: "Sam Rivera", email: "sam@example.test" }, ...(fixture.viewer ? { viewer: fixture.viewer } : {}) } as unknown as AppState["config"],
  }, { type: "showProfile", view });
  const container = document.createElement("div");
  document.body.append(container);
  const root: Root = createRoot(container);
  // the app's store around the host: every dispatch goes through the real reducer and draws again
  const dispatch = (action: Action) => { state = reducer(state, action); draw(); };
  const draw = () => root.render(createElement(BotEditorStore, {
    value: { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} } as never,
    children: createElement(MyProfileHost as never, { organization: options.organization, onRoutinesBack: () => {}, onOpenRoom: () => {} }),
  }));
  const settle = async () => { for (let turn = 0; turn < 6; turn += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
  await act(async () => { draw(); });
  await settle();
  return {
    container, asked, saved, cards,
    state: () => state,
    send: async (action) => { await act(async () => { dispatch(action); }); await settle(); },
    click: async (selector) => {
      const target = container.querySelector<HTMLElement>(selector) ?? document.body.querySelector<HTMLElement>(selector);
      if (!target) throw new Error(`nothing to click at ${selector}`);
      await act(async () => { target.click(); });
      await settle();
    },
    press: async (init) => {
      await act(async () => { (container.querySelector("[data-profile-frame]") ?? container.querySelector("[data-my-profile]"))!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
      await settle();
    },
    unmount: () => {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
      window.localStorage.removeItem("sagax.memory.pins");
      (window as unknown as { ogb?: unknown }).ogb = undefined;
    },
  };
}
