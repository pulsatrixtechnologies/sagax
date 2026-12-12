// #4507: the records a tool result names feed the conversation's seen list
// and give the bot one ready-made line; the end of the turn links a plain
// number the conversation read for exactly one kind and turns a link the
// person's product list does not know into text. Invented names only.
import { describe, expect, it } from "vitest";

import { parsePersonProducts } from "../../shared/person-products.ts";
import type { RecordsMetaGroup } from "../../shared/record-cards.ts";
import { createRecordLinks } from "./record-links.ts";
import { SEEN_RECORDS_PER_CONVERSATION, SeenRecords } from "./seen-records.ts";

const products = parsePersonProducts([
  { id: "nimbus_desk", name: "Nimbus Desk", state: "connected", records: [
    { kind: "ticket", name: { en: "Ticket", fr: "Billet" }, plural: { en: "Tickets", fr: "Billets" } },
    { kind: "project", name: { en: "Project", fr: "Projet" } },
  ] },
  { id: "plain_tool", name: "Plain Tool", state: "connected" },
]);
const ticket = (...ids: string[]): RecordsMetaGroup => ({ product: "nimbus_desk", kind: "ticket", records: ids.map((id) => ({ id, label: `#${id}` })), more: 0 });
const turn = (generation = "g1", threadId = "t1", principalId = "p-ada") => ({ threadId, generation, principalId });

function harness(list: typeof products | null = products) {
  const seen = new SeenRecords();
  const reads: string[] = [];
  const links = createRecordLinks({ seen, products: async (principalId) => { reads.push(principalId); return list; } });
  return { seen, links, reads };
}

