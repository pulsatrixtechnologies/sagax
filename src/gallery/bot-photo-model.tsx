/** Isolated gallery for Bot > Model with its "Photo model" row: the real
 * ModelSection and the real model menu on synthetic engines, and the one
 * line a conversation shows when the photo model answered a turn. No server.
 * Every name is synthetic. Not shipped.
 * ?case=same (default): no photo model, the bot's own model answers
 * ?case=chosen: a model of the person's computer answers the photos
 * ?case=unavailable: the chosen model's computer is closed
 * ?case=none: no connected provider reads images
 * ?room=1: room above the card, for a capture of the model menu open on the row
 * ?skin=<id>&lang=<code> */
import { StrictMode, useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";
import { ModelSection } from "../components/bot-settings/ModelSection";
import { statusActivity } from "../lib/activity-runs";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type AppState, type Bot, type InstanceInfo, type Message } from "../state/store";
import { LOCAL_HOSTS } from "../../shared/local-model-hosts";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");
const view = params.get("case") ?? "same";

const engine = (instanceId: string, displayName: string, driverKind: string, images: boolean, models: Array<[string, string, boolean?, boolean?]>, state = "available"): InstanceInfo => ({
  instanceId, displayName, driverKind, access: "api", cliDefault: instanceId,
  snapshot: { state, authenticated: true },
  capabilities: { images, effortLevels: [] },
  models: { default: models[0]![0], options: models.map(([id, label, local, reads]) => ({ id, label, contextWindow: 128_000, ...(local ? { local: true } : {}), ...(reads === undefined ? {} : { images: reads }) })) },
} as unknown as InstanceInfo);

const LOCAL_HOST = LOCAL_HOSTS.find((host) => host.id === "llamaserver")!.id;
const writer = engine("writer", "Nimbus", "openaiCompat", false, [["nimbus-large", "Nimbus Large"], ["nimbus-small", "Nimbus Small"]]);
// an engine that also runs the models of the person's computer (`host::model` rows)
const computer = engine("computer", "Studio", "piAgent", true, [["studio-cloud", "Studio Cloud"], [`${LOCAL_HOST}::acme-vision`, "Acme Vision", true, true], [`${LOCAL_HOST}::acme-text`, "Acme Text", true, false]], view === "unavailable" ? "unavailable" : "available");
const cloud = engine("cloud", "Orbit", "openaiCompat", true, [["orbit-eye", "Orbit Eye"]]);
const instances = view === "none" ? [writer] : [writer, computer, cloud];
const photo = view === "chosen" || view === "unavailable" ? { instanceId: "computer", model: `${LOCAL_HOST}::acme-vision` } : undefined;

const bot = {
  id: "bot-1", name: "Ada", title: "", description: "", notifications: true, color: "green", unread: false, busy: false,
  threadId: "t1", messages: [], tasks: [], modelSelection: { instanceId: "writer", model: "nimbus-large" },
  ...(photo ? { imageModelSelection: photo } : {}),
} as unknown as Bot;

/** The row a conversation shows when the photo model answered a message. */
const line = statusActivity({
  id: "m1", at: 0, role: "bot", kind: "activity", text: "",
  tool: { name: "notice: Photos: Acme Vision on Studio answered this message.", ok: true },
  autoModel: { instanceId: "computer", model: "acme-vision", engineLabel: "Studio", modelLabel: "Acme Vision", role: "orchestration", tier: "vision", taskClass: "vision", reason: "photos", fromEngineLabel: "Nimbus", at: 0 },
} as unknown as Message);

function Gallery() {
  const [current, apply] = useReducer((state: AppState, action: Parameters<typeof reducer>[1]) => { try { return reducer(state, action); } catch { return state; } }, {
    ...initialState, connected: true, instances, bots: [bot],
  });
  const value = useMemo(() => ({ state: current, dispatch: apply, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [current]);
  const shown = current.bots.find((each) => each.id === bot.id) ?? bot;
  return (
    <BotEditorStore value={value as never}>
      <aside data-gallery-panel="" className="min-h-[520px] w-[460px] border-r border-hairline/40 bg-panel px-4 pb-6 pt-4 text-ink" style={params.get("room") ? { paddingTop: 440 } : undefined}>
        <ModelSection bot={shown} />
        {photo && view === "chosen" && line && (
          <p data-gallery-chat-line="" className="mt-6 px-1 text-[12px] leading-4 text-ink-secondary">{line.text}</p>
        )}
      </aside>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
