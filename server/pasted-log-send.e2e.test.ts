// #5954, end to end: a 35,000-line log pasted into a chat. Folded into the
// words it is one request the send route will not read, and it now answers with
// a code the app words. Sent the way the composer sends it, as an uploaded
// file, the message goes through and the bot is told to open the whole file.
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../scripts/verification-server.ts";
import { pastedTextFile, pastedTextNeedsFile } from "../src/lib/composer-attachments.ts";

describe("a pasted log in a chat", () => {
  let session: VerificationServer;
  let prompts: string;
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${session.info.url}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json().catch(() => null) as any };
  };
  const upload = async (name: string, type: string, data: Uint8Array) => {
    const response = await fetch(`${session.info.url}/api/files?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "content-type": type },
      body: data,
    });
    return { status: response.status, body: await response.json().catch(() => null) as any };
  };
  const promptsSeen = () => existsSync(prompts)
    ? readFileSync(prompts, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.stringify(JSON.parse(line)))
    : [];

  beforeAll(async () => {
    prompts = join(tmpdir(), `sagax-pasted-log-prompts-${process.pid}-${Date.now()}.jsonl`);
    session = await launchVerificationServer({
      ...process.env,
      FAKE_CLAUDE_PROMPTS: prompts,
      FAKE_CLAUDE_REPLIES: JSON.stringify(["Read it."]),
    });
  }, 60_000);

  afterAll(async () => { await session?.close(); });

  it("refuses the whole log in the words, and takes it as a file the bot opens", async () => {
    const pasted = "2026-12-02 07:14:22 INFO worker-3 handled a request in 12ms\n".repeat(35_000);
    // the composer's own decision: too big to ride inside one request
    expect(pastedTextNeedsFile(pasted)).toBe(true);
    const bot = (await api("POST", "/api/bots", {})).body.bot;

    // folded into the words: refused, with a code the app can word
    const inline = await api("POST", `/api/bots/${bot.id}/messages`, { text: `look\n\n<pasted-text index="1">\n${pasted}\n</pasted-text>` });
    expect(inline.status).toBe(413);
    expect(inline.body).toMatchObject({ error: "body too large", code: "body_too_large" });

    // as a file: the upload the composer starts, then the send it makes
    const file = pastedTextFile(pasted);
    const saved = await upload(file.name, file.type, new Uint8Array(await file.arrayBuffer()));
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ name: "pasted text.txt", bytes: pasted.length });
    expect(typeof saved.body.path).toBe("string");

    const before = promptsSeen().length;
    const sent = await api("POST", `/api/bots/${bot.id}/messages`, {
      text: `look\n\n<attached-file path="${saved.body.path}" name="${saved.body.name}" />`,
    });
    expect(sent.status).toBeLessThan(300);
    await expect.poll(() => promptsSeen().slice(before).join("\n"), { timeout: 30_000 })
      .toContain("pasted text.txt");
  }, 90_000);
});
