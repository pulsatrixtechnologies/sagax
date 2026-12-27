/** The charts, diagrams and cards of a conversation, set by set, for
 * src/gallery/interface-layouts.html?set=<name>: the app's own rows in the real
 * conversation, in every layout (#10173, #10174). Not shipped in the app.
 * Captured by scripts/capture/chat-phone-cards.mjs. Every name is synthetic. */
import { cwWidgetFromToolCall } from "../../shared/cw-widgets/tool-call";
import { FIXTURE_AGREEMENTS, FIXTURE_TICKETS, FIXTURE_TIME, fixtureQueryResult } from "../../shared/cw-widgets/fixtures";
import { PHONE_CALL_CONSENT_VERSION } from "../../shared/phone-call-consent";
import { postedPost, quotePost, samplePost } from "../lib/x-post-fixtures";
import type { Message } from "../state/store";

export const PHONE_CARD_SETS = ["axes", "charts", "diagrams", "consent", "settled", "x", "email", "purchase", "calls", "images", "records", "photos", "kinds"] as const;
export type PhoneCardSet = (typeof PHONE_CARD_SETS)[number];

/** The diagram types whose words sit on a full colour, one that colours its own
 * shapes, and one that names its own theme. */
const KINDS = [
  "mindmap\n  root((Service))\n    Billets\n      Urgents\n    Projets\n      Migration\n    Réseau\n    Interne",
  "gitGraph\n  commit id: \"a1\"\n  branch essai\n  commit id: \"b1\"\n  checkout main\n  commit id: \"a2\" tag: \"v1\"\n  branch correctif\n  commit id: \"c1\"\n  checkout main\n  merge essai",
  "%%{init: {'theme': 'forest'}}%%\nflowchart LR\n  A[Thème forest] -->|garde| B[Ses couleurs]",
  "flowchart LR\n  A[Fond pâle] --> B[Fond foncé]\n  style A fill:#ffdddd\n  style B fill:#003366",
  "gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section Un\n  Fait :done, a, 2026-01-01, 9d\n  Actif :active, b, after a, 9d\n  section Deux\n  Critique :crit, c, after b, 9d\n  Normal :d, after c, 9d",
  "stateDiagram-v2\n  [*] --> Actif\n  Actif --> Repos : pause\n  Repos --> [*]\n  note right of Repos : calme",
  "classDiagram\n  class Animal {\n    +int age\n    +manger()\n  }\n  Animal <|-- Chien : est un",
  "erDiagram\n  CLIENT ||--o{ BILLET : ouvre\n  CLIENT {\n    string nom\n    int id\n  }",
  "timeline\n  title Historique\n  2024 : Début\n  2025 : Suite\n  2026 : Fin",
  "journey\n  title Journée\n  section Matin\n    Café: 5: Moi, Chat\n    Route: 2: Moi\n  section Soir\n    Repas: 4: Moi",
];

const fence = (language: string, body: string) => `\`\`\`${language}\n${body}\n\`\`\``;

