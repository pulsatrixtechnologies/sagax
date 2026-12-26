// "Me joindre" in a Teams channel: the person's own Workflows webhook. No
// network: fetch is a mock. Every address here is fake.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { composeReachText, type ReachOutbound } from "./channel.ts";
import { REACH_ME_SECRETS_FILE, ReachMeSecrets } from "./secrets.ts";
import { ReachTeamsChannel } from "./teams-channel.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const ADDRESS = "https://prod-12.westus.logic.azure.com/workflows/0123/triggers/manual/paths/invoke?sig=FAKEsignature";
const card: ReachOutbound = { person: "pr_a", botId: "bot_a", botName: "Nova", code: "KM3X", kind: "approval", title: "Run a command?", line: "rm build", confidential: false, needsKey: false, language: "en" };

function setup(status = 202) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-reach-channel-"));
  dirs.push(dir);
  const secrets = new ReachMeSecrets(dir, () => ({ kind: "key", key: Buffer.alloc(32, 7) }));
  const calls: Array<{ url: string; redirect?: string; body: any }> = [];
  const fetch = (async (url: string, init: { body: string; redirect?: string }) => {
    calls.push({ url, redirect: init.redirect, body: JSON.parse(init.body) });
    if (status === 0) throw new Error(`fetch failed for ${url}`);
    return new Response("", { status });
  }) as unknown as typeof globalThis.fetch;
  const channel = new ReachTeamsChannel({ secrets, language: () => "en", fetch });
  const words = (index: number) => (calls[index]!.body.attachments[0].content.body as Array<{ inlines: Array<{ text: string }> }>).map((block) => block.inlines[0]!.text).join("\n");
  return { dir, secrets, channel, calls, words };
}

describe("Reach me in a Teams channel", () => {
  it("an accepted address gets a confirmation at once, then the bot's cards; it is sealed", async () => {
    const { dir, channel, calls, words } = setup();
    expect(channel.channel().status("pr_a", "bot_a")).toMatchObject({ ready: false });
    expect(await channel.connect("pr_a", "bot_a", ADDRESS, "Nova")).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({ url: ADDRESS, redirect: "error", body: { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive" }] } });
    expect(words(0)).toContain("Nova");
    expect(channel.view("pr_a", "bot_a")).toEqual({ ready: true, connected: true });
    expect(channel.channel().status("pr_a", "bot_a")).toEqual({ ready: true });
    expect(await channel.channel().send(card)).toEqual({ ok: true });
    expect(words(1)).toContain("rm build");
    expect(words(1)).toContain("Answer in Sagax.");
    expect(words(1)).not.toContain("KM3X");
    expect(readFileSync(join(dir, REACH_ME_SECRETS_FILE), "utf8")).not.toContain("logic.azure.com");
    channel.disconnect("pr_a", "bot_a");
    expect(channel.view("pr_a", "bot_a")).toMatchObject({ connected: false });
  });

  it("refuses an address outside the accepted list before sending anything, and says why", async () => {
    const { channel, calls } = setup();
    const refused = await channel.connect("pr_a", "bot_a", "https://hooks.example.com/workflows/x?sig=y", "Nova");
    expect(refused).toMatchObject({ ok: false, status: 400 });
    expect(!refused.ok && refused.error).toContain("logic.azure.com");
    expect(calls).toHaveLength(0);
    expect(channel.view("pr_a", "bot_a")).toMatchObject({ connected: false });
  });

  it.each([[404, "404"], [0, "could not be reached"]])("a wrong address Teams does not take (%s) is said at once and not saved", async (status, words) => {
    const { channel } = setup(status);
    const result = await channel.connect("pr_a", "bot_a", ADDRESS, "Nova");
    expect(!result.ok && result.error).toContain(words);
    expect(!result.ok && result.error).not.toContain("FAKEsignature");
    expect(channel.view("pr_a", "bot_a")).toMatchObject({ connected: false });
  });

  it("a one-way message never asks for a reply code, in French too; a confidential card keeps its words", () => {
    const text = composeReachText({ ...card, kind: "question", title: "Which day?", line: "", language: "fr", oneWay: true });
    expect(text).toContain("Which day?");
    expect(text).toContain("Réponds dans Sagax.");
    expect(text).not.toContain("KM3X");
    expect(composeReachText({ ...card, confidential: true, oneWay: true })).not.toContain("rm build");
  });
});
