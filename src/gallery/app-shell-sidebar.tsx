/** The app shell's sidebar by window width (JC 2026-11-01): the real
 * AppSidebar (menu button, scrim, Sidebar) beside the real ChatView, laid out
 * like App.tsx's shell row, on a synthetic store. Below 640px a drawer, 640
 * to 768px the automatic icons rail, above the person's own density.
 * Captured by scripts/capture/sidebar-rail.mjs. Every name is synthetic.
 * ?skin=<id>&lang=en|fr&density=comfortable|compact|icons&drawer=1&limit=1|credits&blocked=connect
 * #3552: ?limit= is the bot's engine at its usage limit (or out of credit):
 * the conversation's one line, the model picker's dot at its limit, and an
 * older server's send-state still answering the limit as a block, which the
 * message box ignores. ?blocked=connect is the neighbouring state, an engine
 * not connected, which keeps its bar.
 * #3576: ?hidden=N adds N bots the person hid from the sidebar; the sidebar
 * draws nothing for them (Settings > Appearance lists them).
 * #3624: ?scene=idle|background|open is the idle cost measure's window
 * (app-shell-scene.ts, scripts/capture/idle-cost.mjs).
 * #4157: &engines=2|5 (with ?parity=1) fills the usage side card.
 * #4145: ?shapes=N is a sidebar of N bots wearing shapes (one in five in a premium skin).
 * #4586: ?achievements=1 gives the person a made-up achievements snapshot (945
 * points), so the trophy and score show under the name in the sidebar's foot.
 * #4639: ?window=chat is a bot's own window (BotChatWindow, "New window" in the
 * bot row menu): the chat view alone, no sidebar; ?select=<id> picks the bot.
 * #6130, #6476: the account menu's My profile row opens My profile inside its
 * frame, as in the app; &open=<view> opens that view of it at load
 * (src/lib/profile-views.ts).
 * [M-20261210-002] ?handoff=expired: Atlas's conversation ends on work Nova
 * handed it that expired for lack of the person's answer (the "Asked by"
 * receipt and its result row with the outcome as data); &record=0 is the
 * same two rows as they were stored before the outcome was data. Atlas reads
 * unread, as the server marks it (&read=1: once the person has opened it);
 * &request=1 (M-20261211-008): the question Atlas ended on named Nova, a
 * request for Nova, so the row says the expiry without that question;
 * ?select=<other bot> shows its sidebar row.
 * [M-20261210-019] &inbox=<n>: n requests wait on the person (the Inbox bell's
 * badge, with the notices the shell's one source publishes). &update=1 is an
 * update ready in the sidebar; &update=error is a failed update there
 * [D-20261210-037]. &notice=perspicax is Perspicax unreachable in the sidebar
 * [D-20261210-038]. Neither adds to the bell.
 * [D-20261212-052] ?tray=three|one|none|closed|history|journal|ignored: the
 * Inbox tray open above the bell on that state (inbox-tray-scene.ts).
 * #7338: &density=tight is the tight list; ?cast=tight|tight-personal is its
 * cast (tight-list-scene.ts): pinned bots, teams, bots at work, unread,
 * waiting on the person.
 * #10231: &untitled=1 keeps the thread list in the sidebar (omb-threads-location
 * sidebar) and stores Atlas's thread under the sentinel title the server keeps
 * ("New thread", English data, server/store-titles.ts), so the list row and
 * the header pill read it in the app language
 * (scripts/capture/untitled-recall-labels.mjs). */
import { memo, StrictMode, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { MyProfileHost } from "../components/my-profile/MyProfileHost";
import { isProfilePage, isProfileViewName } from "../lib/profile-views";
import { AppSidebar } from "../components/AppSidebar";
import { InboxNoticesSource } from "../components/approvals/InboxNotices";
import { InboxTrayHost } from "../components/approvals/InboxTrayHost";
import { inboxSceneAsked, inboxSceneRoute, startInboxScene } from "./inbox-tray-scene";
import { ChatView } from "../components/ChatView";
import { BotChatWindow } from "../components/BotChatWindow";
import { BotSettingsDialog } from "../components/BotSettingsDialog";
import { UiCustomizeChrome, UiCustomizeContextMenu, UiCustomizeProvider } from "../components/ui-customize";
import { loadLocale } from "../lib/i18n";
import { loadAchievements } from "../lib/achievements";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, createStreamDeltaBuffer, initialState, reducer, StreamingPreview, type Action, type AppState, type Bot, type InstanceInfo, type Message } from "../state/store";
import { foldLiveFrame } from "../state/store/fold-live-frame";
import { useStoreSelector } from "../state/store-selector";
import { publishLiveFrame } from "../lib/live-events";
import { longConversation, moreBots, readScene, sceneTeamWork, startWorking } from "./app-shell-scene";
import { readTightCast, tightListCast } from "./tight-list-scene";
import type { ServerFrame } from "../../shared/wire";
import { MASCOT_CHARACTERS, MASCOT_SHAPES, type MascotCharacter, type MascotLook, type MascotShape } from "../../shared/mascot-look";
import { setAliveSeats } from "../components/shape-alive";
import "../styles.css";

