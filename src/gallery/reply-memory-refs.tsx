/** Headless gallery of the Memory records a reply used (#8324): the chips
 * under the reply they belong to, and the record panel a click opens.
 * ?skin=&lang=en|fr&viewer=owner|other
 */
import { useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";
import { ChatView } from "../components/ChatView";
import { MemoryRecordPanel } from "../components/memory-record/MemoryRecordPanel";
import { loadLocale } from "../lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type AppState, type Bot, type InstanceInfo, type Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skin = params.get("skin") as SkinId;
const lang = params.get("lang") === "fr" ? "fr" : "en";
const fr = lang === "fr";
applySkin(SKIN_IDS.includes(skin) ? skin : "pulsatrix");
document.documentElement.lang = lang;
document.documentElement.dataset.reducedMotion = "true";
await loadLocale(lang);

const record = {
  id: "companies/acme-furniture",
  kind: "company",
  title: "Acme Furniture",
  facts: (fr
    ? [["a1", "Ada Example approuve les achats"], ["b2", "Renouvellement le 15 janvier"], ["c3", "Préfère une facture par trimestre"]]
    : [["a1", "Ada Example approves purchases"], ["b2", "Renewal on January 15"], ["c3", "Prefers one invoice per quarter"]]
  ).map(([mark, text]) => ({ mark, date: "2026-11-28", source: "email", text, struck: false, sources: [] })),
};

const now = Date.now();
const messages: Message[] = [
  { id: "ask", role: "user", kind: "text", at: now - 9_000, parentId: null,
    text: fr ? "Le renouvellement d'Acme Furniture, c'est quand, et qui approuve?" : "When is the Acme Furniture renewal, and who approves it?" },
  { id: "answer", role: "bot", kind: "text", at: now - 8_000, parentId: "ask", turnId: "turn-1", turnTerminal: true, turnSucceeded: true,
    memoryLean: [
      { id: record.id, title: record.title, facts: [{ mark: "b2", date: "2026-11-28", text: record.facts[1]!.text }] },
      { id: "people/ada-example", title: "Ada Example", facts: [{ mark: "d4", date: "2026-12-02", text: "Approves purchases" }] },
    ],
    text: fr
      ? "Le renouvellement d'Acme Furniture est le **15 janvier**. C'est Ada Example qui approuve les achats."
      : "The Acme Furniture renewal is on **January 15**. Ada Example approves purchases." },
  { id: "ask-2", role: "user", kind: "text", at: now - 2_000, parentId: "answer",
    text: fr ? "Autre chose : où est le thème sombre?" : "Something else: where is the dark theme?" },
  { id: "answer-2", role: "bot", kind: "text", at: now, parentId: "ask-2", turnId: "turn-2", turnTerminal: true, turnSucceeded: true,
    text: fr ? "Dans Réglages > Apparence, choisis Sombre." : "In Settings > Appearance, choose Dark." },
];
const other = params.get("viewer") === "other";
const owner: Bot = {
  id: "nimbus", name: "Nimbus", title: fr ? "Répartition" : "Dispatch", description: "", color: "blue",
  threadId: "nimbus-chat", notifications: true, unread: false, messages, activeLeafId: "answer-2", busy: false,
  modelSelection: { instanceId: "gallery", model: "demo" },
  ...(other ? { ownerUserId: "pr_wren" } : {}),
};
const engine = {
  instanceId: "gallery", driverKind: "codex", displayName: "Demo",
  snapshot: { state: "available" }, models: { options: [{ id: "demo", label: "Demo" }] },
} as unknown as InstanceInfo;
const start: AppState = {
  ...initialState, connected: true, bots: [owner], selectedId: owner.id, instances: [engine],
  ...(other ? { config: { viewer: { principalId: "pr_ada", role: "member" } } as AppState["config"] } : {}),
};
const fetchPage = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (url.pathname === "/api/me/memory-records/record") return Promise.resolve(Response.json({ record }));
  return url.pathname.startsWith("/api/") ? Promise.resolve(Response.json({})) : fetchPage(input, init);
};

function Gallery() {
  const [state, dispatch] = useReducer(reducer, start);
  const value = useMemo(() => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [state]);
  return (
    <BotEditorStore value={value as never}>
      <main className="flex h-dvh w-full overflow-hidden bg-app" data-gallery-ready="1">
        <ChatView bot={state.bots[0]!} />
        {state.memoryRecordId && <MemoryRecordPanel key={`record:${state.memoryRecordId}:${state.memoryRecordMark ?? ""}`} recordId={state.memoryRecordId} factMark={state.memoryRecordMark} />}
      </main>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<Gallery />);
