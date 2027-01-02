/** Gallery of the interface layouts (src/lib/interface-layout.ts, lot G of
 * M-20261217-036): the four windows Sagax can wear and their welcomes, drawn
 * with the app's own components (AppSidebar, LayoutFrame, ChatView) on a
 * synthetic store, exactly as src/gallery/app-shell-sidebar.tsx does. Not
 * shipped in the app. A layout whose pieces have not landed on this branch
 * simply draws what is there: nothing here fills a missing slot.
 * Captured by scripts/capture/interface-layouts.mjs. Every name is synthetic.
 *
 * ?layout=sagax|claude|grok|dots (default sagax)
 * &screen=chat|home (chat: one page in the conversation; home: the selected
 * bot and the Primary Bot hold no message, so the layout's welcome is drawn)
 * &lang=fr|en (default fr)
 * &sheet=shortcuts (the keyboard shortcuts sheet, open over the window; it closes as in the app)
 * &skin=<id> (daylight for light, pulsatrix for dark, as the capture script sends)
 * &color=<a bot colour> (the selected bot's colour; default pink)
 * &card=reach|reach-call|reach-file (what an email's run asks at Full access)
 * &card=question (a question card closes the conversation, #8695)
 * &card=routine (a routine card confirmed only once it was read whole; &routine=short|long|<number of steps>)
 * &words=1 (with &card=routine or &card=approval: the card's yes covers its words, wire.ts `wholeText`, &routine= steps
 * long; every answer is kept on window.__answers; &facts=<n> gives the approval card n more lines of detail between its
 * words and its answers; &rule=1 lets the routine card offer "Always allow", and once allowed it is drawn as its schedule)
 * &late=1 (with &card=approval: the card is left out at first and comes when a test calls window.__bringCard(), as a
 * card that comes while something lies over the page)
 * &reply=long (the last answer is several paragraphs, a list and a line of code)
 * &card=person-message|person-message-names|short-message|page-source|page-delete (what an email's turn asks, confined-cards.ts)
 * &responseFont=serif (the response font of #8704, stamped for this page only)
 * &customize=1 (open Customize mode on load) &name=short|long (the
 * conversation's name: short, the default medium, or very long, #9989)
 * &set=<name> (a set of charts, diagrams or cards of src/gallery/phone-cards-scene.ts instead of the usual rows)
 * &page=closed (no page beside the conversation in Claude's layout)
 * &posted=1 (a post webhook's message)
 * &thread=long (a dozen long exchanges, an older answer pinned, and a last message that quotes another, #11475)
 * &widgets=<case> (the chat widgets of #10171 and #10172, chat-widget-cases.ts)
 * &tools=1 (players, a diagram, a wide table and suggestions, each under its
 * own message, #10166 and #10177; the media addresses are made up) */
import { useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { AppSidebar } from "../components/AppSidebar";
import { ChatView } from "../components/ChatView";
import { KeyboardShortcutsModal } from "../components/KeyboardShortcutsModal";
import { LayoutFrame } from "../App.tsx-parts/LayoutFrame";
import { UiCustomizeChrome, UiCustomizeContextMenu, UiCustomizeProvider, useUiCustomize } from "../components/ui-customize";
import { installAccessibility } from "../lib/accessibility-preferences";
import { INTERFACE_LAYOUTS, INTERFACE_LAYOUT_KEY, INTERFACE_LAYOUT_IDS, type InterfaceLayoutId } from "../lib/interface-layout";
import { loadLocale } from "../lib/i18n";
import { openPagePanel } from "../lib/open-page";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Message } from "../state/store";
import { useStoreSelector } from "../state/store-selector";
import { phoneCards } from "./phone-cards-scene";
import { chatWidgetCase } from "./chat-widget-cases";
import { confinedRows } from "./confined-cards";
import "../styles.css";