// M-20261210-001: the relay now invites links on question cards too.
// Keep the wording exact so the outbound restriction stays in the prompt.
describe("records in a tool result", () => {
  it("gives the bot one line with the ready-made link, read with the person's own list", async () => {
    const h = harness();
    expect(await h.links.onRecords(turn(), [ticket("481516")])).toBe("In your chat reply or question card (never in a text, mail or message you send), link each record you name. Link: [#481516](sagax://record/nimbus_desk/ticket/481516)");
    expect(h.reads).toEqual(["p-ada"]);
    expect(h.seen.of("p-ada", "t1")).toEqual([{ product: "nimbus_desk", kind: "ticket", id: "481516", label: "#481516" }]);
  });

  it("gives the several-records line once per kind and turn", async () => {
    const h = harness();
    expect(await h.links.onRecords(turn("g1"), [ticket("1", "2")])).toBe("In your chat reply or question card (never in a text, mail or message you send), link each record you name. Link: [#<id>](sagax://record/nimbus_desk/ticket/<id>)");
    expect(await h.links.onRecords(turn("g1"), [ticket("3", "4")])).toBeNull();
    expect(await h.links.onRecords(turn("g2"), [ticket("5", "6")])).not.toBeNull();
    expect(h.seen.of("p-ada", "t1").map((item) => item.id)).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("says the sentence once per turn; a later line is the link form alone", async () => {
    const h = harness();
    expect(await h.links.onRecords(turn("g1"), [ticket("481516")])).toMatch(/^In your chat reply or question card/);
    expect(await h.links.onRecords(turn("g1"), [ticket("481517")])).toBe("Link: [#481517](sagax://record/nimbus_desk/ticket/481517)");
    const project: RecordsMetaGroup = { product: "nimbus_desk", kind: "project", records: [{ id: "9", label: "Migration" }], more: 0 };
    expect(await h.links.onRecords(turn("g1"), [ticket("1", "2"), project])).toBe("Link: [#<id>](sagax://record/nimbus_desk/ticket/<id>) Link: [Migration](sagax://record/nimbus_desk/project/9)");
    expect(await h.links.onRecords(turn("g2"), [ticket("481518")])).toMatch(/^In your chat reply or question card/);
  });

  it("adds nothing for a kind or a product the person's list does not describe, or when the list cannot be read", async () => {
    const h = harness();
    expect(await h.links.onRecords(turn(), [{ product: "plain_tool", kind: "ticket", records: [{ id: "1", label: "#1" }], more: 0 }])).toBeNull();
    expect(await h.links.onRecords(turn(), [{ product: "nimbus_desk", kind: "alert", records: [{ id: "1", label: "#1" }], more: 0 }])).toBeNull();
    expect(h.seen.of("p-ada", "t1")).toEqual([]);
    const none = harness(null);
    expect(await none.links.onRecords(turn(), [ticket("481516")])).toBeNull();
  });

  it("keeps what a conversation saw per person and conversation, at most 500", async () => {
    const h = harness();
    await h.links.onRecords(turn("g1", "t1", "p-ada"), [ticket("111111")]);
    await h.links.onRecords(turn("g1", "t2", "p-ada"), [ticket("222222")]);
    await h.links.onRecords(turn("g1", "t1", "p-ben"), [ticket("333333")]);
    expect(h.seen.of("p-ada", "t1").map((item) => item.id)).toEqual(["111111"]);
    expect(h.seen.of("p-ben", "t1").map((item) => item.id)).toEqual(["333333"]);
    const many = Array.from({ length: SEEN_RECORDS_PER_CONVERSATION + 20 }, (_, i) => String(500000 + i));
    for (let at = 0; at < many.length; at += 50) h.seen.add("p-ada", "t3", [ticket(...many.slice(at, at + 50))]);
    const kept = h.seen.of("p-ada", "t3");
    expect(kept).toHaveLength(SEEN_RECORDS_PER_CONVERSATION);
    expect(kept[0]!.id).toBe(many[20]);
  });
});

describe("the end of a bot's turn", () => {
  it("links a number the conversation read, and keeps no record content", async () => {
    const h = harness();
    await h.links.onRecords(turn(), [ticket("481516", "4821")]);
    const reply = h.links.finishReply("J'ai fermé le billet 481516 et le billet 4821; 481517 reste ouvert.", "p-ada", "t1");
    expect(reply).toBe("J'ai fermé le billet [481516](sagax://record/nimbus_desk/ticket/481516) et le billet [4821](sagax://record/nimbus_desk/ticket/4821); 481517 reste ouvert.");
    // another person's or another conversation's reply links nothing
    expect(h.links.finishReply("billet 481516", "p-ben", "t1")).toBe("billet 481516");
    expect(h.links.finishReply("billet 481516", "p-ada", "t2")).toBe("billet 481516");
  });

  it("links a number-like label seen for exactly one record, never a name of another turn or a shared label", async () => {
    const h = harness();
    const named = (kind: string, id: string, label: string): RecordsMetaGroup => ({ product: "nimbus_desk", kind, records: [{ id, label }], more: 0 });
    await h.links.onRecords(turn(), [named("ticket", "77", "INV-2026-0031"), named("ticket", "78", "Big Job 12"), named("project", "79", "PO-5521"), named("ticket", "80", "PO-5521")]);
    const reply = h.links.finishReply("La INV-2026-0031 est due, pas la INV-2026-00312 ni Big Job 12; PO-5521 aussi. `INV-2026-0031`", "p-ada", "t1");
    expect(reply).toBe("La [INV-2026-0031](sagax://record/nimbus_desk/ticket/77) est due, pas la INV-2026-00312 ni Big Job 12; PO-5521 aussi. `INV-2026-0031`");
    expect(h.links.finishReply(reply, "p-ada", "t1")).toBe(reply);
    expect(h.links.finishReply("INV-2026-0031", "p-ben", "t1")).toBe("INV-2026-0031");
  });

  it("gives each board, company and contact the turn listed its chip, and no chip to a number that is no record", async () => {
    const h = harness(parsePersonProducts([{ id: "nimbus_desk", name: "Nimbus Desk", state: "connected", records: [
      { kind: "board", name: { en: "Board", fr: "Tableau" } },
      { kind: "company", name: { en: "Company", fr: "Compagnie" } },
      { kind: "contact", name: { en: "Contact", fr: "Contact" } },
    ] }]));
    const listed = (kind: string, ...records: Array<[string, string]>): RecordsMetaGroup => ({ product: "nimbus_desk", kind, records: records.map(([id, label]) => ({ id, label })), more: 0 });
    await h.links.onRecords(turn("g1"), [listed("board", ["1", "Help Desk"], ["20", "Projects"])]);
    await h.links.onRecords(turn("g1"), [listed("company", ["250", "Acme Tools"]), listed("contact", ["77", "Ada Vale"])]);
    const text = "1: Help Desk (3 open)\n20: Projects\nAcme Tools: Ada Vale, 2 sites, 250 seats\nHelp Desk, Acme Tools and Ada Vale";
    expect(h.links.finishReply(text, "p-ada", "t1", "g1")).toBe([
      "1: [Help Desk](sagax://record/nimbus_desk/board/1) (3 open)",
      "20: [Projects](sagax://record/nimbus_desk/board/20)",
      "[Acme Tools](sagax://record/nimbus_desk/company/250): [Ada Vale](sagax://record/nimbus_desk/contact/77), 2 sites, 250 seats",
      "Help Desk, Acme Tools and Ada Vale",
    ].join("\n"));
    // a later turn that read nothing, another person, or no turn: a name stays text
    expect(h.links.finishReply(text, "p-ada", "t1", "g2")).toBe(text);
    expect(h.links.finishReply(text, "p-ada", "t1")).toBe(text);
    expect(h.links.finishReply(text, "p-ben", "t1", "g1")).toBe(text);
    // read again in the later turn, it links there
    await h.links.onRecords(turn("g2"), [listed("board", ["1", "Help Desk"])]);
    expect(h.links.finishReply("Help Desk, Projects", "p-ada", "t1", "g2")).toBe("[Help Desk](sagax://record/nimbus_desk/board/1), Projects");
  });

  it("does not link an id the conversation read for two kinds", async () => {
    const h = harness();
    await h.links.onRecords(turn(), [ticket("555123"), { product: "nimbus_desk", kind: "project", records: [{ id: "555123", label: "Migration" }], more: 0 }]);
    expect(h.links.finishReply("Le 555123 est prêt.", "p-ada", "t1")).toBe("Le 555123 est prêt.");
  });

  it("turns only a link that does not parse into its text, whatever the person's list holds", async () => {
    const h = harness();
    h.links.noteProducts("p-ada", products);
    const text = "[#1](sagax://record/nimbus_desk/ticket/1) et [#2](sagax://record/plain_tool/ticket/2) et [x](sagax://record/nimbus_desk/ticket/..)";
    const kept = "[#1](sagax://record/nimbus_desk/ticket/1) et [#2](sagax://record/plain_tool/ticket/2) et x";
    expect(h.links.finishReply(text, "p-ada", "t1")).toBe(kept);
    // after a restart (no list read yet) and without a person, nothing valid is lost
    expect(harness().links.finishReply(text, "p-ben", "t1")).toBe(kept);
    expect(h.links.finishReply(text, null, "t1")).toBe(kept);
    expect(h.links.finishReply("Rien à lier.", null, "t1")).toBe("Rien à lier.");
  });
});
