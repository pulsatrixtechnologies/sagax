/** Isolated gallery for headless captures of a group two people made
 * together, each with a bot in it, drawn by the real room (GroupView): the
 * person asks their bot, the bot works on it (its Stop and its working line),
 * and the room holds the row a server before M-20261207-060 stored when its
 * runtime refused the bot's own turn ("error: Destination room includes
 * another person's bot"). That row is the runtime's, never the person's: it
 * is not drawn (shared/failure-dedup.ts). Answers /api itself with made-up
 * people and bots; nothing reaches a server. Not shipped in the app.
 * ?lang=fr|en&skin=<id>&case=working|answered
 * #10231 &recall=1: the room's transcript ends on the crossing chip the
 * server posts when the bot answers with something it recalled from a private
 * chat, its text the server's own recallCrossingLabel writes in the room's
 * person's language, and on the answer under it
 * (scripts/capture/untitled-recall-labels.mjs). */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { StoreProvider, useStore, type Bot, type Message } from "../state/store";
import { DesktopCapabilitiesProvider } from "../components/DesktopCapabilities";
import { GroupView } from "../components/GroupView";
import { failedTurnTool } from "../../shared/failed-turn";
import { recallCrossingLabel } from "../../server/recall/recall-disclosure";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "fr";
await loadLocale(lang);
const fr = lang === "fr";
const working = params.get("case") !== "answered";

const bot = (id: string, name: string, color: string, ownerUserId: string): Bot =>
  ({ id, threadId: `t-${id}`, name, title: "", description: "", notifications: true, color, unread: false, ownerUserId, modelSelection: { instanceId: "fake", model: "test" }, messages: [], tasks: [] }) as unknown as Bot;
// Alex's bot and Bea's bot, in the group Alex and Bea made together
const nimbus = bot("nimbus", "Nimbus", "blue", "pr_me");
const orion = bot("orion", "Orion", "orange", "pr_bea");
const at = Date.UTC(2026, 11, 7, 15, 0);
const from = { botId: "nimbus", name: "Nimbus", color: "blue" } as const;

const messages: Message[] = [
  { id: "u1", role: "user", kind: "text", at, text: fr ? "@Nimbus où en est le plan de lancement ?" : "@Nimbus where is the launch plan at?", sender: { name: "Alex", id: "pr_me" } },
  // what a server before M-20261207-060 stored when its runtime refused the bot's own turn
  { id: "e1", role: "bot", kind: "activity", at: at + 2_000, from, tool: failedTurnTool("Destination room includes another person's bot") },
  ...(working ? [] : [{ id: "r1", role: "bot", kind: "text", at: at + 40_000, from,
    text: fr ? "Le plan est à jour : la liste de vérification est prête, il reste la date de mise en ligne à confirmer avec Bea."
      : "The plan is up to date: the checklist is ready, and the go-live date is left to confirm with Bea." }]),
  // #10231 &recall=1: the chip as the server posts it (kind activity, the
  // crossing label as its tool name), then the answer the chip sits above
  ...(params.get("recall") === "1" ? [{ id: "c1", role: "bot", kind: "activity", at: at + 30_000, from,
    tool: { name: recallCrossingLabel("Nimbus", 2, fr ? "fr" : "en"), ok: true } },
  { id: "a1", role: "bot", kind: "text", at: at + 60_000, from,
    text: fr ? "Oui, la liste de vérification suit le plan convenu dans ma discussion privée avec Alex."
      : "Yes, the checklist follows the plan we settled in my private chat with Alex." }] : []),
] as Message[];

const group = {
  id: "launch", threadId: "t-launch", name: fr ? "Plan de lancement" : "Launch plan", bulletin: "", unread: false, createdAt: at,
  memberIds: ["nimbus", "orion"], humanIds: ["pr_me", "pr_bea"], ownerId: "pr_me", defaultResponder: { kind: "auto" },
  messages, tasks: [],
  ...(working ? { busyBotId: "nimbus", working: true, turnStartedAt: Date.now() - 13_000 } : {}),
};

const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const parsed = new URL(url, location.href);
  if (!parsed.pathname.startsWith("/api/")) return realFetch(input, init);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (parsed.pathname === "/api/bots") return json({ bots: [nimbus, orion], groups: [group], sections: [], computerControl: {} });
  if (parsed.pathname === "/api/org") return json({ org: { identity: { kind: "perspicax" }, name: "Example" }, link: { state: "ok" }, viewerRole: "member", settings: {} });
  if (parsed.pathname === "/api/org/directory") return json({ people: [
    { principalId: "pr_me", name: "Alex", login: "alex", role: "member", disabled: false },
    { principalId: "pr_bea", name: "Bea", login: "bea", role: "member", disabled: false },
  ], teams: [] });
  // &recall=1 needs Settings > Tool calls on for the room to draw the chip
  if (parsed.pathname === "/api/config") return json({ profile: { name: "Alex", email: "alex@example.test" }, viewer: { principalId: "pr_me", role: "member" },
    ...(params.get("recall") === "1" ? { features: { showToolCalls: true } } : {}) });
  return json({ error: "gallery" }, 404);
}) as typeof window.fetch;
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

function Room() {
  const { state, dispatch } = useStore();
  useEffect(() => {
    if (state.hydrated && state.selectedId !== "launch") dispatch({ type: "select", id: "launch" });
  }, [state.hydrated, state.selectedId, dispatch]);
  const room = state.groups.find((candidate) => candidate.id === "launch");
  return <div data-shot="room" className="flex h-dvh bg-app text-ink">{room && state.selectedId === "launch" ? <GroupView group={room} /> : null}</div>;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StoreProvider><DesktopCapabilitiesProvider><Room /></DesktopCapabilitiesProvider></StoreProvider>
  </StrictMode>,
);