const params = new URLSearchParams(location.search);
// Capture parameters for #10229's shots: a long bot name (the header's
// crumb), a long person name (the home greeting) and a fresh store that has
// not hydrated yet (the left column's loading state).
const botName = params.get("botname");
const personName = params.get("person");
const fresh = params.get("fresh") === "1";
const layoutParam = (params.get("layout") ?? "sagax") as InterfaceLayoutId;
const layout = INTERFACE_LAYOUTS[INTERFACE_LAYOUT_IDS.includes(layoutParam) ? layoutParam : "sagax"];
const screen = params.get("screen") === "home" ? "home" : "chat";
const lang = params.get("lang") ?? "fr";
const fr = lang === "fr";
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
// the person's contrast and text size, as main.tsx installs them (#8718: Dots has its own)
installAccessibility();
if (params.get("responseFont") === "serif") document.documentElement.dataset.responseFont = "serif";
await loadLocale(lang);
// the layout the components read (the same key Settings > Appearance writes)
try {
  localStorage.setItem(INTERFACE_LAYOUT_KEY, layout.id);
} catch {
  // a private window: the page still draws the sagax layout
}

const pageId = params.has("pins") ? "gardenPage01" : "galleryPage01";
const pageTitle = params.has("pins") ? (fr ? "Le jardin samedi" : "Saturday in the garden") : fr ? "Rapport du mois" : "Monthly report";
const at = Date.UTC(2026, 10, 1, 13, 0);
const pageSummary = () => ({
  id: pageId, title: pageTitle, status: "published", access: "private", expiresAt: null, currentVersion: 1,
  botId: "atlas", threadId: "t-atlas", createdAt: at, updatedAt: params.has("pins") ? at + 420_000 : at, expired: false, comments: 0,
  versions: [{ n: 1, kind: "html", title: pageTitle, createdAt: params.has("pins") ? at + 420_000 : at, state: "published", bytes: 1200, botId: "atlas" }],
});
document.cookie = `sagax-gallery-lang=${fr ? "fr" : "en"}; path=/; SameSite=Lax`;
const realFetch = window.fetch.bind(window);
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (layout.left === "rail" && url.pathname === "/api/me/desktop-bridge") return reply({ offered: false });
  if (url.pathname === "/api/config") return reply({ profile: { name: personName ?? "Example User" } });
  if (url.pathname === "/api/pages/policy") return reply({ linkSharing: true, readerComments: true });
  const version = /^\/api\/pages\/[^/]+\/versions\/(\d+)$/.exec(url.pathname);
  if (version) return reply({ version: { n: Number(version[1]), kind: "html", title: pageTitle, state: "published", previewPath: `/pages/preview/${pageId}/${version[1]}` } });
  if (/^\/api\/pages\/[^/]+$/.test(url.pathname)) return reply({ page: pageSummary() });
  if (url.pathname.includes("/annotations") || url.pathname.includes("/comments")) return reply({ annotations: [], comments: [] });
  // &rule=1: the routine its card made, as its schedule reads it
  if (url.pathname === "/api/routines/routine-invoices") return reply({
    routine: { id: "routine-invoices", botId: "atlas", name: fr ? "Factures" : "Invoices", prompt: "", enabled: true, target: "bot", runOn: "maus", durationMinutes: 5, schedule: { type: "daily", time: "09:00", weekdays: [1, 4] }, nextRunAt: at, updatedAt: 1, createdAt: 1, canEdit: true, canRun: true },
    summary: fr ? "Tous les lundis et jeudis à 9 h." : "Every Monday and Thursday at 9:00 AM.", dates: [Date.UTC(2027, 0, 4, 14), Date.UTC(2027, 0, 7, 14)], timeZone: "America/Toronto",
  });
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

const line = (id: string, role: Message["role"], text: string, minute: number, parentId?: string, extra: Partial<Message> = {}): Message =>
  ({ id, role, kind: "text", text, at: at + minute * 60_000, parentId, ...extra }) as Message;