const params = new URLSearchParams(location.search);
const scene = readScene(params);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
const fr = lang === "fr";
try {
  localStorage.setItem("sagax.interfaceMode.v1", "advanced");
  // the reference's sidebar width (SIDEBAR_DEFAULT_WIDTH, #4093)
  localStorage.setItem("omb-sidebar-width-v2", "280");
  const density = params.get("density");
  if (density === "comfortable" || density === "compact" || density === "tight" || density === "icons") localStorage.setItem("openmausbot.sidebarDensity", density);
} catch {
  // the defaults still render
}

// #4093 ?parity=1: the shell the reference is compared with at each window
// width (a table, a question card, the account menu's usage list), on an
// organization server's page so the menu shows every item it can hold
// (Switch account with Personal, Sign out); &update=1 adds a downloaded
// update in the sidebar, &update=error a failed one (D-20261210-037). Get the
// app on mobile stays out until a public link exists (SAGAX_MOBILE_URL), as
// in the app.
const parity = params.get("parity") === "1";
const handoffExpired = params.get("handoff") === "expired";
// #4163 ?pill=long: the chat header's pill with a long name and title;
// ?select=<id> opens another bot's chat (nova for a short one).
const longPill = params.get("pill") === "long";
const selectParam = params.get("select");
if (parity) {
  const updateState = params.get("update") === "error"
    ? { status: "error", version: "9.9.9" }
    : params.get("update") === "1"
      ? { status: "downloaded", version: "9.9.9" }
      : null;
  const server = { active: true, id: "org-example", name: "Example org", origin: "https://bots.example.com" };
  (window as unknown as { ogb?: Record<string, unknown> }).ogb = {
    ...(window as unknown as { ogb?: Record<string, unknown> }).ogb,
    serverMode: { state: async () => server, leave: async () => {}, setName: async () => {} },
    accounts: { openPersonal: async () => {} },
    ...(updateState
      ? { updater: { onState: (cb: (state: NonNullable<typeof updateState>) => void) => { cb(updateState); return () => {}; }, check: async () => updateState, install: async () => updateState } }
      : {}),
  };
}
/** The usage side card's made-up engines (#4093, #4157): the first is the
 * one the reference comparison uses; the others carry a long plan name. */