export function phoneCards(set: string, fr: boolean, at: number): Partial<Message>[] {
  const text = (body: string): Partial<Message> => ({ kind: "text", text: body });
  switch (set as PhoneCardSet) {
    case "axes": {
      const month = fr ? "Mois de l'exercice financier, tous les clients sous contrat" : "Fiscal month for all customers under contract";
      const hours = fr ? "Heures facturables par technicien et par semaine" : "Weekly billable hours per technician";
      const response = fr ? "Temps de première réponse (minutes)" : "First response time (minutes)";
      return [hours, response, hours.repeat(4)].map((yLabel, index) => text(fence("chart", JSON.stringify({
        type: "bar", title: index === 1 ? response : hours,
        xLabel: index === 2 ? month.repeat(3) : month, yLabel,
        labels: fr ? ["Janv.", "Févr.", "Mars"] : ["Jan", "Feb", "Mar"],
        series: [
          { name: index === 2 ? "W".repeat(60) : fr ? "Équipe A" : "Team A", values: [12, 18, 14] },
          { name: fr ? "Équipe B" : "Team B", values: [8, 13, 16] },
        ],
      }))));
    }
    case "charts": {
      const months = fr
        ? ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"]
        : ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      return [
        text(fence("chart", JSON.stringify({
          type: "bar", title: fr ? "Billets ouverts et fermés par mois" : "Tickets opened and closed by month",
          xLabel: fr ? "Mois" : "Month", yLabel: fr ? "Billets" : "Tickets", labels: months,
          series: [
            { name: fr ? "Ouverts" : "Opened", values: [1240, 1310, 1180, 1420, 1390, 1280, 1010, 990, 1450, 1520, 1490, 1130] },
            { name: fr ? "Fermés" : "Closed", values: [1200, 1290, 1210, 1380, 1400, 1300, 1050, 970, 1400, 1500, 1510, 1160] },
          ],
        }))),
        text(fence("chart", JSON.stringify({
          type: "line", title: fr ? "Temps de première réponse (minutes)" : "First response time (minutes)",
          labels: fr ? ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi"] : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
          series: [{ name: fr ? "Cette semaine" : "This week", values: [18, 14, 22, 16, 11] }, { name: fr ? "Semaine dernière" : "Last week", values: [25, 19, 20, 24, 17] }],
        }))),
        text(fence("chart", JSON.stringify({
          type: "pie", title: fr ? "Heures par type de travail" : "Hours by work type",
          labels: fr ? ["Soutien", "Projets", "Déplacements", "Interne"] : ["Support", "Projects", "Travel", "Internal"],
          series: [{ name: fr ? "Heures" : "Hours", values: [120, 64, 18, 32] }],
        }))),
      ];
    }
    case "diagrams":
      return [
        text(fence("mermaid", fr
          ? "flowchart LR\n  A[Courriel reçu] --> B{Client connu?}\n  B -->|Oui| C[Ouvrir un billet]\n  B -->|Non| D[Créer la fiche]\n  D --> C\n  C --> E[Assigner la personne]\n  E --> F[Confirmer au client]"
          : "flowchart LR\n  A[Email received] --> B{Known client?}\n  B -->|Yes| C[Open a ticket]\n  B -->|No| D[Create the record]\n  D --> C\n  C --> E[Assign someone]\n  E --> F[Confirm to the client]")),
        text(fence("mermaid", fr
          ? "sequenceDiagram\n  participant P as Personne\n  participant B as Bot\n  participant S as Service\n  P->>B: Vérifie la file\n  B->>S: Lire les billets\n  S-->>B: 4 billets\n  Note over B: Trie par urgence\n  B-->>P: Voici le résumé"
          : "sequenceDiagram\n  participant P as Person\n  participant B as Bot\n  participant S as Service\n  P->>B: Check the queue\n  B->>S: Read the tickets\n  S-->>B: 4 tickets\n  Note over B: Sort by urgency\n  B-->>P: Here is the summary")),
        text(fence("mermaid", fr
          ? "pie title Billets par file\n  \"Soutien\" : 45\n  \"Projets\" : 25\n  \"Réseau\" : 18\n  \"Interne\" : 12"
          : "pie title Tickets by queue\n  \"Support\" : 45\n  \"Projects\" : 25\n  \"Network\" : 18\n  \"Internal\" : 12")),
      ];
    case "consent":
      return [
        { kind: "options", text: "", card: {
          requestId: "pcc_gallery000001", title: "Allow phone calls for your bots", options: ["Accept", "Decline"],
          phoneCallConsent: { requestId: "pcc_gallery000001", botId: "atlas", threadId: "t-atlas", status: "pending", version: PHONE_CALL_CONSENT_VERSION },
        } } as unknown as Partial<Message>,
        { kind: "signin", text: "", signIn: {
          url: "https://portail.example.com/connexion", site: "portail.example.com", place: "browser",
          reason: fr ? "Je dois lire la facture de novembre dans ton portail." : "I need to read the November invoice in your portal.",
        } } as unknown as Partial<Message>,
        { kind: "secret", text: "", secret: {
          target: "customSecret", label: fr ? "Clé de lecture du service de facturation Acme" : "Acme billing service read key", description: fr ? "Une clé en lecture seule." : "A read-only key.",
          placeholder: "acme_...", helpUrl: "", reason: fr ? "Pour lire les factures du mois." : "To read this month's invoices.", delivery: "ref", requestKey: "acme",
        } } as unknown as Partial<Message>,
      ];
    case "settled": {
      const TOOL = "mcp__desk__view_schedule";
      const receipt = (id: string, card: Record<string, unknown>): Partial<Message> => ({ kind: "options", text: "", card: {
        title: "", options: [], requestType: "permission", tool: TOOL, mcpTool: TOOL, toolInput: JSON.stringify({ member: "dispatch", date: "2026-11-13" }), requestId: id, ...card,
      } } as unknown as Partial<Message>);
      return [
        receipt("once", { answered: "allow" }),
        receipt("shell", { answered: "allow", tool: "Bash", mcpTool: undefined, toolInput: JSON.stringify({ command: "tar -czf sauvegarde-novembre.tar.gz rapports/2026-11 && ls -lh sauvegarde-novembre.tar.gz" }) }),
        receipt("denied", { answered: "deny" }),
        { kind: "options", text: "", card: {
          title: fr ? "Planifier « Factures » ?" : "Schedule “Invoices”?", options: [], requestId: "req-routine", tool: "schedule_routine", answered: "allow",
          subtitle: fr ? "Action : Créer la routine\nNom : Relever les factures des fournisseurs chaque vendredi matin" : "Action: Create routine\nName: Collect the suppliers' invoices every Friday morning",
          routineRequest: { version: 1, requestId: "req-routine", botId: "atlas", threadId: "t-atlas", createdAt: at, operation: { action: "create", routine: { title: fr ? "Relever les factures des fournisseurs chaque vendredi matin" : "Collect the suppliers' invoices every Friday morning" } } },
        } } as unknown as Partial<Message>,
      ];
    }
    case "x":
      return [
        text(fence("x-posts", JSON.stringify({ posts: [samplePost(fr ? "fr" : "en", { quoted: quotePost(fr ? "fr" : "en"), metrics: { replies: 1_284, reposts: 34_600, likes: 184_210, views: 12_850_000, bookmarks: 57 } })] }))),
        text(fence("x-posts", JSON.stringify({ posts: [postedPost(fr ? "fr" : "en", 0, { metrics: { replies: 1_284, reposts: 34_600, likes: 184_210, views: 12_850_000, bookmarks: 57 } })] }))),
      ];
    case "email":
      return [text(fence("email", [
        "To: alexandrine.desrosiers-lamontagne@example.com, comptabilite@example.com",
        "Cc: direction@example.com",
        fr ? "Subject: Suivi de la facture de novembre et des heures à approuver" : "Subject: November invoice follow-up and the hours to approve",
        "",
        fr ? "Bonjour,\n\nVoici la facture de novembre. Peux-tu approuver les heures avant vendredi?\n\nMerci!" : "Hello,\n\nHere is the November invoice. Can you approve the hours before Friday?\n\nThanks!",
      ].join("\n")))];
    case "purchase": {
      const items = [{ name: fr ? "Câble USB-C tressé de deux mètres, charge rapide" : "Braided two-metre USB-C cable, fast charging", quantity: 2, price: "20.00" }, { name: fr ? "Chargeur 65 W" : "65 W charger", quantity: 1, price: "25.20" }];
      const base = { kind: "purchase", botName: "Atlas", merchant: "Boutique Exemple", amount: "45.20", currency: "CAD", cardLabel: "visa •••• 4242", items };
      return [
        { kind: "text", text: "", outbound: { ...base, id: "pay_0000000000000001", status: "pending" } } as unknown as Partial<Message>,
        // delivery is in the total: a line's price stays what the bot gave
        { kind: "text", text: "", outbound: { ...base, id: "pay_0000000000000003", status: "pending", amount: "64.00", items: [{ name: fr ? "Paquet de piles" : "Pack of batteries", quantity: 2, price: "10.00" }, { name: fr ? "Feuilles de papier" : "Sheets of paper", quantity: 3, price: "10.00" }] } } as unknown as Partial<Message>,
        { kind: "text", text: "", outbound: { ...base, id: "pay_0000000000000002", status: "done", orderRef: "BA-20931", declared: true, tracking: { step: "out_for_delivery", carrier: "Postes Canada", number: "LM123456789CA", url: "https://suivi.example.com/LM123456789CA", eta: "2026-11-02", updatedAt: at } } } as unknown as Partial<Message>,
      ];
    }
    case "calls": {
      const base = { kind: "call", botName: "Atlas", destination: "+1 514 555 0142", from: "+1 438 555 0100" };
      return [
        { kind: "text", text: "", outbound: { ...base, id: "call_0000000000000001", status: "pending", purpose: fr ? "Confirmer le rendez-vous de mardi." : "Confirm Tuesday's appointment.", script: fr ? "Bonjour, je confirme le rendez-vous de mardi à 10 h." : "Hello, I confirm Tuesday's appointment at 10." } } as unknown as Partial<Message>,
        { kind: "text", text: "", outbound: { ...base, id: "call_0000000000000002", status: "done", mode: "conversation", language: "fr", calleeName: fr ? "Service d'entretien des thermopompes" : "Heat pump maintenance service", phase: "ended", result: {
          outcome: "completed", endedBy: "goal", durationSec: 247, endedAt: at, points: [fr ? "Rendez-vous fixé mardi à 9 h." : "Appointment set for Tuesday at 9."], commitments: [], transcript: [] } } } as unknown as Partial<Message>,
      ];
    }
    case "images":
      return [
        { kind: "text", text: fr ? "Voici les six photos du chantier." : "Here are the six photos of the site.",
          attachments: ["1600x900", "900x1600", "1200x1200", "1600x900", "1000x1400", "2000x700"].map((size, index) => ({ kind: "image", path: `/store/photo-${size}-${index}.png`, name: `photo-${index + 1}.png` })) } as unknown as Partial<Message>,
      ];
    case "photos":
      // rows of every shape: ordinary, all tall, all wide, long screenshots, a panorama, then two and one
      return [
        ["1600x900", "900x1600", "1200x1200", "1600x900", "1000x1400", "2000x700"],
        ["900x1600", "900x1600", "900x1600", "900x1600", "900x1600"],
        ["1600x900", "1600x900", "1600x900", "1600x900", "1600x900"],
        ["300x3000", "300x3000", "1600x900", "1200x1200", "1200x1200"],
        ["6000x600", "900x1600", "1600x900", "1200x1200", "1200x1200"],
        ["1600x900", "300x3000"],
        ["6000x600"],
      ].map((sizes, row) => ({ kind: "text", text: fr ? `Rangée ${row + 1}` : `Row ${row + 1}`,
        attachments: sizes.map((size, index) => ({ kind: "image", path: `/store/photo-${size}-${row * 10 + index}.png`, name: `photo-${row + 1}-${index + 1}.png` })) } as unknown as Partial<Message>));
    case "kinds":
      return KINDS.map((source) => text(fence("mermaid", source)));
    case "records": {
      const widget = (resource: string, records: unknown[]) => cwWidgetFromToolCall("cw_psa_query", JSON.stringify({ resource }), fixtureQueryResult(records as never));
      const row = (resource: string, records: unknown[]): Partial<Message> => ({ kind: "activity", text: "", tool: { name: "mcp__perspicax__cw_psa_show", state: "done", product: "Acme Desk", widget: widget(resource, records) } } as unknown as Partial<Message>);
      return [
        row("finance/agreements", FIXTURE_AGREEMENTS),
        row("service/tickets", FIXTURE_TICKETS),
        row("time/entries", FIXTURE_TIME),
      ];
    }
  }
  return [];
}
