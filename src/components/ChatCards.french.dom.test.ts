// @vitest-environment happy-dom
// #10154: every word of a conversation card comes from the catalog, so the
// French interface shows no English. Product names stay as they are.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale, t } from "@/lib/i18n";
import en from "../locales/en.json";
import { StoreProvider, type Message } from "@/state/store";
import { CREDENTIAL_TARGETS } from "../../shared/credential-request";
import { parseWidgetInput } from "../../shared/widget";

vi.mock("@/lib/diagram-frame", () => ({
  renderDiagram: async () => { throw new Error("Parse error on line 2: got 'DIAMOND_START'"); },
}));

const { SecretRequestCard } = await import("./SecretRequestCard");
const { ApprovalFacts } = await import("./ApprovalFacts");
const { ApprovalCard, approvalCardOutcome } = await import("./ApprovalCard");
const { WidgetMessage } = await import("./widget/WidgetMessage");
const { ChartBlock } = await import("./ChartBlock");
const { MermaidDiagram } = await import("./ChatMarkdown");
const { ComposerAttachments } = await import("./ComposerAttachments");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("fr");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setLocale("en");
});

const show = async (element: ReactElement) => {
  await act(async () => { root.render(createElement(StoreProvider, { children: element })); });
};
/** The words a person reads or hears: text, placeholders, names and titles. */
const words = () => [
  host.textContent ?? "",
  ...[...host.querySelectorAll("[placeholder],[aria-label],[title]")].flatMap((node) =>
    ["placeholder", "aria-label", "title"].map((name) => node.getAttribute(name) ?? "")),
].join(" | ");

const target = CREDENTIAL_TARGETS.xaiApiKey;
const secretCard = (state: Record<string, unknown> = {}) => createElement(SecretRequestCard, {
  botId: "bot", threadId: "thread",
  message: {
    id: "secret", role: "bot", kind: "secret", at: 1,
    secret: {
      target: "xaiApiKey", label: target.label, placeholder: target.placeholder, helpUrl: target.helpUrl,
      // the sentence the server composes (server/routes/internal-integrations.ts)
      description: `${target.description} Pour le rapport Nimbus. Pepper can use it but never read it back.`,
      requestKey: "k", ...state,
    },
  } as Message,
});

describe("the key request card in French", () => {
  it("words the pending card, keeping the bot's own reason and the product name", async () => {
    await show(secretCard());
    const read = words();
    expect(read).toContain("Clé API xAI");
    expect(read).toContain("Pour le rapport Nimbus.");
    expect(read).toContain("Pepper");
    expect(read).toContain("Enregistrer de façon sécurisée");
    expect(read).toContain("Où obtenir cette clé");
    expect(read).toContain("jamais ajoutée au clavardage");
    expect(read).toContain("Pas maintenant");
    expect(read).not.toMatch(/Save securely|Where to get|Stored securely|Used by|can use it|Not now|API key/);
  });

  it("words the placeholder the server gives a custom secret", async () => {
    await show(secretCard({ target: "customSecret", label: "Acme", placeholder: "Paste the secret", helpUrl: "", reason: "Pour Nimbus", delivery: "ref" }));
    expect(words()).not.toContain("Paste the secret");
  });

  it.each([
    ["ref", "Pepper gets a one-use reference for Sagax's own tools and never sees it."],
    ["file", "Pepper's commands can read it from a private file for 24 hours; it is never added to chat."],
  ])("names a stopped custom secret by the bot's reason, delivery %s", async (delivery, note) => {
    // the description the server composes for a custom secret
    await show(secretCard({ target: "customSecret", label: "Acme", placeholder: "Paste the secret", helpUrl: "", reason: "Pour Nimbus.", delivery, description: `Pour Nimbus. ${note}`, stopped: true }));
    expect(host.querySelector("[title]")?.getAttribute("title")).toBe("Pour Nimbus.");
    expect(words()).not.toContain(note);
  });

  it.each([
    ["saved and resumed", { provided: true, resumed: true }],
    ["saved, waiting", { provided: true }],
    ["saved, resume failed", { provided: true, error: "Le moteur ne répond pas." }],
    ["declined, resume failed", { dismissed: true, error: "Le moteur ne répond pas." }],
    ["stopped", { stopped: true }],
    ["stopped after saving", { stopped: true, provided: true }],
    ["replaced", { superseded: true }],
  ])("words the line of a card %s", async (_name, state) => {
    await show(secretCard(state));
    expect(words()).not.toMatch(/saved securely|Saved|Stopped|Superseded|resum|Waiting|The key|credential|request was|API key/i);
  });
});

