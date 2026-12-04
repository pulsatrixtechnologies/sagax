// A computer shared with a colleague, set to Ask every time, and a person
// with two computers: who is asked (D-20261202-014), how often,
// and which computer serves when one sleeps or refuses.
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DesktopBridges } from "./desktop-bridge.ts";
import { DesktopLocalModels, injectHostId } from "./desktop-local-models.ts";
import { beginDeviceAskTurn, desktopModelApiKey, withDesktopModelPerson } from "./desktop-model-grant.ts";
import { createMediaSourcesFor } from "../media/provider-sources.ts";
import { personWord } from "../people/person-words.ts";

const owner = "pr_demo_owner";
const colleague = "pr_demo_colleague";
/** A second person who publishes a computer of their own. */
const neighbour = "pr_demo_neighbour";
const endpoint = "deskdemo";
const secret = "d".repeat(64);
const capabilities = { shell: false, files: false, fetch: false, browser: false, computer: false, localVm: false, localModels: true, localMedia: true, localChatStream: true };
const ok = { localModel: { status: 200, contentType: "application/json", body: "{\"ok\":true}" } };

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-shared-computer-"));
  let now = Date.now();
  const bridges = new DesktopBridges((session) => session.startsWith(neighbour) ? neighbour : owner, () => now);
  const models = new DesktopLocalModels(dir, bridges, () => "", () => [], () => now, (person) => person === colleague ? "fr" : "en");
  cleanups.push(() => { models.close(); bridges.close(); rmSync(dir, { recursive: true, force: true }); });
  await models.listen();
  for (const person of [owner, neighbour]) expect(models.update(person, { endpoints: [{ id: endpoint, label: "Demo server", baseUrl: "http://127.0.0.1:4100/v1" }] }).ok).toBe(true);
  /** A computer of `person` that publishes `published` (the chat, voice, hearing and image models by default). */
  const connect = (name: string, caps: Record<string, boolean> = capabilities, person = owner, published = ["demo-chat", "demo-voice", "demo-hearing", "demo-image"]) => {
    const id = randomUUID();
    const session = `${person}-session-${id}`;
    now++;
    bridges.register({ id, name, platform: "darwin", attachmentsDir: dir, capabilities: caps as typeof capabilities }, session, secret);
    const details = [
      { id: "demo-chat", contextLength: 1_000_000 },
      { id: "demo-chat-small", contextLength: 8_000 },
      { id: "demo-voice", capabilities: ["audio.speech"] },
      { id: "demo-hearing", capabilities: ["audio.transcriptions"] },
      { id: "demo-image", capabilities: ["images.generations"] },
      { id: "demo-image-draft", capabilities: ["images.generations"] },
    ].filter((row) => published.includes(row.id));
    expect(models.publish(person, { endpoints: [{ id: endpoint, models: published, details }] }, id).ok).toBe(true);
    return { id, session };
  };
  const ask = vi.fn(async () => true);
  bridges.setAskHook(ask);
  const baseOf = (person: string) => `http://127.0.0.1:${models.portNumber()}/d/${injectHostId(person, endpoint)}/v1`;
  const key = (person: string, desktopId?: string, context?: { botId: string; threadId: string }) => withDesktopModelPerson(person, desktopModelApiKey, desktopId, context);
  const send = (token: string, path: string, body?: string | FormData, on = owner) => fetch(`${baseOf(on)}${path}`, body === undefined
    ? { headers: { authorization: `Bearer ${token}` } }
    : { method: "POST", headers: { authorization: `Bearer ${token}`, ...(typeof body === "string" ? { "content-type": "application/json" } : {}) }, body });
  /** Answer the next `count` jobs of one computer; the jobs' paths in order. */
  const answer = async (desktop: { id: string; session: string }, count = 1) => {
    const paths: string[] = [];
    for (let index = 0; index < count; index++) {
      const job = await bridges.poll(desktop.id, desktop.session, secret, 5_000);
      if (!job) throw new Error("The computer received no request");
      paths.push(String(job.operation.http_path));
      bridges.complete(desktop.id, desktop.session, secret, job.id, ok);
    }
    return paths;
  };
  const idle = async (desktop: { id: string; session: string }) => expect(await bridges.poll(desktop.id, desktop.session, secret, 0)).toBeNull();
  /** The media sources of `person`, resolved as the image tool and the voice resolve them. */
  const sources = createMediaSourcesFor({
    organization: true, instances: () => [], server: () => null, orgMeansForMembers: () => false,
    computer: (person) => models.mediaEndpoints(person),
  });
  return { bridges, models, connect, ask, key, send, answer, idle, sources, baseOf, setNow: (value: number) => { now = value; }, now: () => now };
}