const bot = (id: string, name: string, extra: Partial<Bot>, last: string, minute: number): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", notifications: true, color: "green", unread: false,
  modelSelection: { instanceId: "gallery", model: "m" },
  messages: [line(`m-${id}`, "bot", last, minute)],
  tasks: [{ threadId: `t-${id}`, title: fr ? "Général" : "General", createdAt: at, updatedAt: at + minute * 60_000 }],
  ...extra,
} as Bot);
const longReply = fr
  ? "## Bilan de la file\n\nLa file des billets est revenue sous le seuil ce matin. Cinq billets ont été fermés depuis l'ouverture, dont deux qui attendaient une réponse depuis la semaine dernière. Le temps de première réponse reste stable, et aucun billet n'a dépassé son délai.\n\nCe qui reste à faire aujourd'hui :\n\n- Relancer les trois billets en attente d'une pièce.\n- Fermer le billet de l'imprimante une fois le test confirmé.\n- Planifier la mise à jour du poste de la réception.\n\nPour revoir le détail, lance `queue report --since today`. Dis-moi si tu veux le même bilan pour la semaine au complet, avec la répartition par personne et par type de demande."
  : "## Queue review\n\nThe ticket queue is back under the threshold this morning. Five tickets were closed since opening, two of which had been waiting for an answer since last week. The first response time is steady, and no ticket went past its deadline.\n\nWhat is left for today:\n\n- Follow up on the three tickets waiting for a part.\n- Close the printer ticket once the test is confirmed.\n- Schedule the update of the front desk computer.\n\nTo see the detail, run `queue report --since today`. Tell me if you want the same review for the whole week, split by person and by kind of request.";