function usageEngines(count: number) {
  const span = (used: number, hours: number) => ({ available: true, usedPercent: used, remainingPercent: 100 - used, resetsAt: new Date(Date.now() + hours * 3_600_000).toISOString() });
  const engines = [
    { id: "claude", name: "Claude", plan: "Max", weekly: span(64, 53), fiveHour: span(18, 3) },
    { id: "grok", name: "Grok", plan: "Ultra", weekly: span(87, 56), fiveHour: span(12, 2) },
    { id: "codex", name: "Codex", plan: "Business Enterprise Annual", weekly: span(100, 71), fiveHour: span(41, 4) },
    { id: "gemini", name: "Gemini", plan: "Ultra", weekly: span(23, 120), fiveHour: span(5, 1) },
    { id: "cursor", name: "Cursor", plan: "Pro Plus", weekly: span(56, 90), fiveHour: span(30, 3) },
  ];
  return engines.slice(0, Math.max(1, Math.min(engines.length, count))).map((engine) => ({
    ...engine, driver: engine.id, ok: true, error: null, state: "windows", access: "subscription",
  }));
}
const limitResetsAt = Date.now() + 95 * 60_000;
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname === "/api/config") return reply({ profile: { name: "Alex Gagnon" } });
  // D-20261210-038: Perspicax unreachable, already past the quiet wait, drawn in the sidebar
  if (params.get("notice") === "perspicax" && url.pathname === "/api/connector-status") {
    return reply({ perspicax: { state: "unreachable", since: Date.now() - 60_000 } });
  }
  // [D-20261212-052] ?tray=<state>: the Inbox tray over this shell, on the scene's own requests
  const tray = inboxSceneAsked ? inboxSceneRoute(url, init) : null;
  if (tray) return tray;
  if (url.pathname === "/api/approvals" && url.searchParams.get("count") === "1") return reply({ count: Number(params.get("inbox")) || 0 });
  if (url.pathname.endsWith("/send-state") && params.get("blocked") === "connect") {
    return reply({ block: { reason: "engine_not_connected", name: "Claude", message: "Claude is not connected for you.", action: { kind: "connect", instanceId: "gallery", engine: "Claude" } } });
  }
  if (url.pathname.startsWith("/api/limit-resets") && params.get("limit") === "1") {
    return reply({ checkedAt: Date.now(), engines: [{ engine: "gallery", name: "Claude", driver: "claude", window: "5-hour", usedPercent: 100, resetsAt: limitResetsAt, blocked: true }] });
  }
  if (url.pathname.endsWith("/send-state") && params.get("limit")) {
    const credits = params.get("limit") === "credits";
    return reply({ block: { reason: "engine_limit", name: "Claude", message: "Claude limit reached.", action: { kind: "switch_engine" },
      limit: credits ? { cause: "credits" } : { cause: "usage_limit", resetsAt: limitResetsAt } } });
  }
  if (scene && url.pathname.endsWith("/team-work")) return reply(sceneTeamWork("atlas", fr, Date.now()));
  // #4093: the account menu's Usage › (a made-up plan, this month's cost);
  // #4157 &engines=2|5 adds engines, one with a long plan name, so the side
  // card is seen with many rows in a short window
  if (parity && url.pathname === "/api/plan-usage") return reply({ providers: usageEngines(Number(params.get("engines")) || 1) });
  if (parity && url.pathname === "/api/me/usage") return reply({ groups: [], total: { key: "total", label: "Total", turns: 212, costUsd: 48.27 } });
  if (params.get("achievements") === "1" && url.pathname === "/api/me/achievements") {
    return reply({ points: 945, maxPoints: 5000, level: { level: 12, from: 825, to: 975 }, unlockedCount: 31, count: 120, streak: 3, rewards: [], recent: [], items: [],
      settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: true } });
  }
  // ?handoff=expired: the work thread the row reads its question from
  if (handoffExpired && url.pathname === "/api/threads/atlas-work/messages") {
    return reply({ hasMore: false, messages: [
      { id: "w-ask", role: "user", kind: "text", at: Date.UTC(2026, 10, 1, 13, 20), text: fr ? "Compte les billets ouverts du client et dis-moi lesquels sont en double." : "Count the client's open tickets and tell me which ones are duplicates." },
      { id: "w-question", role: "bot", kind: "text", at: Date.UTC(2026, 10, 1, 13, 22), text: params.get("request") === "1"
        ? (fr ? "J'ai compté 42 billets ouverts.\n\nNEEDS INPUT: Nova, peux-tu relancer le fil de l'import pour que les totaux y soient saisis ?"
          : "I counted 42 open tickets.\n\nNEEDS INPUT: Nova, can you restart the import thread so the totals land there?")
        : fr
        ? "J'ai compté 42 billets ouverts.\n\nNEEDS INPUT: Est-ce que je ferme les 3 doublons, ou je te les liste seulement ?"
        : "I counted 42 open tickets.\n\nNEEDS INPUT: Do I close the 3 duplicates, or only list them for you?" },
    ] });
  }
  if (url.pathname.startsWith("/api/")) return reply({});
  return realFetch(input, init);
};
class SilentEventSource {
  onmessage = null;
  onerror = null;
  onopen = null;
  readyState = 0;
  constructor(readonly url: string) {}
  addEventListener() {}
  removeEventListener() {}
  close() {}
}
(window as unknown as { EventSource: unknown }).EventSource = SilentEventSource;

const at = Date.UTC(2026, 10, 1, 13, 0);
const line = (id: string, role: Message["role"], text: string, minute: number, parentId?: string): Message =>
  ({ id, role, kind: "text", text, at: at + minute * 60_000, parentId }) as Message;
