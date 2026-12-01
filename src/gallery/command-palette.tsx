/** Isolated gallery for headless screenshots of the ⌘K command palette
 * (CommandPalette.tsx). Synthetic bots, rooms and a people DM only.
 * Not shipped in the app. ?skin=<id>&lang=en|fr&query=<text>
 * scripts/capture/command-palette.mjs shoots dark and light. */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { CommandPalette, openCommandPalette } from "../components/CommandPalette";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { StoreProvider, useStore, type Bot, type Group } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");

// Desktop shell: settings shortcuts and Updates appear.
((window as { ogb?: Record<string, unknown> }).ogb ??= {});

const scout = {
  id: "bot-scout",
  threadId: "t-scout",
  name: "Scout",
  title: "Support lead",
  description: "",
  color: "green",
  notifications: true,
  unread: false,
  messages: [],
} as unknown as Bot;
const moss = {
  id: "bot-moss",
  threadId: "t-moss",
  name: "Moss",
  title: "Ops",
  description: "",
  color: "teal",
  notifications: true,
  unread: false,
  messages: [],
} as unknown as Bot;
const piper = {
  id: "bot-piper",
  threadId: "t-piper",
  name: "Piper",
  title: "",
  description: "",
  color: "violet",
  notifications: true,
  unread: false,
  messages: [],
} as unknown as Bot;

const launchRoom = {
  id: "room-launch",
  threadId: "t-launch",
  name: "Launch room",
  memberIds: ["bot-scout", "bot-moss"],
  humanIds: ["pr_demo"],
  messages: [],
  unread: false,
  createdAt: Date.UTC(2026, 10, 1),
  bulletin: "",
} as unknown as Group;

const peopleDm = {
  id: "dm-ada",
  threadId: "t-dm-ada",
  name: "Ada Ortega",
  memberIds: [],
  humanIds: ["pr_demo", "pr_ada"],
  peopleDm: true,
  messages: [],
  unread: false,
  createdAt: Date.UTC(2026, 10, 2),
  bulletin: "",
} as unknown as Group;

const seedHit = {
  name: "Scout",
  threadId: "t-scout",
  messageId: "m-hello",
  snippet: "hello from the gallery message hit",
  matchStart: 0,
  matchLength: 5,
  task: "Support",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.startsWith("/api/")) return realFetch(input, init);
  if (url.pathname === "/api/search") {
    // ?hit=1 on the gallery page asks for a seeded transcript hit.
    return json({ hits: params.get("hit") === "1" ? [seedHit] : [] });
  }
  if (url.pathname === "/api/artifacts") return json({ artifacts: [] });
  if (url.pathname === "/api/artifacts/watch") return json({ ok: true });
  if (url.pathname === "/api/bots") {
    return json({ bots: [scout, moss, piper], groups: [launchRoom, peopleDm], sections: [], computerControl: {} });
  }
  return json({ error: "not in this gallery" }, 404);
}) as typeof window.fetch;

function OpenPalette() {
  const { dispatch, state } = useStore();
  useEffect(() => {
    dispatch({
      type: "hydrate",
      bots: [scout, moss, piper],
      groups: [launchRoom, peopleDm],
      sections: [],
      computerControl: {},
    } as never);
    dispatch({
      type: "configStatus",
      config: { viewer: { canCreateBots: true, actorId: "pr_demo" } },
    } as never);
    // Select Scout so the "Current Bot" settings row appears.
    dispatch({ type: "select", id: "bot-scout" } as never);
  }, [dispatch]);

  useEffect(() => {
    if (!state.hydrated && state.bots.length === 0) return;
    // Seed a couple of recents so the Recent section shows (bot + action).
    try {
      localStorage.setItem("sagax.palette.recent.v1", JSON.stringify(["bot:bot-moss", "cmd:newConversation"]));
    } catch { /* private window */ }
    const query = params.get("query") ?? "";
    openCommandPalette();
    if (query) {
      // Fill after the palette mounts and clears its field.
      const timer = window.setTimeout(() => {
        const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
        if (!input) return;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(input, query);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }, 80);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [state.bots.length, state.hydrated]);

  return null;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StoreProvider>
      <div className="flex h-screen bg-app text-ink" data-gallery-command-palette="">
        <OpenPalette />
        <CommandPalette />
      </div>
    </StoreProvider>
  </StrictMode>,
);
