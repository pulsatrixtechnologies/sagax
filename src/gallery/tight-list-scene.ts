/** The cast of the tight list's captures (#7338): the sidebar a person of an
 * organization sees (two pinned bots, then teams of bots at work, unread,
 * waiting on the person) and the same person's personal account (no teams).
 * Read by app-shell-sidebar.tsx. Every name is synthetic. Not shipped.
 *
 * ?cast=tight           two pinned bots and five teams
 * ?cast=tight-personal  two pinned bots and seven more, no team */
import type { Bot } from "../state/store";

type Make = (id: string, name: string, extra: Partial<Bot>, last: string, minute: number) => Bot;
type Entry = [id: string, name: string, shape: string, color: string, role: [fr: string, en: string], last: [fr: string, en: string], state?: "working" | "unread" | "waiting"];

const PINNED: Entry[] = [
  ["boussole", "Boussole", "circle", "blue", ["Bras droit", "Right hand"], ["La soumission est prête à 90 %.", "The quote is 90% ready."]],
  ["milo", "Milo", "pill", "green", ["Agenda", "Calendar"], ["J'ai déplacé la rencontre à jeudi, 10 h.", "I moved the meeting to Thursday, 10 am."]],
];
const TEAMS: Array<[fr: string, en: string, Entry[]]> = [
  ["My team", "My team", [
    ["lina", "Lina", "pick", "teal", ["Courriels", "Email"], ["Trois courriels attendent ta réponse.", "Three emails are waiting for your answer."], "unread"],
    ["pepin", "Pépin", "hexagon", "orange", ["Comptes rendus", "Minutes"], ["Le compte rendu de lundi est prêt.", "Monday's minutes are ready."], "waiting"],
    ["margot", "Margot", "squircle", "pink", ["Rédaction", "Writing"], ["Voici une deuxième version, plus courte.", "Here is a second, shorter version."]],
    ["quartz", "Quartz", "circle", "purple", ["Recherche", "Research"], ["Cinq sources trouvées, deux sont solides.", "Five sources found, two are solid."], "unread"],
    ["orme", "Orme", "pill", "orange", ["Rappels", "Reminders"], ["Je relance les trois clients en retard.", "Following up with the three late clients."], "working"],
    ["fanal", "Fanal", "hexagon", "blue", ["Veille", "Watch"], ["Rien de neuf ce matin.", "Nothing new this morning."]],
  ]],
  ["Ventes", "Sales", [
    ["tisane", "Tisane", "circle", "green", ["Soumissions", "Quotes"], ["La soumission est partie.", "The quote is sent."]],
    ["balise", "Balise", "pick", "pink", ["Suivi des clients", "Client follow-up"], ["Deux clients à rappeler cette semaine.", "Two clients to call back this week."]],
    ["colibri", "Colibri", "squircle", "blue", ["Prospection", "Prospecting"], ["Douze nouveaux contacts ajoutés.", "Twelve new contacts added."]],
    ["galet", "Galet", "hexagon", "teal", ["Prix", "Pricing"], ["Je compare les prix des trois fournisseurs.", "Comparing the three suppliers' prices."], "working"],
    ["capucine", "Capucine", "pill", "purple", ["Contrats", "Contracts"], ["Le contrat est signé.", "The contract is signed."]],
    ["rivet", "Rivet", "circle", "orange", ["Commandes", "Orders"], ["La commande 418 est confirmée.", "Order 418 is confirmed."]],
  ]],
  ["Soutien", "Support", [
    ["mesange", "Mésange", "squircle", "teal", ["Billets", "Tickets"], ["Un billet urgent vient d'arriver.", "An urgent ticket just came in."], "unread"],
    ["cactus", "Cactus", "pick", "green", ["Garanties", "Warranties"], ["La garantie est encore valide.", "The warranty is still valid."]],
    ["ficelle", "Ficelle", "pill", "pink", ["Retours", "Returns"], ["Le retour est remboursé.", "The return is refunded."]],
    ["ecluse", "Écluse", "hexagon", "purple", ["Rendez-vous", "Appointments"], ["Technicien réservé pour mardi.", "Technician booked for Tuesday."]],
    ["noisette", "Noisette", "circle", "pink", ["Sondages", "Surveys"], ["Neuf réponses sur dix sont positives.", "Nine answers out of ten are positive."]],
    ["girouette", "Girouette", "pick", "blue", ["Pannes", "Outages"], ["Aucune panne signalée.", "No outage reported."]],
  ]],
  ["Comptabilité", "Accounting", [
    ["sarrasin", "Sarrasin", "pill", "blue", ["Factures", "Invoices"], ["La facture de novembre est prête.", "November's invoice is ready."], "unread"],
    ["truffe", "Truffe", "hexagon", "green", ["Paie", "Payroll"], ["La paie de vendredi est calculée.", "Friday's payroll is computed."]],
    ["plume", "Plume", "squircle", "orange", ["Dépenses", "Expenses"], ["Il manque deux reçus.", "Two receipts are missing."], "unread"],
    ["lichen", "Lichen", "circle", "teal", ["Taxes", "Taxes"], ["La remise de taxes est due le 31.", "The tax remittance is due on the 31st."]],
    ["pivoine", "Pivoine", "pick", "purple", ["Budget", "Budget"], ["Le budget tient pour le trimestre.", "The budget holds for the quarter."]],
  ]],
];
const HELPER: Entry = ["carnet", "Carnet", "squircle", "purple", ["Aide", "Help"], ["Pose-moi une question sur l'app.", "Ask me a question about the app."]];

export function readTightCast(params: URLSearchParams): "organization" | "personal" | null {
  const cast = params.get("cast");
  return cast === "tight" ? "organization" : cast === "tight-personal" ? "personal" : null;
}

export function tightListCast(kind: "organization" | "personal", fr: boolean, at: number, make: Make): { bots: Bot[]; sections: string[]; selectedId: string } {
  let minute = 0;
  const one = ([id, name, shape, color, role, last, state]: Entry, extra: Partial<Bot>): Bot => {
    minute += 7;
    const text = fr ? last[0] : last[1];
    return {
      ...make(id, name, { title: fr ? role[0] : role[1], color, mascotLook: { character: "shape", shape }, ...extra } as Partial<Bot>, text, minute),
      ...(state === "working" ? { busy: true, activity: "working" } : {}),
      ...(state === "waiting" ? { busy: true, activity: "waiting-on-you" } : {}),
      // an unread answer is read from the bot's threads
      ...(state === "unread" ? { unread: true, tasks: [{ threadId: `t-${id}`, title: fr ? "Général" : "General", createdAt: at, updatedAt: at + minute * 60_000, unread: true }] } : {}),
    } as Bot;
  };
  const pinned = PINNED.map((entry, index) => one(entry, { pinned: true, ...(index === 0 ? { chiefOfStaff: true } : {}) }));
  if (kind === "personal") {
    return { bots: [...pinned, ...TEAMS[0]![2].map((entry) => one(entry, {})), one(HELPER, {})], sections: [], selectedId: "margot" };
  }
  const teams = TEAMS.map(([frName, enName, entries]) => ({ name: fr ? frName : enName, entries }));
  return {
    bots: [...pinned, ...teams.flatMap((team) => team.entries.map((entry) => one(entry, { section: team.name })))],
    sections: teams.map((team) => team.name),
    selectedId: "margot",
  };
}