describe("the other conversation cards in French", () => {
  it("names the facts of an approval, and leaves a tool's own argument name", async () => {
    await show(createElement(ApprovalFacts, {
      tool: "send_invoice",
      view: { args: JSON.stringify({ recipient: "ada@example.com", subject: "Nimbus", due_date: "2027-01-15", file_path: "/a", ledger_code: "N-42" }) } as never,
    }));
    const facts = [...host.querySelectorAll("dt")].map((node) => node.textContent);
    expect(facts).toEqual(expect.arrayContaining(["Destinataire", "Objet", "Date d'échéance", "Chemin du fichier", "ledger code"]));
  });

  it("says how a team setup ended", () => {
    const outcome = (teamSetupRequest: object) => approvalCardOutcome({ answered: "allow", teamSetupRequest } as never);
    expect(outcome({ deletion: true })).toBe("Bot supprimé");
    expect(outcome({})).toBe("Équipe mise en place");
  });

  it("says how a department plan ended, and its undo", () => {
    const outcome = (departments: object, card: object = { answered: "allow" }, result?: object) =>
      approvalCardOutcome({ ...card, teamSetupRequest: { departments, result } } as never);
    expect(outcome({})).toBe("Départements réorganisés");
    expect(outcome({ undoDepartments: true })).toBe("Départements rétablis");
    expect(outcome({}, { expired: true }, { state: "cancelled" })).toBe("Changements aux départements non appliqués");
    expect(outcome({}, { expired: true })).toBe("Expirée. Demande une nouvelle proposition");
    expect(outcome({}, { answered: "deny" })).toBe("Annulé");
  });

  it("shows why a department undo was refused without opening the receipt", async () => {
    const text = "approval.departments.changed";
    await show(createElement(ApprovalCard, { threadId: "thread", message: { id: "undo", role: "bot", kind: "options", at: 1, card: {
      title: "", subtitle: "Ranger", options: [], requestId: "r", tool: "set_up_team", expired: true, held: en[text], heldCode: text,
      teamSetupRequest: { departments: { undoDepartments: true }, operations: [], newTeams: [], result: { state: "cancelled" } },
    } } as unknown as Message }));
    expect(host.textContent).toContain("Changements aux départements non appliqués");
    expect(host.textContent?.split(t(text))).toHaveLength(2);
    expect(t(text)).not.toBe(en[text]);
  });

  it("words the buttons of a product, and leaves a label the bot wrote", async () => {
    const parsed = parseWidgetInput({ type: "Card", children: [{ type: "Carousel", children: [
      { type: "Product", title: "Casque", url: "https://shop.example.com/a" },
      { type: "Product", title: "Micro", buyLabel: "Réserver" },
    ] }] });
    if (!parsed.ok) throw new Error(parsed.error);
    await show(createElement(WidgetMessage, {
      botId: "bot", threadId: "thread",
      message: { id: "w", role: "bot", kind: "widget", at: 1, widget: { v: 1, root: parsed.value } } as Message,
    }));
    const buttons = [...host.querySelectorAll("[data-widget-product] button, [data-widget-product] a")].map((node) => node.textContent?.trim());
    expect(buttons).toEqual(["Acheter", "Voir", "Réserver"]);
  });

  it("repeats a settled press as the bot labelled it", async () => {
    const parsed = parseWidgetInput({ type: "Card", children: [{ type: "Text", value: "Plan" }], confirm: { label: "View: the plan", action: { type: "plan.view" } } });
    if (!parsed.ok) throw new Error(parsed.error);
    await show(createElement(WidgetMessage, {
      botId: "bot", threadId: "thread",
      message: { id: "w", role: "bot", kind: "widget", at: 1, widget: { v: 1, root: parsed.value, settled: { ref: "confirm", label: "View: the plan", tone: "confirm", values: {}, at: 2 } } } as Message,
    }));
    expect(host.textContent).toContain("View: the plan");
  });

  it("says a broken chart in one sentence, the parser's words folded", async () => {
    await show(createElement(ChartBlock, { code: '{"type":"bar", "labels": ["a",' }));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Ce graphique n'a pas pu être tracé.");
    expect(host.querySelector('[data-technical-details="closed"]')).not.toBeNull();
    expect(host.textContent).not.toContain("JSON input");
  });

  it("says a broken diagram in one sentence, the parser's words folded", async () => {
    await show(createElement(MermaidDiagram, { code: "flowchart LR\n  A[Start --> B{{{" }));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Ce diagramme n'a pas pu être dessiné.");
    expect(host.textContent).not.toContain("DIAMOND_START");
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-technical-details] button")!.click(); });
    expect(host.textContent).toContain("DIAMOND_START");
  });

  it("labels the chips waiting in the composer", async () => {
    const noop = () => {};
    await show(createElement(ComposerAttachments, {
      items: [
        { kind: "paste", id: "p", text: "Nimbus", lines: 1, size: 6 },
        { kind: "file", id: "f", name: "a.txt", path: "/a.txt", size: 1 },
        { kind: "image", id: "i", name: "a.png", path: "/a.png", size: 1, previewUrl: "data:image/png;base64,AA==" },
      ] as never,
      onAdd: noop, onRemove: noop, onChangeCitation: noop, onDisplayInChatBox: noop, notice: null, onNotice: noop, uploadImage: async () => null, uploadFile: async () => null,
    }));
    const read = words();
    expect(read).toContain("COLLÉ");
    expect(read).toContain("1 ligne, 6 B");
    expect(read).toContain("FICHIER");
    expect(read).toContain("Retirer le texte collé");
    expect(read).toContain("Retirer le fichier");
    expect(read).not.toMatch(/PASTED|FILE|Remove|Preview/);
  });

  it("keeps every removal control reachable in a scrolling list of files", async () => {
    const noop = () => {};
    await show(createElement(ComposerAttachments, {
      items: Array.from({ length: 8 }, (_, i) => ({ kind: "file" as const, id: String(i), name: i + ".txt", path: "", size: 1 })),
      onAdd: noop, onRemove: noop, onChangeCitation: noop, onDisplayInChatBox: noop, notice: null, onNotice: noop, uploadImage: async () => null, uploadFile: async () => null,
    }));
    const list = host.querySelector("[data-composer-attachments]")!;
    expect(list.querySelectorAll("button")).toHaveLength(8);
    expect(list.classList).toContain("overflow-y-auto");
    expect(list.className).toMatch(/max-h-\[\d+dvh\]/);
  });

  it("reads a failed upload's reason in French and keeps the English words", async () => {
    const noop = () => {};
    await show(createElement(ComposerAttachments, {
      items: [
        { kind: "file", id: "empty", name: "empty.pdf", path: "", size: 0, uploading: false, uploadError: "empty file" },
        { kind: "file", id: "retry", name: "synthetic-report.pdf", path: "", size: 120 * 1024 ** 2, uploading: false, uploadError: t("composer.upload.interrupted") },
      ] as never,
      onAdd: noop, onRemove: noop, onChangeCitation: noop, onDisplayInChatBox: noop, notice: null, onNotice: noop, uploadImage: async () => null, uploadFile: async () => null,
    }));
    const read = words();
    expect(read).toContain("Connexion interrompue");
    expect(read).toContain("Fichier vide");
    expect(read).not.toContain("empty file");
    expect(read).toContain("Réessayer le téléversement");
    expect(read).not.toContain("Connection interrupted");
    expect(en["composer.upload.interrupted"]).toBe("Connection interrupted");
  });

  it("names the recurring connector facts of an approval in French", async () => {
    await show(createElement(ApprovalFacts, {
      tool: "acme_desk_query",
      view: { args: JSON.stringify({ fields: "id,dateStart", orderBy: "dateStart asc", pageSize: 25, resource: "service/tickets", operation: "create", topic: "preferences" }) } as never,
    }));
    const facts = [...host.querySelectorAll("dt")].map((node) => node.textContent);
    expect(facts).toEqual(expect.arrayContaining(["Champs", "Tri", "Taille de page", "Ressource", "Opération", "Sujet"]));
  });
});
