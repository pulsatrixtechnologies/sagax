import { parsePersonProduct } from "../../shared/person-products";
import { recordMarkdown } from "../../shared/record-cards";
import { answer, PROJECT_REF, type Lang } from "./record-card-fixtures";

export const PROJECT_PRODUCT = "nimbus_cw_psa_project";
export const SCHEDULE_PRODUCT = "nimbus_cw_psa_schedule";

export function projectConsole(lang: Lang, now: number, generic = false) {
  const L = (fr: string, en: string) => lang === "fr" ? fr : en;
  const productId = generic ? "nimbus_planner" : PROJECT_PRODUCT;
  const product = { id: productId, name: "Nimbus Desk" };
  const scheduleProduct = { id: SCHEDULE_PRODUCT, name: "Nimbus Desk" };
  const project = { ...PROJECT_REF, product: productId };
  const schedule = { product: SCHEDULE_PRODUCT, kind: "schedule_entry", id: "521" };
  const ticket = { product: productId, kind: "project_ticket", id: "301" };
  const title = L("Migration des ateliers infonuagiques et validation des accès de Boréal", "Boreal cloud workspace migration and regional access validation");
  const company = { name: L("Coopérative fictive des ateliers Boréal", "Boreal Workshop Cooperative") };
  const board = L("Transitions numériques", "Digital transitions");
  const scheduled = (days: number) => new Date(now + days * 86_400_000).toISOString();
  const projectKind = { id: "project", name: L("Projet", "Project") };
  const status = { label: L("En cours", "In progress"), tone: "open" };
  const hours = (budget: number, actual: number) => [
    { label: L("Heures au budget", "Budget hours"), value: `${budget} h` },
    { label: L("Heures réelles", "Actual hours"), value: `${actual} h` },
  ];
  const phase = (id: string, name: string, parent?: string) => ({ id, name, parent, status: status.label, start: "2026-11-19", end: "2026-12-22", hours: hours(30, 14) });
  const ticketName = L("Migrer les dossiers de l’atelier et valider les permissions héritées", "Migrate workshop folders and verify inherited permissions");
  const cards = {
    project: {
      product, kind: projectKind, id: project.id, number: title, title, state: status, company,
      dates: { opened: "2026-11-19", due: "2026-12-22" },
      people: [
        { role: "owner", label: L("Responsable", "Manager"), name: "Ada River", detail: "418 555-0100", ref: { product: productId, kind: "member", id: "41" } },
        { role: "contact", label: L("Contact", "Contact"), name: "Robin Vale", detail: "418 555-0101" },
        { role: "engineer", label: L("Ingénieure", "Engineer"), name: "Noor Hale", detail: "418 555-0199" },
      ],
      fields: [
        { label: L("Tableau", "Board"), value: board },
        { label: "Type", value: L("Migration", "Migration") },
        { label: L("Heures", "Hours"), value: "31 / 60" },
        { label: L("Site", "Site"), value: L("Annexe nord de l'atelier", "North workshop annex") },
      ],
      chips: [
        { label: L("Sur place", "On site"), tone: "open" },
        { label: L("Accès régional", "Regional access"), tone: "waiting" },
      ],
      lines: {
        state: "ok", title: L("Ajouts", "Additions"), total: 1,
        items: [{ label: L("Chemin de câbles", "Cable tray"), detail: "2", value: "$40.00" }],
      },
      open_url: "https://desk.example/records/projects/7788", tz: "America/Toronto",
    },
    project_ticket: {
      product, kind: { id: "project_ticket", name: L("Billet de projet", "Project ticket") }, id: ticket.id, number: "#301", title: ticketName,
      state: status, company, fields: [{ type: "ref", label: projectKind.name, value: title, ref: project }],
    },
    schedule_entry: {
      product: scheduleProduct, kind: { id: "schedule_entry", name: L("Entrée d’horaire", "Schedule entry") }, id: schedule.id,
      number: L("Séance de validation", "Validation session"), title: L("Séance de validation", "Validation session"),
      fields: [{ type: "ref", label: L("Billet", "Ticket"), value: ticketName, ref: ticket }],
    },
  };
  const sections = {
    view: { view: {
      board, hours: [...hours(60, 31), { label: L("Heures restantes", "Remaining hours"), value: "29 h" }],
      billing: L("Prix fixe", "Fixed fee"), progress: "52%", share: 52,
      money: [
        { label: L("Coût estimé", "Estimated cost"), value: L("2 408,32 $", "$2,408.32") },
        { label: L("Coût réel", "Actual cost"), value: L("1 250,24 $", "$1,250.24") },
        { label: L("Revenus estimés", "Estimated revenue"), value: L("4 250,00 $", "$4,250.00") },
        { label: L("Revenus réels", "Actual revenue"), value: L("2 440,16 $", "$2,440.16") },
      ],
    } },
    phases: { lines: [
      phase("10", L("Préparation et inventaire", "Preparation and inventory")),
      phase("11", L("Migration des dossiers et permissions", "Folder and permissions migration"), "10"),
      phase("12", L("Validation avec les ateliers", "Workshop validation")),
    ], total: 3 },
    tickets: { lines: [
      { id: ticket.id, name: ticketName, phase: "10", status: status.label, assigned: ["Ada River", "Robin Vale"], hours: hours(12, 6), tasks: [
        { id: "1", name: L("Valider l’inventaire", "Verify the inventory"), done: true },
        { id: "2", name: L("Vérifier les accès de l’atelier", "Verify workshop access"), done: false },
      ], tasks_total: 2 },
    ], total: 1 },
    schedule: { lines: [
      { id: "5", name: L("Validation de la migration", "Migration review"), who: "Ada River", start: scheduled(3), end: scheduled(3.05) },
      { id: "6", name: L("Contrôle des permissions", "Permissions check"), who: "Robin Vale", start: scheduled(5) },
    ], total: 2 },
  };
  const rawProducts = [
    { ...product, state: "connected", records: [
      { kind: "project", name: { en: "Project", fr: "Projet" }, plural: { en: "Projects", fr: "Projets" } },
      { kind: "project_ticket", name: { en: "Project ticket", fr: "Billet de projet" }, plural: { en: "Project tickets", fr: "Billets de projet" } },
      { kind: "member", name: { en: "Member", fr: "Membre" }, plural: { en: "Members", fr: "Membres" } },
    ] },
    { ...scheduleProduct, state: "connected", records: [
      { kind: "schedule_entry", name: { en: "Schedule entry", fr: "Entrée d’horaire" }, plural: { en: "Schedule entries", fr: "Entrées d’horaire" } },
    ] },
  ];
  const projectChat = recordMarkdown(title, project);
  const scheduleChat = recordMarkdown(cards.schedule_entry.title, schedule);
  const products = rawProducts.map((raw) => parsePersonProduct(raw)!);
  return { cards, sections, rawProducts, products, projectChat, scheduleChat, project, ticket };
}

export function respondToProject(url: URL, fixture: ReturnType<typeof projectConsole>) {
  const match = /^\/api\/me\/records\/([^/]+)\/(project|project_ticket|schedule_entry)\/([^/]+)(\/detail)?$/.exec(url.pathname);
  if (!match) return undefined;
  const kind = match[2] as keyof typeof fixture.cards;
  const card = fixture.cards[kind];
  if (card.product.id !== match[1] || card.id !== match[3]) return undefined;
  if (!match[4]) return answer(card);
  const section = url.searchParams.get("section") as keyof typeof fixture.sections;
  return fixture.sections[section];
}
