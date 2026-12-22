// A draft's From address on a bot's Gmail connector: only an address that
// account's own send-as list marks verified may be the sender.
import { describe, expect, it, vi } from "vitest";

import { checkEmailSender, verifiedSenders } from "./gmail-senders.ts";
import { createEmailSendPasses } from "./email-draft-send.ts";
import { emailDraftKey, emailSendInstruction, emailSendSummary, normalizeDraftForSend, type EmailDraftToSend } from "../../shared/email-draft-send.ts";

const LIST = JSON.stringify({
  sendAs: [
    { sendAsEmail: "ada@acme.test", isPrimary: true },
    { sendAsEmail: "Sales@acme.test", verificationStatus: "accepted" },
    { sendAsEmail: "later@acme.test", verificationStatus: "pending" },
  ],
});
const gmail = { kind: "bot" as const, id: "gmail", label: "gmail" };
const servers = { gmail: { command: "x", args: [], env: {} } };
const deps = (list: string | null = LIST, tools = ["send_email", "list_send_as"]) => ({
  probe: vi.fn(async () => ({ ok: true as const, tools: tools.map((name) => ({ name })) })),
  read: vi.fn(async () => list),
});
const check = (from: string, d = deps(), connector = gmail, disabled: Record<string, string[]> = {}) =>
  checkEmailSender({ connector, from, servers, disabled }, d);

describe("verifiedSenders", () => {
  it("keeps the primary address and accepted aliases only", () => {
    expect(verifiedSenders(LIST)).toEqual(["ada@acme.test", "sales@acme.test"]);
    expect(verifiedSenders("Found 2 addresses")).toBeNull();
  });
});

describe("checkEmailSender", () => {
  it("lets a verified alias be the sender and refuses another account's address", async () => {
    expect(await check("sales@acme.test")).toEqual({ from: "sales@acme.test" });
    expect(await check("eve@other.test")).toMatchObject({ code: "sender_not_verified" });
    expect(await check("later@acme.test")).toMatchObject({ code: "sender_not_verified" });
  });

  it("refuses a Gmail sender it cannot check", async () => {
    expect(await check("sales@acme.test", deps(LIST, ["send_email"]))).toMatchObject({ code: "sender_unchecked" });
    expect(await check("sales@acme.test", deps(null))).toMatchObject({ code: "sender_unchecked" });
    const off = deps();
    expect(await check("sales@acme.test", off, gmail, { gmail: ["list_send_as"] })).toMatchObject({ code: "sender_unchecked" });
    expect(off.read).not.toHaveBeenCalled();
  });

  it("leaves another kind of mail connector as it was", async () => {
    const outlook = { kind: "bot" as const, id: "outlook", label: "outlook" };
    expect(await check("sales@acme.test", deps(LIST, ["send_email"]), outlook)).toEqual({});
    expect(await checkEmailSender({ connector: { kind: "smtp", label: "server" }, from: "sales@acme.test", servers, disabled: {} }, deps())).toEqual({});
  });
});

describe("a draft with a sender", () => {
  const draft: EmailDraftToSend = { to: ["marie@example.com"], cc: [], bcc: [], subject: "Hello", body: "Hi", from: "sales@acme.test" };
  const call = (extra: Record<string, unknown>) => JSON.stringify({ to: "marie@example.com", subject: "Hello", body: "Hi", ...extra });
  const take = (approved: EmailDraftToSend, input: string) => {
    const passes = createEmailSendPasses();
    passes.grant("t", "b", "r", approved, gmail);
    return passes.take("t", "b", "mcp__gmail__send_email", input);
  };

  it("keeps the plain sender address, named on the card and to the bot", () => {
    expect(normalizeDraftForSend({ ...draft, from: "Sales <sales@ACME.test>" })).toMatchObject({ draft: { from: "sales@acme.test" } });
    expect(emailSendSummary(draft, gmail, "en")).toContain("from sales@acme.test");
    expect(emailSendInstruction(draft, gmail, "en")).toContain("From: sales@acme.test");
  });

  it("keeps the key earlier sends were recorded under, which never counted From", () => {
    const { from: _from, ...plain } = draft;
    expect(emailDraftKey(draft)).toBe(emailDraftKey(plain));
  });

  it("passes only a send from the approved sender", () => {
    expect(take(draft, call({ from_email: "sales@acme.test" }))).toEqual({ requestId: "r" });
    expect(take(draft, call({ from: "Sales@acme.test" }))).toEqual({ requestId: "r" });
    expect(take(draft, call({}))).toBeNull();
    expect(take(draft, call({ from_email: "eve@other.test" }))).toBeNull();
    const { from: _from, ...plain } = draft;
    expect(take(plain, call({ from_email: "sales@acme.test" }))).toBeNull();
  });
});