const bot = (id: string, name: string, extra: Partial<Bot>, last: string, minute: number): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", notifications: true, color: "green", unread: false,
  modelSelection: { instanceId: "gallery", model: "m" },
  messages: [line(`m-${id}`, "bot", last, minute)],
  tasks: [{ threadId: `t-${id}`, title: fr ? "Général" : "General", createdAt: at, updatedAt: at + minute * 60_000 }],
  ...extra,
} as Bot);
const conversation: Message[] = scene ? longConversation(fr, at, 40) : Array.from({ length: 6 }, (_, i) => [
  line(`u${i}`, "user", fr ? `Question de suivi ${i + 1} sur la file des billets.` : `Follow-up ${i + 1} on the ticket queue.`, i * 2, i === 0 ? undefined : `b${i - 1}`),
  line(`b${i}`, "bot", fr ? `Réponse ${i + 1} : ${i + 3} billets fermés depuis ce matin.` : `Answer ${i + 1}: ${i + 3} tickets closed since this morning.`, i * 2 + 1, `u${i}`),
]).flat();
if (parity) {
  const last = conversation.at(-1)!;
  conversation.push(
    line("u-table", "user", fr ? "Montre le plan de migration en tableau." : "Show the migration plan as a table.", 13, last.id),
    line("b-table", "bot", fr
      ? "Voici le plan.\n\n| Étape | Durée | Risque |\n|---|---|---|\n| Copie des données | 2 h | Faible |\n| Bascule | 30 min | Moyen |\n| Vérification | 1 h | Faible |"
      : "Here is the plan.\n\n| Step | Time | Risk |\n|---|---|---|\n| Copy the data | 2 h | Low |\n| Switch over | 30 min | Medium |\n| Check | 1 h | Low |", 14, "u-table"),
    { id: "q-site", role: "bot", kind: "options", at: at + 15 * 60_000, text: "", parentId: "b-table",
      card: {
        title: "", subtitle: "", options: [], requestId: "req-site", requestType: "question",
        questionRequest: { version: 1, questions: [{ question: fr ? "Quel site je migre en premier ?" : "Which site do I migrate first?", options: (fr ? ["Le siège", "L'entrepôt"] : ["The head office", "The warehouse"]).map((label) => ({ label })) }] },
      } } as unknown as Message,
  );
}
// ?limit=1: the person's last message waits for the reset, and the
// conversation's one line says so (what the server writes, shared/limit-failover.ts);
// ?limit=credits: the engine is out of credit and nothing is held.
if (params.get("limit")) {
  const last = conversation.at(-1)!;
  conversation.push(
    line("u-limit", "user", fr ? "Prépare le rapport de la semaine." : "Prepare this week's report.", 13, last.id),
    params.get("limit") === "credits"
      ? { id: "l-limit", role: "bot", kind: "activity", at: at + 13 * 60_000 + 5_000, parentId: "u-limit", turnSucceeded: false,
        tool: { name: "error: Claude is out of credit", ok: false, limitFailover: { kind: "exhausted", tried: ["Claude"], cause: "credits" } } } as Message
      : { id: "l-limit", role: "bot", kind: "activity", at: at + 13 * 60_000 + 5_000, parentId: "u-limit",
        tool: { name: "recovery: Limit reached", ok: true, limitFailover: { kind: "waiting", from: "Claude", resetsAt: limitResetsAt } } } as Message,
  );
}
if (handoffExpired) {
  const last = conversation.at(-1)!;
  const ref = { botId: "atlas", threadId: "atlas-work", title: fr ? "Doublons" : "Duplicates" };
  conversation.push(
    { id: "h-receipt", role: "bot", kind: "activity", at: at + 20 * 60_000, parentId: last.id, from: { botId: "nova", name: "Nova", color: "green" },
      tool: { name: "Asked by Nova", ok: true, input: fr ? "Compte les billets ouverts du client." : "Count the client's open tickets.", handoffId: "h-1" }, threadRef: ref } as unknown as Message,
    { id: "h-result", role: "bot", kind: "activity", at: at + 262 * 60_000, parentId: "h-receipt", roomRequest: { id: "h-1", phase: "result" }, from: { botId: "atlas", name: "Atlas", color: "pink" },
      tool: { name: "Atlas — expired: the person did not answer within 240m", ok: false,
        ...(params.get("record") === "0" ? {} : { outcome: { status: "expired", reason: "no_answer", waitMs: 4 * 60 * 60_000, threadId: "atlas-work", questionMessageId: "w-question", askedBy: { botId: "nova", name: "Nova" } } }) },
      threadRef: ref } as unknown as Message,
  );
}
const team: Bot[] = [
  bot("nova", "Nova", { chiefOfStaff: true, title: fr ? "Chef de cabinet" : "Chief of staff", mascotBody: "squircle", pinned: true }, fr ? "Je coordonne la semaine." : "Coordinating the week.", 4),
  { ...bot("atlas", longPill ? "Atlas Montgomery-Beauregard" : "Atlas", { title: longPill ? (fr ? "Responsable des opérations du centre de services" : "Head of service desk operations and escalations") : "Service Desk Ops", color: "pink", mascotBody: "squircle", section: "My team" }, "", 8), messages: conversation, activeLeafId: conversation.at(-1)?.id,
    ...(handoffExpired && params.get("read") !== "1" ? { unread: true, tasks: [{ threadId: "t-atlas", title: fr ? "Général" : "General", createdAt: at, updatedAt: at + 262 * 60_000, unread: true }] } : {}) } as Bot,
  bot("iris", "Iris", { title: "Dev Ops", color: "orange", mascotBody: "drop", section: "My team", unread: true }, fr ? "Mémoire nettoyée." : "Memory tidied up.", 42),
  bot("milo", "Milo", { title: fr ? "Vérification" : "Review", color: "teal", mascotBody: "blob", section: "My team", busy: !scene }, fr ? "Je vérifie la règle." : "Checking the rule.", 70),
  bot("lina", "Lina", { title: fr ? "Juridique" : "Legal", color: "purple", mascotBody: "circle", section: "My team" }, fr ? "Aucune routine restante." : "No routine left.", 130),
  bot("veille", fr ? "Veille" : "Watch", { color: "blue", mascotBody: "capsule" }, fr ? "Trois avis à lire." : "Three advisories to read.", 320),
];
// #10231 &untitled=1: Atlas's thread has no message yet, so the server stores
// it under the sentinel title (English data, server/store-titles.ts); the
// thread list stays in the sidebar, and the row and the header pill show it
// (scripts/capture/untitled-recall-labels.mjs).
if (params.get("untitled") === "1") {
  try {
    localStorage.setItem("omb-threads-location", "sidebar");
    // threads off by default: the person turned them on for this scene
    localStorage.setItem("omb-show-threads", "1");
  } catch {
    // the gallery still renders with the defaults
  }
  const atlas = team.find((entry) => entry.id === "atlas");
  // the sentinel plus one named thread: a list needs two threads to open
  if (atlas) atlas.tasks = [
    { threadId: "t-atlas", title: "New thread", createdAt: at, updatedAt: at + 8 * 60_000 },
    { threadId: "t-atlas-report", title: fr ? "Rapport mensuel" : "Monthly report", createdAt: at, updatedAt: at + 90 * 60_000 },
  ];
}
// ?hidden=N (#3576): N more bots, each hidden from the sidebar.
const hiddenTeam: Bot[] = Array.from({ length: Math.min(Number(params.get("hidden")) || 0, 30) }, (_, i) =>
  bot(`hidden-${i + 1}`, `Tester ${i + 1}`, { color: "blue", mascotBody: "circle" }, fr ? "Rien de neuf." : "Nothing new.", 400 + i));