const conversation: Message[] = [
  ...Array.from({ length: 3 }, (_, i) => [
    line(`u${i}`, "user", fr ? `Question de suivi ${i + 1} sur la file des billets.` : `Follow-up ${i + 1} on the ticket queue.`, i * 2, i === 0 ? undefined : `b${i - 1}`),
    line(`b${i}`, "bot", i === 2 && params.get("reply") === "long" ? longReply : fr ? `Réponse ${i + 1} : ${i + 3} billets fermés depuis ce matin.` : `Answer ${i + 1}: ${i + 3} tickets closed since this morning.`, i * 2 + 1, `u${i}`),
  ]).flat(),
  // one page, so the file card is in the conversation and Claude can open its right pane
  line("page", "bot", pageTitle, 7, "b2", { pagePublish: { pageId, version: 1, title: pageTitle } }),
];
conversation.push(...chatWidgetCase(params.get("widgets") ?? "", fr, "page", at + 8 * 60_000));
conversation.push(...confinedRows(params.get("card") ?? "", fr, "page", at + 9 * 60_000));
// #10175's shots: a short code block and a table in the conversation, so the
// code and table tools a layout reveals on hover have something to act on.
// &posted=1: what a post webhook wrote, before the bot's own next line
if (params.get("posted") === "1") {
  conversation.push(
    { ...line("posted", "bot", fr ? "Déploiement 42 terminé sans erreur." : "Deploy 42 finished with no error.", 20, "page"), webhookPost: true, relayVia: "webhook", relayAsk: { text: "", by: fr ? "Déploiements" : "Deploys" } } as Message,
    line("after-posted", "bot", fr ? "J'ai vérifié les notes de version : rien à faire de ton côté." : "I checked the release notes: nothing for you to do.", 22, "posted"),
  );
}
if (params.get("blocks") === "1") {
  const fence = "```";
  conversation.push(
    line("u-blocks", "user", fr ? "Montre-moi un exemple." : "Show me an example.", 8, "page"),
    line("b-blocks", "bot", [
      fr ? "Voici un extrait et un résumé :" : "Here is a snippet and a summary:",
      "",
      fence + "ts",
      "const done = items.filter((i) => i.done).length;",
      fence,
      "",
      "| Poste | État |",
      "| --- | --- |",
      "| " + (fr ? "File" : "Queue") + " | " + (fr ? "Vide" : "Empty") + " |",
      "| " + (fr ? "Imprimante" : "Printer") + " | " + (fr ? "Prête" : "Ready") + " |",
    ].join("\n"), 9, "u-blocks"),
  );
}
// #10166 and #10177's shots: everything of a message that carries tools.
if (params.get("tools") === "1") {
  const media = "https://media.example.test";
  const fence = "```";
  const texts = [
    `${fr ? "La vidéo de la formation" : "The training video"} : https://www.youtube.com/watch?v=dQw4w9WgXcQ`,
    `${fr ? "Le lien d'hier" : "Yesterday's link"} : ${media}/v1/share/recordings/revue-mensuelle-des-billets-du-centre-de-services.m3u8?u=1&exp=1000000000&t=sig`,
    `${fr ? "Le clip de démo" : "The demo clip"} : ${media}/demo-clip.mp4`,
    `${fr ? "La note vocale" : "The voice note"} : ${media}/message-du-client.mp3`,
    `${fr ? "Le parcours d'un billet" : "How a ticket moves"} :\n\n${fence}mermaid\nflowchart LR\n  A[${fr ? "Reçu" : "Received"}] --> B[${fr ? "Trié" : "Sorted"}] --> C[${fr ? "Fermé" : "Closed"}]\n${fence}`,
    `${fr ? "Le bilan" : "The summary"} :\n\n| Poste | État | Responsable | Dernière_vérification | Prochaine_vérification |\n| --- | --- | --- | --- | --- |\n| File | Vide | Nova | 2026-11-01T13:00:00 | 2026-11-08T13:00:00 |`,
    `${fr ? "La diffusion" : "The stream"} :\n\n${fence}video\n${JSON.stringify({ sagaxVideos: [{ kind: "live", url: `${media}/live/index.m3u8`, title: fr ? "Atelier en direct sur le tri des billets" : "Live workshop on sorting tickets", streamer: fr ? "Centre de services" : "Service desk", viewerCount: 1240, category: "Formation" }] })}\n${fence}`,
  ];
  texts.forEach((text, i) => conversation.push(line(`tool${i}`, "bot", text, 12 + i, conversation.at(-1)!.id)));
  conversation.push(
    line("voice", "bot", "", 20, conversation.at(-1)!.id, { attachments: [{ kind: "audio", path: "/gallery/voice.mp3", mime: "audio/mpeg", durationMs: 42_000 }] } as Partial<Message>),
    line("last", "bot", fr ? "C'est tout pour aujourd'hui." : "That is all for today.", 21, "voice", {
      turnTerminal: true, turnSucceeded: true,
      followUpSuggestions: fr ? ["Montre-moi les billets ouverts", "Prépare le rapport de la semaine"] : ["Show me the open tickets", "Prepare the weekly report"],
    } as Partial<Message>),
  );
}
if (params.get("card") === "question") {
  // seq of the question rows: after the blocks rows (8, 9) when they are on,
  // so no two rows ever share one seq (#10541 review)
  const cardSeq = params.get("blocks") === "1" ? 11 : 9;
  conversation.push(
    line("u-card", "user", fr ? "Migre les deux sites cette semaine." : "Migrate both sites this week.", cardSeq, "page"),
    { id: "q-site", role: "bot", kind: "options", at: at + (cardSeq + 1) * 60_000, text: "", parentId: "u-card",
      card: {
        title: "", subtitle: "", options: [], requestId: "req-site", requestType: "question",
        questionRequest: { version: 1, questions: [{ question: fr ? "Quel site je migre en premier ?" : "Which site do I migrate first?", options: (fr ? ["Le siège", "L'entrepôt"] : ["The head office", "The warehouse"]).map((label) => ({ label })) }] },
      } } as unknown as Message,
  );
}
const longThread = params.get("thread") === "long";
const outside = params.get("pin") === "outside";
const pinFar = outside || params.get("pin") === "far";
const pinNear = params.get("pin") === "near";
if (longThread) {
  const more = fr ? "Le détail est dans la file, billet par billet, avec la personne qui s'en occupe." : "The detail is in the queue, ticket by ticket, with the person who takes care of it.";
  conversation.splice(0, conversation.length, ...Array.from({ length: pinFar ? 160 : 12 }, (_, i) => [
    line(`q${i}`, "user", fr ? `Et pour la journée ${i + 1} ?` : `And for day ${i + 1}?`, i * 2, i ? `a${i - 1}` : undefined, i === 11 ? { replyToId: "a6" } : {}),
    // the third and the seventh are the ones jumped to: short enough to be whole on a phone
    line(`a${i}`, "bot", i === 2 || i === 6 ? `${fr ? "Journée" : "Day"} ${i + 1}. ${more}` : `${longReply}\n\n${Array.from({ length: i % 4 }, () => more).join("\n\n")}`, i * 2 + 1, `q${i}`),
  ]).flat());
  // &pin=near: the last long answer is pinned and whole on screen, with more short rows under it than the drawn tail holds
  if (pinNear) conversation.push(...Array.from({ length: 4 }, (_, i) => line(`n${i}`, i % 2 ? "bot" : "user", fr ? "Merci." : "Thanks.", 24 + i, i ? `n${i - 1}` : "a11")));
}
/** A card whose yes covers its words (wire.ts `wholeText`), for the tests that read what its answer says it showed. */
const words = params.get("words") === "1";
const stepCount = params.get("routine") === "short" ? 1 : Number(params.get("routine")) || 24;
const facts = Number(params.get("facts")) || 0;
const scheduled = params.get("rule") === "1";
// &card=reach|reach-call|reach-file: an email's run at Full access asks before it writes to a colleague, calls or attaches
// a file of the machine (server/request-pipeline/unproven-action.ts)
const reach = {
  reach: ["message_person", fr ? "écrire à une personne de ton organisation" : "write to a person of your organization", fr ? "Ada : La facture est classée." : "Ada: The invoice is filed.", { to: "Ada", message: fr ? "La facture est classée." : "The invoice is filed." }],
  "reach-call": ["place_phone_call", fr ? "lancer un appel téléphonique" : "place a phone call", fr ? "+15145550142 : Confirmer la livraison de vendredi." : "+15145550142: Confirm Friday's delivery.", { to: "+15145550142", objective: fr ? "Confirmer la livraison de vendredi." : "Confirm Friday's delivery." }],
  "reach-file": ["attach_file", fr ? "joindre un fichier qui est hors de son dossier" : "attach a file that is outside its folder", "/srv/reports/ledger.csv", { path: "/srv/reports/ledger.csv" }],
}[params.get("card") ?? ""] as [string, string, string, Record<string, string>] | undefined;
if (reach) {
  const [tool, action, subtitle, input] = reach;
  const rule = { tool: `safety:${tool}`, from: "unproven", scope: { call: "c1", source: "mail" }, description: fr ? "Cette demande exacte, par courriel" : "This exact request, by email" };
  conversation.push({ id: "a-reach", role: "bot", kind: "options", at: at + 9 * 60_000, text: "", parentId: "page", confinedTurn: true, card: {
    title: "Approval needed", subtitle, tool, toolInput: JSON.stringify(input), options: ["Allow", "Deny"], requestId: "req-reach", held: "x", heldCode: "approval.held.confined", ownerRule: rule,
    plain: { title: fr ? `Permettre à Atlas de ${action} ?` : `Allow Atlas to ${action}?`, line: subtitle, action, locale: fr ? "fr" : "en" },
    ownerRuleTool: { ...rule, scope: { source: "mail" }, description: fr ? "Toute demande de cet outil, par courriel" : "Every request of this tool, by email" },
  } } as unknown as Message);
}
if (params.get("card") === "approval") {
  // what a bot would do in the person's name, said whole on one line
  const said = Array.from({ length: stepCount }, (_, i) => fr ? `Lis le message ${i + 1}, puis classe-le.` : `Read message ${i + 1}, then file it.`).join(" ");
  const act = fr ? `Atlas · Chaque jour à 9 h · ${said}` : `Atlas · Every day at 9:00 AM · ${said}`;
  // an open tool approval (a pending floating card over the composer) with
  // enough messages behind it to scroll the conversation
  conversation.push(
    line("u-card", "user", fr ? "Ajoute une entrée de temps pour le ticket 287826." : "Add a time entry for ticket 287826.", 9, "page"),
    ...Array.from({ length: 5 }, (_, i) => [
      line(`sa${i}`, "user", fr ? `Et le billet ${40 + i} dans la même file ?` : `And ticket ${40 + i} in the same queue?`, 11 + i * 2, `ra${i - 1}`),
      line(`ra${i}`, "bot", fr ? `Le billet ${40 + i} est fermé, rien d'autre à faire.` : `Ticket ${40 + i} is closed, nothing else to do.`, 12 + i * 2, `sa${i}`),
    ]).flat(),
    { id: "a-write", role: "bot", kind: "options", at: at + 22 * 60_000, text: "", parentId: "ra4",
      card: {
        title: fr ? "Approval needed" : "Approval needed", subtitle: fr ? "Écrire une entrée de temps" : "Write a time entry",
        tool: "write", toolInput: '{"resource":"time/entries","operation":"create"}',
        ...(words ? { subtitle: act, wholeText: act.length, tool: "agents__sagax_act", toolInput: JSON.stringify({ enabled: true, ...(facts ? { instructions: Array.from({ length: facts }, (_, i) => `${i + 1}. ${fr ? "Ouvre le dossier" : "Open folder"} ${i + 1}.`).join("\n") } : {}), target: { routine: fr ? "Factures" : "Invoices", does: "create" } }), botActRequest: { id: "req-write" } } : {}),
        options: fr ? ["Permettre", "Refuser"] : ["Allow", "Deny"], requestId: "req-write",
        // the owner's own rule a real card carries: it is what offers
        // "Always allow", so the gallery card shows the same row
        ownerRule: { tool: "write", scope: { resource: "time/entries" }, description: fr ? "Écrire les entrées de temps" : "Write the time entries" },
      } } as unknown as Message,
  );
}
if (params.get("card") === "routine") {
  const steps = Array.from({ length: stepCount }, (_, i) => fr
    ? `${i + 1}. Lis le message ${i + 1}, puis classe-le dans le dossier du fournisseur.`
    : `${i + 1}. Read message ${i + 1}, then file it in the supplier's folder.`);
  const field = (label: string, value: string) => `${label}${fr ? " " : ""}: ${value}`;
  const subtitle = `${[
    field("Action", fr ? "Créer la routine" : "Create routine"),
    field(fr ? "Nom" : "Name", fr ? "Factures" : "Invoices"),
    field(fr ? "Horaire" : "Schedule", fr ? "à l'arrivée d'un courriel" : "when an email arrives"),
  ].join("\n")}\n\nInstructions${fr ? " " : ""}:\n${steps.join("\n")}`;
  conversation.push(
    line("u-card", "user", fr ? "Crée cette routine." : "Create this routine.", 9, "page"),
    { id: "r-card", role: "bot", kind: "options", at: at + 10 * 60_000, text: "", parentId: "u-card",
      card: {
        title: fr ? "Planifier « Factures » ?" : "Schedule “Invoices”?",
        subtitle, ...(words ? { wholeText: subtitle.length } : {}),
        ...(scheduled ? { ownerRule: { tool: "sagax:routine", scope: { action: "create" }, description: fr ? "Créer des routines" : "Create routines" } } : {}),
        options: fr ? ["Confirmer", "Annuler"] : ["Confirm", "Cancel"], requestId: "req-routine", tool: "schedule_routine",
        routineRequest: { version: 1, requestId: "req-routine", botId: "atlas", threadId: "t-atlas", createdAt: at, operation: { action: "create", routine: {} }, ...(words ? {} : { reviewFirst: true, shown: "a1".repeat(32) }) },
      } } as unknown as Message,
  );
}
const cardSet = params.get("set");
if (cardSet) {
  conversation.length = 0;
  conversation.push(line("set-ask", "user", fr ? "Montre-moi." : "Show me.", 0));
  phoneCards(cardSet, fr, at).forEach((row, index) => conversation.push(line(`set-${index}`, "bot", "", index + 1, index ? `set-${index - 1}` : "set-ask", row)));
}
// Claude opens a page beside the conversation: the card is already in the
// thread, and the pane is the open page. The other layouts keep the card only.
if (screen === "chat" && layout.page.opens === "beside" && params.get("page") !== "closed" && params.get("card") !== "routine" && !cardSet) {
  openPagePanel({ pageId, botId: "atlas", threadId: "t-atlas", title: pageTitle, version: 1 });
}
// home: the selected bot and the Primary Bot hold
// no message at all. One message with an empty text is still a bubble, and the
// welcome is drawn only when the conversation holds none (ChatViewShell).
// Its thread was never written to either (updatedAt is createdAt), as a
// conversation nothing was sent in is on the server.
/** &late=1: the approval card, kept out of the conversation until a test brings it. */
const lateCard = params.get("late") === "1" && params.get("card") === "approval" ? conversation.pop() : undefined;
const noMessage = (id: string) => ({ messages: [] as Message[], activeLeafId: undefined,
  tasks: [{ threadId: `t-${id}`, title: fr ? "Général" : "General", createdAt: at, updatedAt: at }] as Bot["tasks"] });
