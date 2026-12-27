/** Isolated gallery for headless captures of the refused answers of #10169,
 * on the real cards, the app's own reducer and send effects, and a server
 * that refuses every answer. Synthetic data only; not shipped in the app.
 * ?lang=fr|en&skin=<id>&case=vault|meeting|purchase|overload&width=390|1440 */
import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { FailedTurnRow } from "../components/ChatView.tsx-parts/ErrorRows";
import { MeetingCard } from "../components/MeetingCard";
import { OutboundCard } from "../components/OutboundCard";
import { ConfirmProvider } from "../components/ConfirmProvider";
import { VaultRequestCard } from "../components/VaultRequestCard";
import { loadLocale } from "../lib/i18n";
import { readableError } from "../lib/plain-error";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { dispatchSendEffects } from "../state/store/dispatch-send";
import type { DispatchEnv } from "../state/store/dispatch-types";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Message, type useStore } from "../state/store";
import { failedTurnTool } from "../../shared/failed-turn";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "fr";
const fr = lang === "fr";
await loadLocale(lang);
const which = params.get("case") ?? "vault";
const width = Number(params.get("width") ?? 1440);

// the server's own refusals, as its routes word them
const refusals: Record<string, [number, Record<string, string>]> = {
  dismiss: [403, { error: "Your vault opens on a device paired with your server, or in the Sagax desktop app. Open your server's address on your device and pair it with a code from your server.", code: "not_paired" }],
  respond: [403, { error: "The meeting notetaker is off. Turn it on in Settings > Developer > Experimental.", code: "meetings_disabled" }],
  answer: [409, { error: "This purchase was already answered.", code: "not_pending" }],
};
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/")) return realFetch(input, init);
  const refused = refusals[url.split("/").pop() ?? ""];
  const [status, body] = refused ?? [200, { items: [], available: false }];
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
};

const from = { botId: "bot-orla", name: "Orla", color: "violet" };
const meeting = {
  id: "m-meet", role: "bot", kind: "options", at: 1, text: "", from,
  card: { title: "", subtitle: "", options: [], requestId: "req-meet", tool: "join_meeting",
    meetingRequest: { requestId: "req-meet", botId: "bot-orla", threadId: "thread-main", provider: "google-meet", url: "https://meet.example/abc-defg-hij", code: "abc-defg-hij", displayName: "Orla", reason: fr ? "Pour prendre des notes de la rencontre." : "To take notes at the meeting.", supported: true, status: "pending" } },
} as unknown as Message;
const bot = { id: "bot-orla", name: "Orla", color: "violet", threadId: "thread-main", messages: [meeting], tasks: [] } as unknown as Bot;
const vault = { id: "m-vault", role: "bot", kind: "secret", at: 1, text: "", from,
  secret: { target: "vault-login", label: "example.test", requestKey: "k", vault: { domain: "example.test", principalId: "person" } } } as unknown as Message;
const purchase = { id: "m-buy", role: "bot", kind: "outbound", at: 1, text: "", from,
  outbound: { kind: "purchase", id: "pay_0000000000000003", botName: "Orla", status: "pending", merchant: fr ? "Boutique Exemple" : "Example Store", amount: "45.20", currency: "CAD", cardLabel: "visa •••• 4242", items: [{ name: fr ? "Câble USB-C" : "USB-C cable", quantity: 2, price: "10.00" }] } } as unknown as Message;

function Gallery() {
  const [state, setState] = useState<AppState>(() => ({ ...initialState, bots: [bot] }));
  const [banner, setBanner] = useState("");
  const current = useRef(state);
  current.current = state;
  const apply = (action: Action) => setState((previous) => (current.current = reducer(previous, action)));
  const dispatch = (action: Action) => {
    const held = current.current.bots[0]!;
    const env = {
      rawDispatch: apply,
      stateRef: current,
      showError: (error: unknown) => setBanner(readableError(error)),
      cardTarget: (target: { messageId: string }) => ({ host: held, card: held.messages.find((row) => row.id === target.messageId)?.card, inRoom: false }),
      waitForExecutionSettings: async () => {},
      executionBotsBeforeAction: [],
      dispatch: apply,
    } as unknown as DispatchEnv;
    apply(action);
    dispatchSendEffects(action, env);
  };
  const store = { state, dispatch, flushBotPatches: async () => null } as unknown as ReturnType<typeof useStore>;
  const narrow = width < 600;
  const live = state.bots[0]!.messages.find((row) => row.id === "m-meet") ?? meeting;
  return (
    <ConfirmProvider>
      <BotEditorStore value={store}>
        <div data-shot="chat" className="flex flex-col gap-3 bg-canvas text-ink" style={{ width, minHeight: narrow ? 560 : 480 }}>
          {banner && <div data-banner="" role="alert" className="border-b border-hairline bg-card px-4 py-2 text-[12.5px] text-danger">{banner}</div>}
          <div className={`mx-auto flex w-full flex-1 flex-col justify-end gap-3 pb-4 ${narrow ? "px-3" : "max-w-[760px] px-6"}`}>
            {which === "vault" && <VaultRequestCard botId="bot-orla" threadId="thread-main" message={vault} />}
            {which === "meeting" && <MeetingCard botId="bot-orla" botName="Orla" threadId="thread-main" message={live} />}
            {which === "purchase" && <OutboundCard message={purchase} />}
            {which === "overload" && <FailedTurnRow engine={undefined} tool={failedTurnTool('Claude is overloaded right now (HTTP 529; Claude says: "Overloaded"). This is usually temporary, so try again in a few minutes.')} onRetry={() => {}} />}
          </div>
        </div>
      </BotEditorStore>
    </ConfirmProvider>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