if (hiddenTeam.length) {
  try {
    localStorage.setItem("sagax.sidebarHidden.v1", JSON.stringify({ items: hiddenTeam.map((entry, i) => ({ kind: "bot", id: entry.id, at: i + 1 })), unhideOnMessage: { people: true, bots: false } }));
  } catch {
    // a private window: nothing hidden
  }
}
// #4145 ?shapes=N: a sidebar of N bots, every one wearing a shape (each
// shape id in turn, the bots' colours in turn, a few at work), the scene the
// shape mascots' cost is measured on (scripts/capture/shape-mascots.mjs).
const shapeCount = Math.min(Number(params.get("shapes")) || 0, 80);
const SHAPE_COLORS = ["blue", "green", "orange", "pink", "teal", "purple", "red", "yellow"];
// one bot in five wears a premium shape skin
const SHAPE_SKIN_CYCLE = ["galaxy", "holo", "molten", "neon", "crystal", "circuit", "gold", "chrome"];
// ?material=fluffy|glass (with ?shapes=N): every bot wears that material, the
// pinned one a cat, the scene the sidebar mascots' sharpness, motion and cost
// are measured on (scripts/capture/sidebar-mascot-quality.mjs).
const shapeMaterial = ["fluffy", "glass"].includes(params.get("material") ?? "") ? params.get("material") : null;
// ?seats=N: how many small mascots live at once, for the measure that chose the page's number (shape-alive.ts)
if (params.get("seats")) setAliveSeats(Number(params.get("seats")));
// ?calm=1: no bot of the shapes team is at work (every mascot at rest), to tell the cost of the idle life from a state's
const calm = params.get("calm") === "1";
// ?motion=full|reduced: every bot of the shapes team with that Motion setting (the picker's gear), to see who takes a seat
const shapeMotion = ["full", "reduced"].includes(params.get("motion") ?? "") ? params.get("motion") : null;
// ?character=<id>, ?shape=<id> or ?picture=1 (with ?shapes=N): the whole team
// wears that one character, that one shape or an imported picture, instead of
// taking the shapes in turn. The scene the one mascot size rule is captured
// and measured on (scripts/capture/mascot-one-size.mjs, M-20261129-041).
const wornCharacter = MASCOT_CHARACTERS.includes((params.get("character") ?? "") as MascotCharacter) ? (params.get("character") as MascotCharacter) : null;
const wornShape = MASCOT_SHAPES.includes((params.get("shape") ?? "") as MascotShape) ? (params.get("shape") as MascotShape) : null;
const wornLook: MascotLook | null = wornCharacter
  ? ({ character: wornCharacter, ...(wornShape && wornCharacter === "shape" ? { shape: wornShape } : {}) } as MascotLook)
  : wornShape
    ? ({ character: "shape", shape: wornShape } as MascotLook)
    : null;