const team: Bot[] = [
  { ...bot("nova", "Nova", { chiefOfStaff: true, title: fr ? "Chef de cabinet" : "Chief of staff", mascotBody: "squircle", pinned: true }, fr ? "Je coordonne la semaine." : "Coordinating the week.", 4),
    ...(screen === "home" ? noMessage("nova") : {}) },
  { ...bot("atlas", botName ?? "Atlas", { title: fr ? "Opérations du centre de services" : "Service desk operations", color: (params.get("color") ?? "pink") as Bot["color"], mascotBody: "circle", section: "My team" }, "", 8),
    ...(screen === "chat" ? { messages: conversation, hasMore: params.has("paging"), activeLeafId: conversation.at(-1)?.id } : noMessage("atlas")) } as Bot,
  bot("iris", "Iris", { title: "Dev Ops", color: "orange", mascotBody: "drop", section: "My team", unread: screen === "chat" }, fr ? "Mémoire nettoyée." : "Memory tidied up.", 42),
  bot("milo", "Milo", { title: fr ? "Vérification" : "Review", color: "teal", mascotBody: "blob", section: "My team" }, fr ? "Je vérifie la règle." : "Checking the rule.", 70),
];
// Exercise both work groups in the conversation capture and their empty states at home.
if (layout.left === "rail" && screen === "chat") {
  team[1].tasks = [
    { threadId: "t-atlas", title: fr ? "Suivi des billets" : "Ticket follow-up", surface: "cloud", createdAt: at },
    { threadId: "files", title: fr ? "Indexer les fichiers" : "Index files", surface: "local", busy: true, createdAt: at },
    { threadId: "report", title: fr ? "Bilan de la semaine" : "Weekly report", surface: "cloud", busy: true, createdAt: at + 1 },
  ] as Bot["tasks"];
}
// #10229 fresh=1: nothing loaded yet, so the left column has no threads to list.
if (fresh) for (const member of team) member.tasks = [];
const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: !fresh,
  selectedId: "atlas",
  config: { profile: { name: personName ?? "Example User" } } as AppState["config"],
  bots: team,
  sections: ["My team"],
  instances: [{ instanceId: "gallery", driverKind: "codex", displayName: "Gallery", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Gallery model" }] } } as unknown as AppState["instances"][number]],
} as AppState;

// &name=short|long (#9989 captures): the header's conversation name, short
// or very long; the default is the medium one.
const nameParam = params.get("name");
if (nameParam === "short") {
  team[1] = { ...team[1]!, name: "Atlas", title: "" };
} else if (nameParam === "long") {
  team[1] = { ...team[1]!, name: fr ? "Adélaïde Desprofondeetsciencesdusupport" : "Adelaideofdeepandsciencesofsupportoperations", title: fr ? "Opérations avancées du centre de services, verification et suivi des billets de la semaine" : "Advanced service desk operations, review and the week's ticket follow-up" };
}

// A long thread title, so Claude's crumb has something to truncate.
if (nameParam) {
  const title = fr ? "Préparer le suivi hebdomadaire de tous les billets ouverts" : "Please prepare the weekly follow-up of every open ticket";
  team[1] = { ...team[1]!, tasks: [{ threadId: "t-atlas", title, createdAt: 0, updatedAt: 0 }] };
}

if (params.has("pins")) {
  if (screen === "chat") {
    conversation.splice(0, 6,
      line("u1", "user", fr ? "Prépare un atelier de jardinage pour samedi." : "Plan a gardening workshop for Saturday.", 0),
      line("b1", "bot", fr ? "On a trois heures. Je propose de commencer par les semis et de garder la dernière demi-heure pour ranger les outils." : "We have three hours. I suggest starting with seeds and keeping the last half hour to put away the tools.", 2, "u1"),
      line("u2", "user", fr ? "Prévois une pause avant l’arrosage." : "Allow a break before watering.", 4, "b1"),
      line("b2", "bot", fr ? "On termine les semis à 10 h 15. Il reste un quart d’heure pour boire de l’eau et se laver les mains avant de passer aux arrosoirs." : "We finish planting at 10:15. That leaves fifteen minutes for water and handwashing before watering.", 6, "u2"));
  }
  for (const [index, member] of team.slice(1).entries()) {
    if (!nameParam) member.title = (fr ? ["Jardin", "Horaire", "Vérification"] : ["Garden", "Schedule", "Review"])[index]!;
    const task = member.tasks?.[0];
    if (task) Object.assign(task, { updatedAt: at - index, pinned: true, unread: member.id === "iris" && screen === "chat" });
  }
}

// the open thread carries the pin
if (longThread) team[1]!.tasks = team[1]!.tasks?.map((task) => (task.threadId === "t-atlas" ? { ...task, pinnedMessageId: pinNear ? "a11" : outside ? "a80" : pinFar ? "a122" : "a2" } : task));

function galleryReducer(state: AppState, action: Action): AppState {
  // &late=1: the card that was left out comes now
  if ((action as { type: string }).type === "galleryBringCard") {
    return lateCard ? { ...state, bots: state.bots.map((each) => (each.id === "atlas" ? { ...each, messages: [...(each.messages ?? []), lateCard], activeLeafId: lateCard.id } : each)) } : state;
  }
  if ((action as { type: string }).type === "galleryScheduled") {
    const name = fr ? "Factures" : "Invoices";
    return { ...state, bots: state.bots.map((each) => ({ ...each, messages: each.messages?.map((message) => (message.id === "r-card"
      ? { ...message, text: name, widget: { v: 1, root: { type: "Card", id: "n0", title: name }, routineScheduleId: "routine-invoices" } } as unknown as Message : message)) })) };
  }
  try {
    return reducer(state, action);
  } catch {
    return state;
  }
}

const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

/** The shell row App.tsx draws for the layout: the left column, the layout's
 * frame around the real conversation. */
function ShellRow() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(params.get("sheet") === "shortcuts");
  const selected = useStoreSelector((current) => current.bots.find((entry) => entry.id === current.selectedId));
  useEffect(() => {
    document.documentElement.setAttribute("data-interface-layouts-ready", layout.id);
  }, []);
  // the window's height as the app takes it (html, body and #root at 100%), so a text size zooms it whole (#8718)
  return (
    <div className="flex h-full flex-col" data-interface-layouts-gallery={screen}>
      <div className="app-shell-row relative flex min-h-0 flex-1" data-layout-left={layout.left}>
        <AppSidebar drawerOpen={drawerOpen} onDrawerOpenChange={setDrawerOpen} composeOpen={false} onCompose={() => {}} />
        <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
          <LayoutFrame>
            {selected ? <ChatView bot={selected} /> : null}
          </LayoutFrame>
        </div>
      </div>
      {sheetOpen && <KeyboardShortcutsModal open onClose={() => setSheetOpen(false)} />}
    </div>
  );
}

