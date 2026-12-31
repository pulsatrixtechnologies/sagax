import { describe, expect, it } from "vitest";

import type { InboxApproval } from "../../shared/approvals-inbox.ts";
import { waitingItemsFrom } from "../../shared/waiting-items.ts";
import { handedRows, type HandedDeps, type HandedMessage } from "./handed-rows.ts";

const bot = { id: "nimbus", name: "Nimbus" };
const signIn = (extra: Record<string, unknown> = {}, id = "card", at = 20): HandedMessage =>
  ({ id, at, role: "bot", kind: "signin", signIn: { url: "https://example.com/", site: "example.com", place: "browser", ...extra } }) as HandedMessage;
const key = (extra: Record<string, unknown> = {}, id = "key", at = 20): HandedMessage =>
  ({ id, at, role: "bot", kind: "secret", secret: { target: "customSecret", label: "Acme token", description: "d", placeholder: "p", helpUrl: "", requestKey: "r", ...extra } }) as HandedMessage;
const asked = (person: string, at = 10): HandedMessage => ({ id: `line-${at}`, at, role: "user", sender: { id: person } }) as HandedMessage;

function deps(path: HandedMessage[], over: Partial<HandedDeps> = {}, viewer = "ada"): HandedDeps {
  return {
    rows: () => path.filter((message) => message.signIn || message.secret).map((message) => ({ threadId: "t1", message })),
    bot: () => bot,
    path: () => path,
    confidential: () => false,
    ownerId: () => "ada",
    conversationPerson: () => undefined,
    shared: () => true,
    isViewer: (person) => person === viewer,
    mayAnswer: () => true,
    place: () => ({}),
    project: (_threadId, message) => message,
    ...over,
  };
}

