/** Isolated gallery for pasting an image into a room (issue #7048): the real
 * Composer, the viewer a colleague of the room, and its bot a bot she knows
 * only through the room. It pastes a made-up picture by itself and answers
 * /api/attachments here. Synthetic data only; nothing reaches a server.
 * Not shipped in the app.
 * ?lang=fr|en&skin=<id>&case=attached|refused */
import { StrictMode, useCallback, useEffect, useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";
import { Composer } from "../components/Composer";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Group, type InstanceInfo } from "../state/store";
import { botPublicProfile } from "../../shared/bot-public-profile";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");
const refused = params.get("case") === "refused";

/** A made-up picture, drawn here so no file is read. */
const picture = async (): Promise<File> => {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 200;
  const context = canvas.getContext("2d")!;
  const gradient = context.createLinearGradient(0, 0, 320, 200);
  gradient.addColorStop(0, "#3b6ea5");
  gradient.addColorStop(1, "#9cc3de");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 320, 200);
  context.fillStyle = "#f2c14e";
  context.beginPath();
  context.arc(250, 48, 26, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#2e5d3b";
  context.beginPath();
  context.moveTo(0, 200);
  context.lineTo(110, 84);
  context.lineTo(200, 200);
  context.closePath();
  context.fill();
  const blob = await new Promise<Blob>((done) => canvas.toBlob((made) => done(made ?? new Blob([], { type: "image/png" })), "image/png"));
  return new File([blob], "sketch.png", { type: "image/png" });
};

const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("/api/attachments")) {
    // the real chip shows the stored picture, so hand back its own bytes
    return new Response(JSON.stringify({ path: "/api/attachments/sketch.png", mime: "image/png", bytes: 204_800 }), {
      status: 200, headers: { "content-type": "application/json", "x-gallery-bytes": String((init?.body as Blob | undefined)?.size ?? 0) },
    });
  }
  return realFetch(input, init);
}) as typeof window.fetch;

/** The room's bot: an engine that opens pictures, or one that does not. */
const instances = [{
  instanceId: refused ? "plain" : "vision", displayName: "Fake", driverKind: "fake",
  snapshot: { state: "available" }, models: { default: "fake", options: [{ id: "fake", label: "Fake" }] },
  capabilities: { images: !refused },
} as unknown as InstanceInfo];

/** A colleague's view of the room: its bot is someone else's, so the room
 * shows it by its public profile only (groupMemberBots, #7048). */
const scout = { ...botPublicProfile({ id: "scout", name: "Scout", color: "teal", avatarUrl: null }),
  threadId: "", description: "", title: "Assistant", notifications: false, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "vision", model: "fake" }, ownerUserId: "pr_ana", publicProfile: true as const } as unknown as Bot;

const room = {
  id: "launch", threadId: "t-launch", name: "Lancement", bulletin: "", unread: false, createdAt: Date.UTC(2026, 11, 7),
  memberIds: ["scout"], humanIds: ["pr_me", "pr_ana"], ownerId: "pr_ana",
  defaultResponder: { kind: "member", botId: "scout" },
  memberProfiles: [botPublicProfile({ id: "scout", name: "Scout", color: "teal", avatarUrl: null })],
  // #7048: the server sends only whether the bot's engine opens pictures,
  // never the engine id; a colleague pastes on that boolean alone.
  memberImageSupport: { scout: !refused },
  messages: [], tasks: [],
} as unknown as Group;

const start: AppState = {
  ...initialState,
  connected: true,
  selectedId: "launch",
  bots: [],
  groups: [room],
  instances,
  config: {
    features: {},
    profile: { name: "Alex", email: "alex@example.test" },
    onboarding: { completedAt: 1, launchMode: "solo" },
    viewer: { canCreateBots: true, botsReadOnly: false, operator: false, role: "member", principalId: "pr_me" },
  } as unknown as AppState["config"],
};

function Gallery() {
  const [state, apply] = useReducer(reducer, start);
  const [, setTick] = useReducer((count: number) => count + 1, 0);
  const dispatch = useCallback((action: Action) => { apply(action); setTick(); }, []);
  const value = useMemo(() => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [state, dispatch]);
  // The reason line a room draws over its composer (GroupView), so a refused
  // paste reads where the person sees it.
  const banner = state.error
    ? (
      <div role="alert" className="mb-2 rounded-lg border border-danger/40 bg-panel px-3 py-2 text-[13px] text-ink">
        <p>{state.error}</p>
      </div>
    )
    : null;
  useEffect(() => {
    const timer = setTimeout(() => {
      const input = document.querySelector<HTMLTextAreaElement>("textarea");
      if (!input) return;
      const transfer = new DataTransfer();
      void picture().then((file) => {
        transfer.items.add(file);
        // add the file BEFORE building the event, then make sure the event
        // carries the data: some Chromium builds give ClipboardEvent an empty
        // clipboardData of their own when one is passed in.
        const event = new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true });
        if (!event.clipboardData || event.clipboardData.items.length === 0) {
          Object.defineProperty(event, "clipboardData", { value: transfer });
        }
        input.focus();
        input.dispatchEvent(event);
      });
    }, 400);
    return () => clearTimeout(timer);
  }, []);
  return (
    <BotEditorStore value={value as never}>
      <div data-gallery-room-paste="" className="flex h-dvh flex-col justify-end bg-app p-6">
        <div className="mx-auto w-[760px]">
          {banner}
          <Composer group={room} members={[scout]} />
        </div>
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode><Gallery /></StrictMode>,
);