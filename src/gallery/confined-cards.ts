/** The cards a turn from an email or a phone message draws (#10796), for
 * interface-layouts.tsx: `&card=person-message|person-message-names|short-message|page-source|page-delete`
 * (person-message-names: a very long recipient, for `&name=long`).
 * What the server writes on them: its sentence is in the person's language when
 * it knows it, in English otherwise, as here. Every name is synthetic. */
import type { Message } from "../state/store";

const LONG = {
  fr: `Bonjour Ada,\n\n${"Le colis est arrivé à la porte bleue ce matin et il attend une signature. ".repeat(20)}\n\nMerci de passer avant midi.`,
  en: `Hello Ada,\n\n${"The parcel reached the blue door this morning and is waiting for a signature. ".repeat(20)}\n\nPlease come before noon.`,
};
const HANDLED = "While it handled an email or a phone message it received, Atlas asks to";

export function confinedCard(name: string, fr: boolean): Record<string, unknown> | undefined {
  const text = name === "short-message" ? (fr ? "Le colis est arrivé." : "The parcel arrived.") : fr ? LONG.fr : LONG.en;
  const title = fr ? "Suivi des colis" : "Parcel tracking";
  const source = { kind: "tool", tool: "warehouse_desk__list_parcels", args: { scope: "all", limit: 500, include_archived: true, on_missing: "delete" } };
  const names = name === "person-message-names";
  const user = names ? "Maximiliane Alexandra Berengere-Constantinopoulos de la Vallee-Fontainebleau" : "Ada Berger";
  const cases: Record<string, { tool: string; kind: string; subtitle: string; input: Record<string, unknown> }> = {
    "person-message": { tool: "message_user", kind: "person-message", subtitle: `${HANDLED} write this to a person of your organization: “${user}: ${text.slice(0, 590)}…”`, input: { user, text } },
    "page-source": { tool: "update_artifact", kind: "page-source", subtitle: `${HANDLED} set what a page refreshes itself with: “${title}: ${JSON.stringify(source)} · 900 s”`, input: { page_id: "pg-parcels", title, source, interval_seconds: 900 } },
    "page-delete": { tool: "delete_page", kind: "page-delete", subtitle: `${HANDLED} delete this page: “${title}”`, input: { page_id: "pg-parcels", title } },
  };
  const card = cases[name === "short-message" || names ? "person-message" : name];
  return card && {
    title: "Your yes is needed", subtitle: card.subtitle, options: ["Allow", "Deny"], requestId: `req-${name}`,
    tool: card.tool, toolInput: JSON.stringify(card.input), confinedRequest: { kind: card.kind }, noHold: true,
    // the three yeses of a request that came by email: once, this request, this tool
    ownerRule: { tool: `confined:${card.tool}`, scope: { call: "c0", source: "email" }, description: card.subtitle, from: "unproven" },
    ownerRuleTool: { tool: `confined:${card.tool}`, scope: { call: "*", source: "email" }, description: card.subtitle, from: "unproven" },
  };
}

/** The card at the end of a conversation long enough to scroll. */
export function confinedRows(name: string, fr: boolean, parentId: string, at: number): Message[] {
  const card = confinedCard(name, fr);
  if (!card) return [];
  const rows = Array.from({ length: 12 }, (_, i) => ({
    id: `cc${i}`, role: i % 2 ? "bot" : "user", kind: "text", at: at + i * 60_000, parentId: i ? `cc${i - 1}` : parentId,
    text: i % 2 ? (fr ? `Le billet ${40 + i} est fermé.` : `Ticket ${40 + i} is closed.`) : (fr ? `Et le billet ${41 + i} ?` : `And ticket ${41 + i}?`),
  }));
  return [...rows, { id: `card-${name}`, role: "bot", kind: "options", at: at + 13 * 60_000, text: "", parentId: "cc11", card }] as unknown as Message[];
}