describe("work handed to a person", () => {
  it("lists an open sign-in once, as an item that needs them to act", () => {
    const rows = handedRows(deps([asked("ada"), signIn()]), []);
    expect(rows).toEqual([expect.objectContaining({
      key: "t1:handoff:card", requestId: "handoff:card", messageId: "card", threadId: "t1",
      botId: "nimbus", botName: "Nimbus", kind: "handoff", scope: "mine", at: 20, decidable: true, bulk: "special",
    })]);
    // the pinned row over the composer already has the card in the chat
    expect(waitingItemsFrom(rows, 30)).toEqual([]);
  });

  it("lists an open key or saved-login request", () => {
    expect(handedRows(deps([key()]), []).map((row) => row.kind)).toEqual(["handoff"]);
  });

  it.each([
    ["done", signIn({ done: true })],
    ["skipped", signIn({ cancelled: true })],
    ["replaced", signIn({ superseded: true })],
    ["answered in the chat", signIn({ answeredInChat: true })],
    ["stopped", signIn({ stopped: true })],
    ["provided", key({ provided: true })],
    ["declined", key({ dismissed: true })],
    ["replaced key", key({ superseded: true })],
    ["stopped key", key({ stopped: true })],
  ])("drops a card once it is %s", (_why, card) => {
    expect(handedRows(deps([card]), [])).toEqual([]);
  });

  it("drops a card left on an abandoned branch", () => {
    expect(handedRows(deps([signIn()], { path: () => [] }), [])).toEqual([]);
  });

  it("is for the person who asked, not the bot's owner or a colleague", () => {
    const path = [asked("grace", 5), asked("ada", 8), asked("grace", 10), signIn()];
    expect(handedRows(deps(path, {}, "grace"), [])).toHaveLength(1);
    expect(handedRows(deps(path, {}, "ada"), [])).toEqual([]);
  });

  it("in a room, is for the person whose work the card holds, whoever wrote last", () => {
    const over = { roomAsker: () => "ada" };
    expect(handedRows(deps([asked("ada", 5), asked("grace", 10), key()], over, "ada"), [])).toHaveLength(1);
    expect(handedRows(deps([asked("ada", 5), asked("grace", 10), key()], over, "grace"), [])).toEqual([]);
  });

  it("in a room, a card whose person cannot be named is for the bot's owner, never whoever wrote last", () => {
    const path = [asked("grace"), key()];
    expect(handedRows(deps(path, { roomAsker: () => null }, "ada"), [])).toHaveLength(1);
    expect(handedRows(deps(path, { roomAsker: () => null }, "grace"), [])).toEqual([]);
    // a card that says nothing keeps the last person who wrote before it
    expect(handedRows(deps(path, { roomAsker: () => undefined }, "grace"), [])).toHaveLength(1);
  });

  it("reads past a bot's line to the person, else the conversation's starter, else the owner", () => {
    const peer = { id: "peer", at: 15, role: "user", peerAsk: { name: "Echo" } } as HandedMessage;
    expect(handedRows(deps([asked("grace"), peer, signIn()], {}, "grace"), [])).toHaveLength(1);
    expect(handedRows(deps([signIn()], { conversationPerson: () => "grace" }, "grace"), [])).toHaveLength(1);
    expect(handedRows(deps([signIn()], {}, "ada"), [])).toHaveLength(1);
    expect(handedRows(deps([signIn()], {}, "grace"), [])).toEqual([]);
  });

  it("passes over a saved person and an asker who cannot answer in the run", () => {
    const path = [asked("eve"), key({ savedFor: "ada" }), signIn()];
    const access: Partial<HandedDeps> = {
      conversationPerson: () => "grace",
      mayAnswer: (_threadId, person) => !person || person === "grace",
    };
    expect(handedRows(deps(path, access, "grace"), []).map((row) => row.messageId)).toEqual(["key", "card"]);
    expect(handedRows(deps(path, access, "ada"), [])).toEqual([]);
  });

  it("follows the person a saved key belongs to", () => {
    const card = key({ savedFor: "grace" });
    expect(handedRows(deps([asked("ada"), card], {}, "grace"), [])).toHaveLength(1);
    expect(handedRows(deps([asked("ada"), card], {}, "ada"), [])).toEqual([]);
  });

  it("follows the person whose vault answers a saved-login request", () => {
    const card = key({ target: "vaultLogin", vault: { domain: "example.com", principalId: "grace" } });
    expect(handedRows(deps([asked("ada"), card], {}, "grace"), [])).toHaveLength(1);
    expect(handedRows(deps([asked("ada"), card], {}, "ada"), [])).toEqual([]);
  });

  it("keeps a confidential conversation to its owner and marks it", () => {
    const over = { confidential: () => true, place: () => ({ threadTitle: "Payroll" }) };
    expect(handedRows(deps([asked("grace"), signIn()], over, "grace"), [])).toEqual([]);
    const mine = handedRows(deps([asked("grace"), signIn()], over, "ada"), []);
    expect(mine[0]).toMatchObject({ confidential: true });
    expect(mine[0]).not.toHaveProperty("threadTitle");
  });

  it("is for the one person of a solo install, and needs someone who can answer it", () => {
    expect(handedRows(deps([signIn()], { shared: () => false }, "anyone"), [])).toHaveLength(1);
    expect(handedRows(deps([signIn()], { mayAnswer: () => false }), [])).toEqual([]);
    expect(handedRows(deps([signIn()], { bot: () => ({ ...bot, hidden: true }) }), [])).toEqual([]);
  });

  it("does not list again what a teammate's question already lists", () => {
    const listed = [{ threadId: "home", kind: "attention", message: { inputRequest: { threadId: "t1", question: "Waiting on the person: sign in to example.com" } } }] as unknown as InboxApproval[];
    expect(handedRows(deps([signIn()]), listed)).toEqual([]);
    const other = [{ threadId: "home", kind: "attention", message: { inputRequest: { threadId: "t1", question: "Which account?" } } }] as unknown as InboxApproval[];
    expect(handedRows(deps([signIn()]), other)).toHaveLength(1);
  });

  it("does not list again what a routine's report already lists", () => {
    const attention = { kind: "needs-you", routineRunId: "run", threadId: "t1", sourceMessageId: "reply", items: [{ text: "Sign in to example.com" }] };
    const listed = [{ threadId: "home", kind: "attention", message: { attention } }] as unknown as InboxApproval[];
    const reply = { id: "reply", at: 25, role: "bot" } as HandedMessage;
    expect(handedRows(deps([signIn(), reply]), listed)).toEqual([]);
    const unrelated = [{ ...listed[0], message: { attention: { ...attention, items: [{ text: "Review the report" }] } } }] as unknown as InboxApproval[];
    expect(handedRows(deps([signIn(), reply]), unrelated)).toHaveLength(1);
  });
});
