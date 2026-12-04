import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DesktopBridges } from "../desktop/desktop-bridge.ts";
import { DesktopLocalModels } from "../desktop/desktop-local-models.ts";
import { beginDeviceAskTurn } from "../desktop/desktop-model-grant.ts";
import { personWord } from "../people/person-words.ts";
import { createImageProviders } from "../index-leaves/imageProviders.ts";
import { generateAvatarImage } from "./avatar-image.ts";
import { imageKeyCandidate, openaiKeyImage } from "./chat-image.ts";
import { connectFakeDesktop, type FakeDesktop } from "../testing/fake-desktop.ts";
import { startOrgServer } from "../testing/org-server-harness.ts";

const owner = { sub: "demo-media-owner", preferred_username: "owner", name: "Owner", email: "owner@example.test", role: "admin" };
const member = { sub: "demo-media-member", preferred_username: "member", name: "Member", email: "member@example.test", role: "employee" };
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

describe("computer images through a desktop bridge", () => {
  it("asks the owner's bot once per turn on a computer set to ask, whatever the images it makes, never a colleague it is shared with (D-20261202-014)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-image-approval-"));
    const publisher = "pr_" + randomUUID();
    const viewer = "pr_" + randomUUID();
    const bridges = new DesktopBridges(() => publisher);
    const models = new DesktopLocalModels(dir, bridges);
    const desktopId = randomUUID();
    const secret = "b".repeat(64);
    const capability = { botId: "illustrator", threadId: "conversation", generation: "turn" };
    const ask = vi.fn(async () => false);
    let turnFor = publisher;
    try {
      await models.listen();
      bridges.register({ id: desktopId, name: "Studio", platform: "darwin", attachmentsDir: dir,
        capabilities: { shell: false, files: false, fetch: false, browser: false, computer: false, localVm: false, localModels: true, localMedia: true },
      }, "desktop-session", secret);
      bridges.setAccess(publisher, desktopId, "ask");
      bridges.setAskHook(ask);
      const id = models.read(publisher).endpoints[0]!.id;
      models.update(publisher, { shareWith: { people: [viewer], teams: [] } });
      models.publish(publisher, { endpoints: [{ id, models: ["illustrator"], details: [{ id: "illustrator", capabilities: ["images.generations"] }] }] }, desktopId);
      const appended: unknown[] = [];
      const { imageRoute, orgAvatarImageConfig } = createImageProviders(() => ({
        IDENTITY: { kind: "perspicax" }, cfg: {}, registry: { instances: () => [] }, voiceSpeakerOf: (principalId: string) => ({ principalId }),
        orgOfferedEngines: () => [], desktopLocalModels: models, voiceModeDeps: {}, providerAccountOwner: () => null,
        grokAccountTokenOf: async () => undefined, orgXaiMediaGiven: () => false, languageOfPerson: () => "en",
        connectorThread: () => ({}), turnMediaPrincipal: () => turnFor,
        store: { bot: () => ({ id: capability.botId, name: "Illustrator" }), appendMessage: (_thread: string, message: unknown) => appended.push(message) },
      }));
      const draw = (json: ReturnType<typeof vi.fn>) => imageRoute({ path: "/api/internal/image", method: "POST", res: {} as never,
        capability, json: json as never, readBody: async () => ({ prompt: "An owl", use_attached_image: false, botId: "other", threadId: "other" }),
      } as never);
      // The owner's own bot: one card for the turn, and its refusal holds for
      // the turn's second image; the next turn asks again.
      const refusedImage = async () => {
        const json = vi.fn();
        await draw(json);
        expect(json).toHaveBeenCalledWith(expect.anything(), 403, { code: "denied", error: personWord("en", "localModels.computerRefused") });
        expect(await bridges.poll(desktopId, "desktop-session", secret, 0)).toBeNull();
      };
      beginDeviceAskTurn(capability.botId, capability.threadId);
      await refusedImage();
      await refusedImage();
      expect(ask).toHaveBeenCalledTimes(1);
      beginDeviceAskTurn(capability.botId, capability.threadId);
      await refusedImage();
      expect(ask).toHaveBeenCalledTimes(2);
      expect(ask).toHaveBeenCalledWith({ person: publisher, device: expect.objectContaining({ name: "Studio" }), context: { botId: capability.botId, threadId: capability.threadId } });
      // A colleague's bot on the shared computer: the share is the owner's
      // agreement, so no card is raised and the image is made.
      turnFor = viewer;
      const json = vi.fn();
      await Promise.all([draw(json), (async () => {
        const job = await bridges.poll(desktopId, "desktop-session", secret, 3_000);
        expect(job?.operation).toMatchObject({ action: "local_model", http_path: "/images/generations" });
        bridges.complete(desktopId, "desktop-session", secret, job!.id, { localModel: { status: 200, contentType: "image/png", bodyBase64: png } });
      })()]);
      expect(json.mock.calls[0]?.[1]).toBe(200);
      expect(appended).toHaveLength(1);
      expect(ask).toHaveBeenCalledTimes(2);
      const avatar = await orgAvatarImageConfig(viewer);
      expect(avatar).not.toBeNull();
      const bot = { name: "Owl", title: "Illustrator", description: "Draws birds" };
      const reply = async (modelResponse: { status: number; body?: string; bodyBase64?: string; contentType: string }) => {
        const job = await bridges.poll(desktopId, "desktop-session", secret, 3_000);
        expect(job?.operation).toMatchObject({ action: "local_model", http_path: "/images/generations" });
        bridges.complete(desktopId, "desktop-session", secret, job!.id, { localModel: modelResponse });
      };
      const [drawing] = await Promise.all([
        generateAvatarImage(avatar!, bot, "Green"),
        reply({ status: 200, contentType: "image/png", bodyBase64: png }),
      ]);
      expect(drawing.mime).toBe("image/png");
      const hosted = imageKeyCandidate(openaiKeyImage("demo"), "perspicax-key");
      const fetchProvider = vi.fn<typeof fetch>(async (url, init) => String(url).startsWith(hosted.credential.baseUrl)
        ? new Response(JSON.stringify({ data: [{ b64_json: png }] })) : fetch(url, init));
      if (!Array.isArray(avatar?.credentials)) throw new Error("expected computer image credentials");
      const [replacement] = await Promise.all([
        generateAvatarImage({ ...avatar, credentials: [...avatar.credentials, hosted] }, bot, "Green", fetchProvider),
        reply({ status: 503, contentType: "application/json", body: '{"error":"model unavailable"}' }),
      ]);
      expect(replacement.mime).toBe("image/png");
      expect(fetchProvider).toHaveBeenCalledTimes(2);
      expect(ask).toHaveBeenCalledTimes(2);
    } finally {
      models.close();
      bridges.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("generates for its owner and a signed-in recipient, then removes the shared source on revocation", async () => {
    const server = await startOrgServer({ user: owner, prefix: "sagax-computer-image-" });
    let desktop: FakeDesktop | undefined;
    let second: FakeDesktop | undefined;
    try {
      server.idp.directoryPeople = [owner, member].map((person) => server.idp.personOf(person));
      const mine = await server.signIn(owner);
      const theirs = await server.signIn(member);
      const own = await server.api("POST", "/api/bots", mine, { name: "Canvas" });
      const other = await server.api("POST", "/api/bots", theirs, { name: "Studio" });
      expect([own.status, other.status]).toEqual([201, 201]);
      const endpoint = (await server.api("GET", "/api/me/local-models", mine)).body.endpoints[0].id;
      desktop = await connectFakeDesktop({
        base: server.base, cookie: mine.cookie, name: "Demo computer", tunnel: false, localMedia: true,
        handle: (operation) => {
          expect(operation).toMatchObject({ action: "local_model", endpoint, http_path: "/images/generations", http_method: "POST" });
          expect(JSON.parse(String(operation.json))).toMatchObject({ model: "demo-canvas" });
          return { content: [], localModel: { status: 200, contentType: "image/png", bodyBase64: png } };
        },
      });
      const advertised = await fetch(`${server.base}/api/desktop-bridge/${desktop.id}/local-models`, {
        method: "POST", headers: { cookie: mine.cookie, "content-type": "application/json", "x-sagax-bridge-secret": desktop.secret },
        body: JSON.stringify({ endpoints: [{ id: endpoint, models: ["demo-canvas"], details: [{ id: "demo-canvas", capabilities: ["images.generations"], ready: true }] }] }),
      });
      expect(advertised.status).toBe(200);
      // A later connection for the same owner handles other work. Images still
      // reach the particular computer whose desktop announced the model.
      const otherSession = await server.signIn(owner);
      second = await connectFakeDesktop({ base: server.base, cookie: otherSession.cookie, name: "Other computer", tunnel: false });
      const avatar = (id: string) => `/api/bots/${id}/avatar/generate`;
      const first = await server.api("POST", avatar(own.body.bot.id), mine, { prompt: "A blue owl" });
      expect(first.status, JSON.stringify({ error: first.body.error, code: first.body.code, dispatched: desktop.operations.length })).toBe(201);
      expect(own.body.bot.ownerUserId).toBeTruthy();
      expect(own.body.bot.ownerUserId).not.toBe(other.body.bot.ownerUserId);
      const request = { prompt: "A green owl", principalId: own.body.bot.ownerUserId };
      expect((await server.api("POST", avatar(other.body.bot.id), theirs, request)).status).toBe(409);
      expect(desktop.operations).toHaveLength(1);
      const shared = (share: boolean) => server.api("PUT", "/api/me/local-models", mine, { share });
      expect((await shared(true)).status).toBe(200);
      const catalog = () => server.api("GET", "/api/me/providers/catalog", theirs);
      const offered = (await catalog()).body.providers.find((provider: { id: string }) => provider.id === "computer");
      expect(offered).toMatchObject({ uses: ["images"], models: [] });
      const generated = await server.api("POST", avatar(other.body.bot.id), theirs, request);
      expect(generated.status).toBe(201);
      expect(generated.body.avatarUrl).toBeTruthy();
      expect(desktop.operations).toHaveLength(2);
      expect((await shared(false)).status).toBe(200);
      expect((await catalog()).body.providers.some((provider: { id: string }) => provider.id === "computer")).toBe(false);
      expect((await server.api("POST", avatar(other.body.bot.id), theirs, request)).status).toBe(409);
      expect(desktop.operations).toHaveLength(2);
      expect(second.operations).toHaveLength(0);
    } finally {
      await second?.close();
      await desktop?.close();
      await server.close();
    }
  }, 90_000);
});