const wornPicture = params.get("picture") === "1";
// the bot's own picture, as the app stores one (the gallery answers the path,
// vite.gallery.config.ts)
const WORN_PICTURE = "/api/attachments/gallery-portrait.png";
const shaped = (entry: Bot, i: number): Bot => ({ ...entry, ...(calm ? { busy: false, unread: false } : {}), color: SHAPE_COLORS[i % SHAPE_COLORS.length]!, ...(wornPicture ? { avatarUrl: WORN_PICTURE, avatarCrop: "circle" } : {}), mascotLook: wornLook ?? ({ character: "shape", shape: shapeMaterial && i === 0 ? "cat" : MASCOT_SHAPES[i % MASCOT_SHAPES.length], ...(shapeMaterial ? { material: shapeMaterial } : {}), ...(shapeMotion ? { motion: shapeMotion } : {}), ...(i % 5 === 2 ? { skins: { shape: SHAPE_SKIN_CYCLE[Math.floor(i / 5) % SHAPE_SKIN_CYCLE.length] } } : {}) } as MascotLook) } as Bot);
const shapeTeam: Bot[] = shapeCount
  ? [
    ...team.map(shaped),
    ...Array.from({ length: Math.max(0, shapeCount - team.length) }, (_, i) =>
      shaped(bot(`shape-${i + 1}`, `Bot ${i + 1}`, { section: "Ops", busy: i % 7 === 3, title: fr ? "Opérations" : "Operations" }, fr ? "Rien de neuf." : "Nothing new.", 500 + i), team.length + i)),
  ]
  : [];