function Gallery() {
  const [state, apply] = useReducer(galleryReducer, start);
  useEffect(() => {
    if (params.has("paging")) Object.assign(window, { __loadOlder: () => apply({ type: "loadOlderMessages", threadId: "t-atlas" }) });
  }, []);
  const dispatch = useMemo(() => (action: Action) => {
    if (action.type === "decideRequest") ((window as { __answers?: unknown[] }).__answers ??= []).push({ behavior: action.behavior, shown: action.shown, rule: action.rule });
    apply(action);
    // as the server settles it: the routine's schedule comes on the answered card
    if (scheduled && action.type === "decideRequest" && action.behavior === "allow") apply({ type: "galleryScheduled" } as unknown as Action);
  }, []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  useEffect(() => { Object.assign(window, { __bringCard: () => apply({ type: "galleryBringCard" } as unknown as Action) }); }, []);
  const children: ReactNode = <ShellRow />;
  return (
    <BotEditorStore value={value as never}>
      {children}
    </BotEditorStore>
  );
}

// &customize=1 (#9989 captures): open Customize mode on load.
function CustomizeBegin() {
  const ui = useUiCustomize();
  useEffect(() => {
    if (params.get("customize") === "1" && !ui.active) ui.begin();
  }, [ui]);
  return null;
}

createRoot(document.getElementById("root")!).render(
  <UiCustomizeProvider>
    <UiCustomizeContextMenu />
    <CustomizeBegin />
    {params.get("tools") === "1" && <UiCustomizeChrome />}
    <Gallery />
  </UiCustomizeProvider>,
);
