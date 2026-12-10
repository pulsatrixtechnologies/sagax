// The document form card (shared/widget-document-form.ts) in its real states,
// drawn by the real chat widget with a synthetic purchase request. The gallery
// answers the card's own POSTs in memory: a correction is kept, Create settles
// the card. ?state=reading|corrected|choose|creating|created|failed|refused|text shows one.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { WidgetMessage } from "../components/widget/WidgetMessage";
import { loadLocale } from "../lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type Message, type useStore } from "../state/store";
import { documentFormRoot, documentFormText, type DocumentFormField, type DocumentFormResult } from "../../shared/widget-document-form";
import type { WidgetPayload } from "../../shared/widget";
import "../styles.css";

const params = new URLSearchParams(location.search);
const lang = params.get("lang") === "fr" ? "fr" : "en";
const skin = params.get("skin") as SkinId;
applySkin(SKIN_IDS.includes(skin) ? skin : "graphite");
await loadLocale(lang);
document.documentElement.lang = lang;
const fr = lang === "fr";

const target = fr
  ? { tool: "create_purchase_request", what: "une demande d’achat", where: "le système des achats" }
  : { tool: "create_purchase_request", what: "a purchase request", where: "the purchasing system" };
const labels = fr
  ? { create: "Créer", discard: "Abandonner", target: `Créer ajoute : ${target.what} · Dans : ${target.where}` }
  : { create: "Create", discard: "Discard", target: `Create adds: ${target.what} · In: ${target.where}` };
const categories = fr
  ? [{ label: "Fournitures de bureau", value: "supplies" }, { label: "Mobilier", value: "furniture" }]
  : [{ label: "Office supplies", value: "supplies" }, { label: "Furniture", value: "furniture" }];
const fields = (over: Partial<Record<string, Partial<DocumentFormField>>> = {}): DocumentFormField[] => [
  { name: "vendor", label: fr ? "Fournisseur" : "Vendor", value: "Northwind Books", source: { page: "1", passage: fr ? "Fournisseur : Northwind Books" : "Vendor: Northwind Books" } },
  { name: "reference", label: fr ? "Numéro de commande" : "Order number", value: "PO-2207", source: { page: "1", passage: "PO-2207" } },
  { name: "total", label: fr ? "Total ($)" : "Total ($)", value: "135.50", source: { page: "3", passage: fr ? "Total à payer 135,50 $" : "Amount due $135.50" } },
  { name: "category", label: fr ? "Catégorie" : "Category", value: "", choices: categories, source: { page: "2" } },
].map((field) => ({ ...field, ...over[field.name] }) as DocumentFormField);

const result: Record<string, DocumentFormResult> = {
  created: { state: "created", label: "PR-1042", url: "https://example.test/purchase-requests/1042" },
  failed: { state: "failed", error: fr ? "Le fournisseur n’est pas dans la liste approuvée." : "The vendor is not on the approved list." },
  // the turn that carried Create ended on a refused approval (server/widgets/document-form.ts)
  refused: { state: "failed", error: fr ? "Refusé par une règle d’approbation." : "Refused by an approval rule." },
};

function row(id: string, state: string): Message {
  const title = fr ? "Demande d’achat" : "Purchase request";
  const document = fr ? "demande-achat.docx" : "purchase-request.docx";
  const reading = state === "reading";
  const list = fields({
    ...(state === "corrected" ? { total: { value: "142.00", corrected: true } } : {}),
    ...(["creating", "created", "failed", "refused"].includes(state) ? { category: { value: "supplies" } } : {}),
    ...(reading ? { total: { value: "", source: undefined } } : {}),
  }).filter((field) => !(reading && field.name === "category"));
  const made = documentFormRoot({ title, document, pages: { read: reading ? 1 : 3, total: 3 } }, list, target, labels, fr);
  if (!made.ok) throw new Error(made.error);
  const outcome = state === "created" || state === "failed" || state === "refused" ? result[state] : undefined;
  const settled = state === "creating" || state === "created"
    ? { ref: "confirm", label: labels.create, tone: "confirm" as const, at: 1 } : undefined;
  const widget: WidgetPayload = { v: 1, root: made.value, documentForm: { corrections: {}, ...(outcome ? { result: outcome } : {}) }, ...(settled ? { settled } : {}) };
  return { id, role: "bot", kind: "widget", at: 1, text: documentFormText(title, { document, fields: list, result: outcome }, undefined, labels.target), widget };
}

const STATES = ["reading", "corrected", "choose", "creating", "created", "failed", "refused"] as const;
const rowFor = (state: string) => row(`gallery-${state}`, state === "choose" ? "ready" : state);

// The gallery answers the card's POSTs in memory, with no running bot.
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  if (url.pathname === "/api/bots/gallery/messages" && init?.method === "POST") {
    const press = JSON.parse(String(init.body)).widgetAction;
    if (press?.ref === "correct") return Response.json({ ok: true, threadId: "gallery" });
    return Response.json({ ok: true, threadId: "gallery" }, { status: 202 });
  }
  return realFetch(input, init);
};
const store = { state: { bots: [] }, dispatch: () => {}, flushBotPatches: async () => null } as unknown as ReturnType<typeof useStore>;

function Gallery() {
  const only = params.get("state");
  const [text] = useState(only === "text");
  const shown = only && only !== "text" ? [only] : text ? [] : [...STATES];
  return (
    <BotEditorStore value={store}>
      <div className="min-h-screen bg-app px-4 py-8 text-ink">
        <div className="mx-auto max-w-[622px] space-y-6 p-3">
          {text && <div data-gallery-state="text" className="chat-text w-fit max-w-[min(42rem,78%)] whitespace-pre-wrap rounded-2xl bg-card px-4 py-2.5 text-[15px] leading-relaxed text-ink">{rowFor("created").text}</div>}
          {shown.map((state) => (
            <div key={state} data-gallery-state={state}>
              <p className="mb-1.5 text-[12px] uppercase tracking-wide text-ink-tertiary">{state}</p>
              <WidgetMessage botId="gallery" threadId="gallery" message={rowFor(state)} />
            </div>
          ))}
        </div>
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<Gallery />);