// #5349 ?states=1: a sidebar of bots wearing shapes, one in each of the
// engine's six states from its own live signals (at rest, a turn running,
// a step on screen, a card waiting, a failed step, an unread answer), then
// the look settings: a happy bot, white eyes, a flat and a deep body, and
// the Fluffy and Glass materials (scripts/capture/mascot-settings.mjs).
const stateTeam: Bot[] = params.get("states") === "1"
  ? ([
    ["rest", fr ? "Au repos" : "At rest", "circle", "blue", {}, {}],
    ["thinking", fr ? "Réfléchit" : "Thinking", "star", "orange", { busy: true, activity: "working" }, {}],
    ["working", fr ? "Travaille" : "Working", "cup", "green", { busy: true, activity: "working", messages: [{ id: "w1", role: "bot", kind: "activity", text: fr ? "Lit le dossier" : "Reading the file", tool: { name: "Read", ok: true }, createdAt: at } as unknown as Message] }, {}],
    ["waiting", fr ? "T'attend" : "Waiting for you", "ghost", "purple", { busy: true, activity: "waiting-on-you" }, {}],
    ["blocked", fr ? "Bloqué" : "Blocked", "hexagon", "red", { messages: [{ id: "f1", role: "bot", kind: "activity", text: fr ? "Étape en échec" : "Step failed", tool: { name: "Bash", ok: false }, createdAt: at } as unknown as Message] }, {}],
    ["done", fr ? "Terminé" : "Done", "cloud", "teal", { unread: true }, {}],
    ["happy", fr ? "Joyeuse" : "Happy", "squircle", "pink", {}, { mood: "happy" }],
    ["eyes", fr ? "Yeux blancs" : "White eyes", "drop", "purple", {}, { eyeColor: "#ffffff" }],
    ["flat", fr ? "Volume 0" : "Volume 0", "pumpkin", "orange", {}, { depth: 0 }],
    ["deep", fr ? "Volume 14" : "Volume 14", "pumpkin", "orange", {}, { depth: 14 }],
    ["fluffy", fr ? "Peluche" : "Fluffy", "cat", "yellow", {}, { material: "fluffy" }],
    ["glass", fr ? "Verre" : "Glass", "gem", "blue", {}, { material: "glass" }],
    ["fluffy-working", fr ? "Peluche au travail" : "Fluffy at work", "bunny", "green", { busy: true, activity: "working" }, { material: "fluffy" }],
  ] as [string, string, string, string, Partial<Bot>, Record<string, unknown>][]).map(([id, name, shape, color, extra, look], i) => ({
    ...bot(`state-${id}`, name, { section: "My team", title: "", ...extra }, fr ? "Rien de neuf." : "Nothing new.", 20 + i),
    ...(extra.messages ? { messages: extra.messages } : {}),
    // an unread answer is read from the bot's threads
    ...(extra.unread ? { tasks: [{ threadId: `t-state-${id}`, title: fr ? "Général" : "General", createdAt: at, updatedAt: at, unread: true }] } : {}),
    color,
    mascotLook: { character: "shape", shape, ...look },
  } as Bot))
  : [];
const tightCastKind = readTightCast(params);
const tightCast = tightCastKind ? tightListCast(tightCastKind, fr, at, bot) : null;
const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  selectedId: selectParam ?? tightCast?.selectedId ?? "atlas",
  config: { profile: { name: "Alex Gagnon" }, features: { skillAuthoring: true } } as AppState["config"],
  bots: tightCast ? tightCast.bots : stateTeam.length ? stateTeam : shapeCount ? shapeTeam : [...team, ...(scene ? moreBots(fr, at) : []), ...hiddenTeam],
  sections: tightCast ? tightCast.sections : scene || shapeCount ? ["My team", "Ops"] : ["My team"],
  // ?panel=1 opens the bot panel beside the chat, as App.tsx docks it (#2141).
  settingsOpen: params.get("panel") === "1" || Boolean(scene),
  // #3552: with ?limit= or ?blocked=, the bot's engine is the one the limit
  // (or the connect bar) names, so the picker's dot sits beside its name.
  instances: [params.get("limit") || params.get("blocked")
    ? { instanceId: "gallery", driverKind: "claudeAgent", displayName: "Claude", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Claude Opus" }] } } as unknown as InstanceInfo
    : { instanceId: "gallery", driverKind: "codex", displayName: "Gallery", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Gallery model" }] } } as unknown as InstanceInfo],
} as AppState;

function galleryReducer(state: AppState, action: Action): AppState {
  try {
    return reducer(state, action);
  } catch {
    return state;
  }
}

if (params.get("achievements") === "1") void loadAchievements();
const galleryCommands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

// &open=<view>: that view of My profile
const openView = params.get("open");
const openAction: Action | null = !openView || !isProfileViewName(openView) ? null : { type: "showProfile", view: openView };
const opened = openAction ? galleryReducer(start, openAction) : start;

function Gallery() {
  const [state, apply] = useReducer(galleryReducer, opened);
  const dispatch = useCallback((action: Action) => apply(action), []);
  // the commands are stable, as StoreProvider's are (useCallback): a fresh
  // one per state would refetch the bot panel's overview on every frame
  const value = useMemo(() => ({ state, dispatch, ...galleryCommands }), [state, dispatch]);
  // #3624: the server's frames of working bots, through the store's own fold
  const stream = useRef<SceneStream | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    if (scene !== "background" && scene !== "open") return;
    const feed = (frame: ServerFrame) => {
      const live = stream.current;
      if (!live) return;
      publishLiveFrame(frame);
      foldLiveFrame(frame, {
        rawDispatch: dispatch, dispatch, stateRef, clearStream: live.clear, flushDeltas: live.buffer.flush, deltaBuffer: live.buffer,
        withTaskWrites: (bot) => bot, botPatchQueue: { overlayFor: () => ({}), cancel: () => {} }, showThreadsRef: { current: false },
        refreshInstancesPeripheral: () => {},
      });
    };
    // let the window settle first, so the measure starts on a drawn page
    let stop = () => {};
    const start = setTimeout(() => {
      stop = startWorking(scene === "open" ? ["atlas"] : ["iris", "milo", "lina"], (botId) => stateRef.current.bots.find((entry) => entry.id === botId), feed);
    }, 1_000);
    return () => { clearTimeout(start); stop(); };
  }, [dispatch]);
  return (
    <SceneStreamRoot streamRef={stream}>
      <BotEditorStore value={value as never}>
        <Shell />
      </BotEditorStore>
    </SceneStreamRoot>
  );
}

