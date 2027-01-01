// End to end: a bot's Gmail server lists the account's send-as addresses. A
// draft from a verified alias gets its card and is handed to the bot; a draft
// from any other address is refused before any card.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import { launchVerificationServer, runControlOmb } from "../../scripts/control-omb.ts";

const FAKE_GMAIL = `
const readline = require("node:readline");
const answer = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const frame = JSON.parse(line);
  if (frame.method === "initialize") answer(frame.id, { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "gmail", version: "1" } });
  if (frame.method === "tools/list") answer(frame.id, { tools: ["send_email", "list_send_as"].map((name) => ({ name, inputSchema: { type: "object" } })) });
  if (frame.method === "tools/call") answer(frame.id, { content: [{ type: "text", text: JSON.stringify({ sendAs: [
    { sendAsEmail: "ada@acme.test", isPrimary: true, signature: "<p>" + "x".repeat(5000) + "</p>" },
    { sendAsEmail: "sales@acme.test", verificationStatus: "accepted" },
  ] }) }] });
});
`;

it("sends from a verified Gmail alias and refuses another account's address", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-gmail-"));
  const script = join(dir, "gmail.cjs");
  writeFileSync(script, FAKE_GMAIL);
  const fixture = await launchVerificationServer();
  const control = async (args: string[]) => await runControlOmb([...args, "--url", fixture.info.url]) as any;
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${fixture.info.url}${path}`, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as any };
  };
  try {
    const bot = (await control(["new-bot", "--name", "Courrielleur"])).bot;
    const threadId: string = bot.activeTaskId;
    const imported = await api("POST", "/api/mcp/servers/import", { json: JSON.stringify({ mcpServers: { gmail: { command: process.execPath, args: [script] } } }) });
    expect(imported.status).toBeLessThan(300);
    expect((await api("PATCH", "/api/mcp/servers/gmail", { enabled: true })).status).toBe(200);
    expect((await api("PATCH", `/api/bots/${bot.id}`, { mcpServers: ["gmail"] })).status).toBe(200);
    // a mail server under another name that does not answer: no sender passes
    const silent = await api("POST", "/api/mcp/servers/import", { json: JSON.stringify({ mcpServers: { "work-mail": { command: process.execPath, args: [join(dir, "missing.cjs")] } } }) });
    expect(silent.status).toBeLessThan(300);
    expect((await api("PATCH", "/api/mcp/servers/work-mail", { enabled: true })).status).toBe(200);
    expect((await api("PATCH", `/api/bots/${bot.id}`, { mcpServers: ["gmail", "work-mail"] })).status).toBe(200);
    const draft = { to: ["marie@example.com"], subject: "Hello", body: "Hi" };
    expect(await api("POST", `/api/threads/${threadId}/email-drafts`, { draft: { ...draft, from: "eve@other.test" }, draftKey: "silent", connector: { kind: "bot", id: "work-mail" } }))
      .toMatchObject({ status: 400, body: { code: "sender_unchecked" } });
    const ask = (from: string, draftKey: string) => api("POST", `/api/threads/${threadId}/email-drafts`, { draft: { ...draft, from }, draftKey, connector: { kind: "bot", id: "gmail" } });

    const refused = await ask("eve@other.test", "other");
    expect(refused).toMatchObject({ status: 400, body: { code: "sender_not_verified" } });
    expect((await api("GET", `/api/threads/${threadId}/email-drafts/other`)).body.send).toBeNull();

    const asked = await ask("sales@acme.test", "alias");
    expect(asked.status).toBe(201);
    const rows = (await api("GET", `/api/threads/${threadId}/messages?limit=80`)).body.messages;
    const card = rows.find((row: any) => row.card?.requestId === asked.body.requestId).card;
    expect(card.emailSendRequest.draft.from).toBe("sales@acme.test");
    expect(card.subtitle).toContain("sales@acme.test");
    // the send's state belongs to its sender: another From has none yet
    const state = async (query: string) => (await api("GET", `/api/threads/${threadId}/email-drafts/alias${query}`)).body.send;
    expect(await state("?from=eve%40other.test")).toBeNull();
    expect(await state("?from=")).toBeNull();
    expect(await state("?from=Sales%20%3Csales%40ACME.test%3E")).toMatchObject({ status: "pending" });
    expect(await state("")).toMatchObject({ status: "pending" });
    // the same draft without a From and with one are two sends, either way round
    const send = async (from: string, key: string) => {
      const made = await api("POST", `/api/threads/${threadId}/email-drafts`, { draft: { ...draft, ...(from ? { from } : {}) }, draftKey: key, connector: { kind: "bot", id: "gmail" } });
      expect(made.status).toBe(201);
      return made.body.requestId as string;
    };
    const shown = async (from: string, key: string) =>
      (await api("GET", `/api/threads/${threadId}/email-drafts/${key}?from=${encodeURIComponent(from)}`)).body.send?.requestId ?? null;
    for (const [first, second, key] of [["", "sales@acme.test", "plain-first"], ["sales@acme.test", "", "alias-first"]] as const) {
      const one = await send(first, key);
      expect(await shown(first, key)).toBe(one);
      expect(await shown(second, key)).toBeNull();
      const two = await send(second, key);
      expect(await shown(second, key)).toBe(two);
      expect(await shown(first, key)).toBe(one);
    }
    const change = (requestId: string, from?: string) => api("POST", `/api/threads/${threadId}/email-drafts`, {
      botId: bot.id, requestId, action: from ? "changeSender" : "senderOptions", from,
    });
    const original = await send("", "switch");
    const lookup = async () => (await api("GET", `/api/threads/${threadId}/email-drafts/switch?from=`)).body.send;
    expect(await lookup()).toMatchObject({ requestId: original, from: "ada@acme.test" });
    expect(await change(original)).toMatchObject({ status: 200, body: { addresses: ["ada@acme.test", "sales@acme.test"] } });
    expect(await change(original, "eve@other.test")).toMatchObject({ status: 400, body: { code: "sender_not_verified" } });
    const switched = await change(original, "sales@acme.test");
    expect(switched.status).toBe(200);
    expect(switched.body.requestId).not.toBe(original);
    const stale = await api("POST", `/api/threads/${threadId}/respond`, { requestId: original, behavior: "allow" });
    expect(stale.status).toBeGreaterThanOrEqual(400);
    expect(await lookup()).toMatchObject({ requestId: switched.body.requestId, from: "sales@acme.test", status: "pending" });
    const messages = (await api("GET", `/api/threads/${threadId}/messages?limit=80`)).body.messages;
    const updated = messages.find((row: any) => row.card?.requestId === switched.body.requestId).card;
    expect(updated.emailSendRequest.senderRevision).toBe(1);
    expect(updated.subtitle).toContain("sales@acme.test");
    expect(updated.emailSendRequest.draft).toMatchObject({ ...draft, from: "sales@acme.test" });
    expect(await change(original, "ada@acme.test")).toMatchObject({ status: 409 });
    // a list that cannot be read says so: the card asks for it again later
    writeFileSync(script, FAKE_GMAIL.replace("text: JSON", "text: \"Busy\" + JSON"));
    expect(await change(switched.body.requestId)).toMatchObject({ status: 200, body: { addresses: [], unchecked: true } });
    writeFileSync(script, FAKE_GMAIL.replace("accepted", "pending"));
    const revoked = await api("POST", `/api/threads/${threadId}/respond`, { requestId: switched.body.requestId, behavior: "allow" });
    expect(revoked).toMatchObject({ status: 400, body: { code: "sender_not_verified" } });
    writeFileSync(script, FAKE_GMAIL);
    const allowed = await api("POST", `/api/threads/${threadId}/respond`, { requestId: asked.body.requestId, behavior: "allow" });
    expect(allowed).toMatchObject({ status: 200, body: { send: "handed-off" } });
    expect(await change(asked.body.requestId, "ada@acme.test")).toMatchObject({ status: 409 });
  } finally {
    await fixture.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 90_000);