describe("a computer shared with a colleague, set to Ask every time (D-20261202-014)", () => {
  it("serves the colleague's chat turn, avatar and voice with no card", async () => {
    const { bridges, models, connect, ask, key, send, answer, idle } = await setup();
    const desktop = connect("Demo computer");
    models.update(owner, { shareWith: { people: [colleague], teams: [] } });
    bridges.setAccess(owner, desktop.id, "ask");
    const turn = key(colleague, undefined, { botId: "colleague-bot", threadId: "colleague-thread" });
    const [chat, chatPaths] = await Promise.all([send(turn, "/chat/completions", "{\"model\":\"demo-chat\"}"), answer(desktop)]);
    expect(chat.status).toBe(200);
    expect(chatPaths).toEqual(["/chat/completions"]);
    // a direct avatar request (no bot), then a voice in a bot's meeting
    const avatar = key(colleague, desktop.id);
    const [image] = await Promise.all([send(avatar, "/images/generations", "{\"model\":\"demo-image\"}"), answer(desktop)]);
    expect(image.status).toBe(200);
    const meeting = key(colleague, desktop.id, { botId: "colleague-bot", threadId: "meeting-thread" });
    const [voice] = await Promise.all([send(meeting, "/audio/speech", "{\"model\":\"demo-voice\"}"), answer(desktop)]);
    expect(voice.status).toBe(200);
    expect(ask).not.toHaveBeenCalled();
    await idle(desktop);
  });

  it("raises one card for the owner's whole local turn, never one per request", async () => {
    const { bridges, connect, ask, key, send, answer, idle } = await setup();
    const desktop = connect("Demo computer");
    bridges.setAccess(owner, desktop.id, "ask");
    let allow!: (value: boolean) => void;
    ask.mockImplementationOnce(() => new Promise<boolean>((resolve) => { allow = resolve; }));
    const context = { botId: "owner-bot", threadId: "owner-thread" };
    const turn = key(owner, undefined, context);
    const requests = Promise.all([
      send(turn, "/models"),
      send(turn, "/chat/completions", "{\"model\":\"demo-chat\"}"),
      send(turn, "/chat/completions", "{\"model\":\"demo-chat\",\"step\":2}"),
    ]);
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    await idle(desktop);
    allow(true);
    const [responses, paths] = await Promise.all([requests, answer(desktop, 3)]);
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(paths.sort()).toEqual(["/chat/completions", "/chat/completions", "/models"]);
    // later steps of the same turn ask nothing more
    const [later] = await Promise.all([send(turn, "/chat/completions", "{\"model\":\"demo-chat\",\"step\":3}"), answer(desktop)]);
    expect(later.status).toBe(200);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith({ person: owner, device: expect.objectContaining({ name: "Demo computer" }), context });
    // a declined card holds for the turn: refused, with no second card
    ask.mockResolvedValue(false);
    const declined = key(owner, undefined, { botId: "owner-bot", threadId: "next-thread" });
    expect((await send(declined, "/chat/completions", "{\"model\":\"demo-chat\"}")).status).toBe(403);
    expect((await send(declined, "/models")).status).toBe(403);
    expect(ask).toHaveBeenCalledTimes(2);
    await idle(desktop);
  });

  it("raises one card for a turn's chat request and the two images it makes, and a new card for the next turn", async () => {
    const { bridges, connect, ask, key, send, answer, idle, sources, baseOf } = await setup();
    const desktop = connect("Demo computer");
    bridges.setAccess(owner, desktop.id, "ask");
    const turn = { botId: "owner-bot", threadId: "owner-thread" };
    // an image the bot makes in this turn: its own grant, issued when the source is tried
    const image = async () => {
      const [source] = await sources(owner, "images", turn);
      expect(source!.baseUrl).toBe(baseOf(owner));
      return send(source!.key!, "/images/generations", "{\"model\":\"demo-image\"}");
    };
    const chat = key(owner, undefined, beginDeviceAskTurn(turn.botId, turn.threadId));
    const [responses, paths] = await Promise.all([
      Promise.all([send(chat, "/chat/completions", "{\"model\":\"demo-chat\"}"), image(), image()]),
      answer(desktop, 3),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(paths.sort()).toEqual(["/chat/completions", "/images/generations", "/images/generations"]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith({ person: owner, device: expect.objectContaining({ name: "Demo computer" }), context: turn });
    // the conversation's next turn asks again, once, and its refusal holds for its images too
    ask.mockResolvedValue(false);
    const next = key(owner, undefined, beginDeviceAskTurn(turn.botId, turn.threadId));
    const refused = await send(next, "/chat/completions", "{\"model\":\"demo-chat\"}");
    expect(refused.status).toBe(403);
    expect(await refused.text()).toBe(personWord("en", "localModels.computerRefused"));
    expect((await image()).status).toBe(403);
    expect((await image()).status).toBe(403);
    expect(ask).toHaveBeenCalledTimes(2);
    await idle(desktop);
  });

  it("serves the writer's owner-paid turn with no card for chat, image, speech or transcription (D-20261203-022)", async () => {
    const { bridges, connect, ask, key, send, answer, idle, sources } = await setup();
    const desktop = connect("Demo computer");
    bridges.setAccess(owner, desktop.id, "ask");
    const turn = beginDeviceAskTurn("owner-bot", "colleague-conversation", owner);
    const [image] = await sources(owner, "images", turn);
    const [voice] = await sources(owner, "speech", turn);
    const [hearing] = await sources(owner, "transcription", turn);
    const clip = new FormData();
    clip.set("model", "demo-hearing");
    clip.set("file", new Blob([new Uint8Array([1, 2, 3])], { type: "audio/wav" }), "clip.wav");
    const [served, paths] = await Promise.all([
      Promise.all([
        send(key(owner, undefined, turn), "/chat/completions", JSON.stringify({ model: "demo-chat" })),
        send(image!.key!, "/images/generations", JSON.stringify({ model: "demo-image" })),
        send(voice!.key!, "/audio/speech", JSON.stringify({ model: "demo-voice" })),
        send(hearing!.key!, "/audio/transcriptions", clip),
      ]),
      answer(desktop, 4),
    ]);
    expect(served.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    expect(paths.sort()).toEqual(["/audio/speech", "/audio/transcriptions", "/chat/completions", "/images/generations"]);
    expect(ask).not.toHaveBeenCalled();
    await idle(desktop);
  });

  it("asks once when the owner takes the next turn after paying for a writer", async () => {
    const { bridges, connect, ask, key, send, answer, idle } = await setup();
    const desktop = connect("Demo computer");
    bridges.setAccess(owner, desktop.id, "ask");
    const paid = beginDeviceAskTurn("owner-bot", "demo-room", owner);
    const turn = beginDeviceAskTurn(paid.botId, paid.threadId);
    const grant = key(owner, undefined, turn);
    const [served] = await Promise.all([
      Promise.all([send(grant, "/chat/completions", JSON.stringify({ model: "demo-chat" })), send(grant, "/models")]),
      answer(desktop, 2),
    ]);
    expect(served.map((response) => response.status)).toEqual([200, 200]);
    expect(ask).toHaveBeenCalledExactlyOnceWith({ person: owner, device: expect.objectContaining({ name: "Demo computer" }), context: turn });
    await idle(desktop);
  });

  it("keeps a writer's unpaid turn out of the owner's unshared computer", async () => {
    const { bridges, connect, ask, key, send, idle } = await setup();
    const desktop = connect("Demo computer");
    bridges.setAccess(owner, desktop.id, "ask");
    const turn = beginDeviceAskTurn("owner-bot", "colleague-conversation");
    const refused = await send(key(colleague, undefined, turn), "/chat/completions", JSON.stringify({ model: "demo-chat" }));
    expect(refused.status).toBe(403);
    expect(ask).not.toHaveBeenCalled();
    await idle(desktop);
  });

  it("refuses everyone on a computer set to Never allow", async () => {
    const { bridges, models, connect, ask, key, send, idle } = await setup();
    const desktop = connect("Demo computer");
    models.update(owner, { shareWith: { people: [colleague], teams: [] } });
    bridges.setAccess(owner, desktop.id, "never");
    for (const person of [owner, colleague]) {
      const turn = key(person, undefined, { botId: `${person}-bot`, threadId: "thread" });
      expect((await send(turn, "/chat/completions", "{\"model\":\"demo-chat\"}")).status).not.toBe(200);
      expect((await send(key(person, desktop.id), "/images/generations", "{\"model\":\"demo-image\"}")).status).not.toBe(200);
    }
    const paid = beginDeviceAskTurn("owner-bot", "colleague-conversation", owner);
    expect((await send(key(owner, undefined, paid), "/chat/completions", JSON.stringify({ model: "demo-chat" }))).ok).toBe(false);
    expect((await send(key(owner, desktop.id, paid), "/images/generations", JSON.stringify({ model: "demo-image" }))).ok).toBe(false);
    expect(models.mediaEndpoints(colleague)).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
    await idle(desktop);
  });

  it("says a computer turned to Never allow while its card waited, in the catalog's words", async () => {
    const { bridges, connect, ask, key, send, idle } = await setup();
    const desktop = connect("Demo computer");
    bridges.setAccess(owner, desktop.id, "ask");
    let allow!: (value: boolean) => void;
    ask.mockImplementationOnce(() => new Promise<boolean>((resolve) => { allow = resolve; }));
    const waiting = send(key(owner, undefined, beginDeviceAskTurn("owner-bot", "owner-thread")), "/chat/completions", "{\"model\":\"demo-chat\"}");
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    bridges.setAccess(owner, desktop.id, "never");
    allow(true);
    const refused = await waiting;
    expect(refused.status).toBe(403);
    expect(await refused.text()).toBe(personWord("en", "localModels.proxy.computerNever"));
    expect(personWord("fr", "localModels.proxy.computerNever")).not.toBe(personWord("en", "localModels.proxy.computerNever"));
    expect(personWord("fr", "localModels.computerRefused")).not.toBe(personWord("en", "localModels.computerRefused"));
    await idle(desktop);
  });
});

describe("what a colleague can reach on a shared computer", () => {
  it("serves a grant only on the endpoints of the owner of the computer it was issued for", async () => {
    const { models, connect, key, send, answer, idle } = await setup();
    const desktop = connect("Demo computer");
    const other = connect("Demo studio", capabilities, neighbour);
    for (const person of [owner, neighbour]) models.update(person, { shareWith: { people: [colleague], teams: [] } });
    // issued for the owner's computer: it serves there, and nowhere on the neighbour's
    const grant = key(colleague, desktop.id);
    const [mine] = await Promise.all([send(grant, "/images/generations", "{\"model\":\"demo-image\"}"), answer(desktop)]);
    expect(mine.status).toBe(200);
    expect((await send(grant, "/images/generations", "{\"model\":\"demo-image\"}", neighbour)).status).toBe(403);
    expect((await send(grant, "/models", undefined, neighbour)).status).toBe(403);
    // the colleague's own grant for the neighbour's computer serves there
    const [theirs] = await Promise.all([send(key(colleague, other.id), "/images/generations", "{\"model\":\"demo-image\"}", neighbour), answer(other)]);
    expect(theirs.status).toBe(200);
    await idle(desktop);
    await idle(other);
  });

  it("refuses a model the server does not publish for that use: image, voice and transcription", async () => {
    const { models, connect, key, send, answer, idle } = await setup();
    const desktop = connect("Demo computer");
    models.update(owner, { shareWith: { people: [colleague], teams: [] } });
    const audio = (model?: string, twice?: string) => {
      const form = new FormData();
      if (model) form.set("model", model);
      if (twice) form.append("model", twice);
      form.set("file", new Blob([new Uint8Array([1, 2, 3])], { type: "audio/wav" }), "clip.wav");
      return form;
    };
    for (const person of [owner, colleague]) {
      const grant = key(person, desktop.id);
      // a chat model, another use's model, a model the server never listed, and no model at all
      for (const model of ["demo-chat", "demo-voice", "demo-unlisted"]) {
        expect((await send(grant, "/images/generations", JSON.stringify({ model, prompt: "An owl" }))).status).not.toBe(200);
      }
      expect((await send(grant, "/images/generations", "{\"prompt\":\"An owl\"}")).status).not.toBe(200);
      expect((await send(grant, "/audio/speech", "{\"model\":\"demo-image\",\"voice\":\"demo\"}")).status).not.toBe(200);
      expect((await send(grant, "/audio/transcriptions", audio("demo-voice"))).status).not.toBe(200);
      expect((await send(grant, "/audio/transcriptions", audio())).status).not.toBe(200);
      // a body that names two models is read as neither
      expect((await send(grant, "/audio/transcriptions", audio("demo-hearing", "demo-unlisted"))).status).not.toBe(200);
      await idle(desktop);
      const [served, paths] = await Promise.all([
        Promise.all([
          send(grant, "/images/generations", "{\"model\":\"demo-image\"}"),
          send(grant, "/audio/speech", "{\"model\":\"demo-voice\",\"voice\":\"demo\"}"),
          send(grant, "/audio/transcriptions", audio("demo-hearing")),
          send(grant, "/voices"),
        ]),
        answer(desktop, 4),
      ]);
      expect(served.map((response) => response.status)).toEqual([200, 200, 200, 200]);
      expect(paths.sort()).toEqual(["/audio/speech", "/audio/transcriptions", "/images/generations", "/voices"]);
    }
  });
});

describe("a person with two computers", () => {
  it("serves chat and media from the other online computer when the newest sleeps or is set to Never", async () => {
    const { bridges, connect, ask, key, send, answer, idle } = await setup();
    const older = connect("Demo desk");
    const newest = connect("Demo laptop");
    const turn = key(owner, undefined, { botId: "owner-bot", threadId: "thread" });
    const [first, firstPaths] = await Promise.all([send(turn, "/chat/completions", "{\"model\":\"demo-chat\"}"), answer(newest)]);
    expect([first.status, firstPaths]).toEqual([200, ["/chat/completions"]]);
    bridges.setAccess(owner, newest.id, "never");
    const [refused] = await Promise.all([send(turn, "/chat/completions", "{\"model\":\"demo-chat\"}"), answer(older)]);
    expect(refused.status).toBe(200);
    bridges.setAccess(owner, newest.id, "always");
    // media pinned to the newest computer, which then goes to sleep
    const voice = key(owner, newest.id);
    bridges.disconnect(newest.id, newest.session, secret);
    const [spoken] = await Promise.all([send(voice, "/audio/speech", "{\"model\":\"demo-voice\"}"), answer(older)]);
    expect(spoken.status).toBe(200);
    const [asleep] = await Promise.all([send(turn, "/chat/completions", "{\"model\":\"demo-chat\"}"), answer(older)]);
    expect(asleep.status).toBe(200);
    expect(ask).not.toHaveBeenCalled();
    await idle(older);
  });

  it("falls over to the other computer only when it publishes the model asked for", async () => {
    const { bridges, connect, key, send, answer, idle } = await setup();
    // both publish the same server; only the desk has the large chat model and the image model
    const desk = connect("Demo desk");
    const laptop = connect("Demo laptop", capabilities, owner, ["demo-chat-small", "demo-image-draft"]);
    const turn = key(owner, undefined, { botId: "owner-bot", threadId: "thread" });
    // the newest computer does not list the model: the one that does serves it
    const [large] = await Promise.all([send(turn, "/chat/completions", "{\"model\":\"demo-chat\"}"), answer(desk)]);
    expect(large.status).toBe(200);
    const [small] = await Promise.all([send(turn, "/chat/completions", "{\"model\":\"demo-chat-small\"}"), answer(laptop)]);
    expect(small.status).toBe(200);
    const [image] = await Promise.all([send(key(owner, laptop.id), "/images/generations", "{\"model\":\"demo-image\"}"), answer(desk)]);
    expect(image.status).toBe(200);
    await idle(laptop);
    // the desk sleeps: its models are not sent to the laptop, which has others
    bridges.disconnect(desk.id, desk.session, secret);
    expect((await send(turn, "/chat/completions", "{\"model\":\"demo-chat\"}")).status).toBe(503);
    expect((await send(key(owner, desk.id), "/images/generations", "{\"model\":\"demo-image\"}")).status).toBe(503);
    await idle(laptop);
    const [still] = await Promise.all([send(turn, "/chat/completions", "{\"model\":\"demo-chat-small\"}"), answer(laptop)]);
    expect(still.status).toBe(200);
  });
});

describe("an older desktop app and a large local chat (#5922)", () => {
  it("says to update Sagax on that computer, in the reader's language, and sends nothing", async () => {
    const { models, connect, key, send, answer, idle } = await setup();
    const { localChatStream: _stream, ...older } = capabilities;
    const desktop = connect("Demo computer", older);
    models.update(owner, { shareWith: { people: [colleague], teams: [] } });
    const large = JSON.stringify({ model: "demo-chat", messages: [{ role: "user", content: "x".repeat(1_200_000) }] });
    const mine = await send(key(owner), "/chat/completions", large);
    expect(mine.status).toBe(413);
    expect(await mine.text()).toBe(personWord("en", "chat.error.localModelTooLargeForApp"));
    const theirs = await send(key(colleague), "/chat/completions", large);
    expect(theirs.status).toBe(413);
    expect(await theirs.text()).toBe(personWord("fr", "chat.error.localModelTooLargeForApp"));
    // the sentence is right for both readers: the colleague cannot update a computer that is not theirs
    for (const word of ["chat.error.localModelTooLargeForApp", "chat.error.localModelTooLarge"]) {
      expect(`${personWord("en", word)} ${personWord("fr", word)}`).not.toMatch(/your computer|ton ordinateur|Update Sagax|Mets Sagax/);
    }
    await idle(desktop);
    // a conversation under 1 MB still goes
    const [small] = await Promise.all([send(key(owner), "/chat/completions", "{\"model\":\"demo-chat\"}"), answer(desktop)]);
    expect(small.status).toBe(200);
  });
});