/** App.tsx's shell: the row, the sidebar, the content frame. It reads the
 * store through selectors, as App does, so a store change renders only the
 * components that read what changed (#3624). */
const Shell = memo(function Shell() {
  return params.get("window") === "chat" ? <BotChatWindow botId={selectParam ?? "atlas"} /> : <ShellRow />;
});

function ShellRow() {
  const [drawerOpen, setDrawerOpen] = useState(params.get("drawer") === "1");
  const selected = useStoreSelector((current) => current.bots.find((entry) => entry.id === current.selectedId) ?? current.bots[1]!);
  const profileFrame = useStoreSelector((current) => isProfilePage(current.activeView));
  const settingsOpen = useStoreSelector((current) => current.settingsOpen);
  // ?tray=<state>: the question is Iris's, the command Milo's, the lost access Lina's
  useEffect(() => {
    if (inboxSceneAsked) startInboxScene([{ id: "iris", name: "Iris" }, { id: "milo", name: "Milo" }, { id: "lina", name: "Lina" }]);
  }, []);
  return (
    <div className="flex h-dvh flex-col" data-app-shell="">
      <InboxNoticesSource />
      <InboxTrayHost />
      <div className="app-shell-row relative flex min-h-0 flex-1">
        <AppSidebar drawerOpen={drawerOpen} onDrawerOpenChange={setDrawerOpen} composeOpen={false} onCompose={() => {}} />
        <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
          {profileFrame ? <MyProfileHost organization={false} onRoutinesBack={() => {}} onOpenRoom={() => {}} /> : <ChatView bot={selected} />}
        </div>
        {settingsOpen && <BotSettingsDialog bot={selected} />}
      </div>
    </div>
  );
}

/** The live text a turn streams, kept as StoreProvider's StreamRoot keeps it:
 * its own state, so a delta re-renders only the components that read it. */
interface SceneStream { buffer: ReturnType<typeof createStreamDeltaBuffer>; clear: (threadId: string) => void }
function SceneStreamRoot({ streamRef, children }: { streamRef: { current: SceneStream | null }; children: ReactNode }) {
  const [streaming, setStreaming] = useState<Record<string, string>>({});
  const buffer = useMemo(() => createStreamDeltaBuffer((entries) => setStreaming((prev) => {
    const next = { ...prev };
    for (const [threadId, delta] of entries) next[threadId] = (next[threadId] ?? "") + delta.text;
    return next;
  })), []);
  useEffect(() => () => buffer.dispose(), [buffer]);
  streamRef.current = {
    buffer,
    clear: (threadId) => {
      buffer.clear(threadId);
      setStreaming((prev) => (threadId in prev ? Object.fromEntries(Object.entries(prev).filter(([key]) => key !== threadId)) : prev));
    },
  };
  return <StreamingPreview streaming={streaming}>{children}</StreamingPreview>;
}

// The shell App.tsx actually runs: its Customize provider and the one shared
// context menu (M-20261129-029), so a right click on this bar behaves as it
// does in the app. Without them the gallery shows a bar with no mode.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <UiCustomizeProvider>
      <UiCustomizeChrome />
      <UiCustomizeContextMenu />
      <Gallery />
    </UiCustomizeProvider>
  </StrictMode>,
);
