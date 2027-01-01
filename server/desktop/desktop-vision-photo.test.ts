import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { executeLocalModel } from "../../electron/local-models.mjs";
import { chatUserContent } from "../drivers/chat-images.ts";
import { nativeRequire } from "../data/engine.ts";
import * as modelImage from "../models/model-image.ts";
import { noisyPng } from "../testing/noisy-png.ts";
import { DesktopBridges, desktopBridgeOperation } from "./desktop-bridge.ts";
import { DesktopLocalModels, injectHostId } from "./desktop-local-models.ts";
import { desktopModelApiKey, withDesktopModelPerson } from "./desktop-model-grant.ts";

it("answers a 3 MB photo on the publishing computer for its owner and a permitted person, in both chat protocols, with no card for the person it is shared with", async () => {
  const started = performance.now();
  const elapsed = (since: number) => Math.round(performance.now() - since);
  const width = 1216;
  const height = 832;
  // Store the pixel data so the fixture stays near 3 MB across zlib builds.
  const photo = noisyPng(width, height, 2, 0);
  const fixtureMs = elapsed(started);
  expect(photo.length).toBeGreaterThan(3_000_000);
  expect(photo.length).toBeLessThan(3_100_000);
  const question = "Is the photo in landscape orientation?";
  const dir = mkdtempSync(join(tmpdir(), "sagax-desktop-vision-"));
  const photoPath = join(dir, "photo.png");
  const received: string[] = [];
  const model = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const [text, image] = request.messages[0].content;
    const data = image.source?.data ?? image.image_url?.url.split(",")[1];
    const picture = Buffer.from(data, "base64");
    const size = modelImage.rasterSize(picture);
    received.push(req.url!);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ answer: size && size.width > size.height ? "landscape" : "portrait", size, bytes: picture.length,
      text: text.text, model: request.model, authorization: req.headers.authorization,
      mime: image.source?.media_type ?? image.image_url?.url.split(";")[0].slice(5) }));
  });
  const owner = "pr_photo_owner", recipient = "pr_photo_recipient";
  const desktop = randomUUID(), other = randomUUID();
  let now = Date.now();
  const bridges = new DesktopBridges(() => owner, () => now);
  const models = new DesktopLocalModels(dir, bridges);
  const secret = "f".repeat(64);
  const context = { botId: "photo-bot", threadId: "photo-thread" };
  const capabilities = { shell: false, files: false, fetch: false, browser: false, computer: false, localVm: false, localModels: true };
  const fit = modelImage.fitImageForModel;
  let loadMs: number | undefined;
  let resizeStarted: number | undefined;
  let resizeMs: number | undefined;
  let renderingSince: number | undefined;
  const passes: { width: number; height: number; ms?: number }[] = [];
  const resize = vi.spyOn(modelImage, "fitImageForModel").mockImplementation(async (bytes, mime, renderer, limit) => {
    resizeStarted = performance.now();
    try {
      if (loadMs === undefined) {
        // Load the same native module as resvgScale, separately from the first render.
        nativeRequire()("@resvg/resvg-js");
        loadMs = elapsed(resizeStarted);
      }
      return await fit(bytes, mime, async (data, type, size) => {
        const pass = { ...size, ms: undefined as number | undefined };
        passes.push(pass);
        renderingSince = performance.now();
        try { return await (renderer ?? modelImage.resvgScale)(data, type, size); }
        finally { pass.ms = elapsed(renderingSince); renderingSince = undefined; }
      }, limit);
    } finally { resizeMs = elapsed(resizeStarted); }
  });
  try {
    writeFileSync(photoPath, photo);
    const openai = chatUserContent({ threadId: context.threadId, text: question, images: [{ path: photoPath, mime: "image/png", bytes: photo.length }] });
    if (!Array.isArray(openai) || openai[1]?.type !== "image_url") throw new Error("The chat driver omitted the attached photo");
    const content = (path: string) => path === "/messages"
      ? [openai[0], { type: "image", source: { type: "base64", media_type: "image/png", data: photo.toString("base64") } }]
      : openai;
    await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
    const address = model.address();
    if (!address || typeof address === "string") throw new Error("Missing local vision server");
    const endpoint = "deskdemo";
    const base = `http://127.0.0.1:${address.port}/v1`;
    await models.listen();
    expect(models.update(owner, { endpoints: [{ id: endpoint, label: "Demo vision", baseUrl: "http://127.0.0.1:4100/v1" }] }).ok).toBe(true);
    bridges.register({ id: desktop, name: "Photo computer", platform: "darwin", attachmentsDir: dir, capabilities }, "first", secret);
    expect(models.publish(owner, { endpoints: [{ id: endpoint, models: ["vision"], anthropic: true, details: [{ id: "vision", contextLength: 262_144 }] }] }, desktop).ok).toBe(true);
    now++;
    bridges.register({ id: other, name: "Other computer", platform: "darwin", attachmentsDir: dir, capabilities }, "second", secret);
    expect(bridges.current(owner)?.id).toBe(other);
    const token = (person: string) => withDesktopModelPerson(person, desktopModelApiKey, undefined, context);
    const send = (key: string, path: string) => fetch(`http://127.0.0.1:${models.portNumber()}/d/${injectHostId(owner, endpoint)}/v1${path}`, {
      method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "vision", messages: [{ role: "user", content: content(path) }] }),
    });
    const serve = async (request: Promise<Response>) => {
      const polling = performance.now();
      const firstPass = passes.length;
      resizeStarted = resizeMs = undefined;
      const outcome = await Promise.race([
        request,
        bridges.poll(desktop, "first", secret, 8_000),
      ]);
      const waitMs = elapsed(polling);
      const timing = {
        waitMs, loadMs, resizeMs: resizeMs ?? (resizeStarted === undefined ? 0 : elapsed(resizeStarted)),
        resizing: resizeStarted !== undefined && resizeMs === undefined,
        currentPassMs: renderingSince === undefined ? undefined : elapsed(renderingSince),
        passes: passes.slice(firstPass),
      };
      console.info("Photo delivery", JSON.stringify(timing));
      if (!outcome || outcome instanceof Response) {
        const answer = outcome ? `${outcome.status} ${await outcome.text()}` : "pending at poll timeout";
        throw new Error(`The publishing computer did not receive the photo. HTTP ${answer} ${JSON.stringify(timing)}`);
      }
      const job = outcome;
      expect(desktopBridgeOperation.safeParse(job.operation).success).toBe(true);
      expect(Buffer.byteLength(job.operation.json!)).toBeLessThan(1_000_000);
      const answer = await executeLocalModel(job.operation, (id) => id === endpoint ? base : null, fetch, undefined, () => true);
      bridges.complete(desktop, "first", secret, job.id, answer);
      const response = await request;
      expect(response.status).toBe(200);
      const result = await response.json() as { size: { width: number; height: number }; bytes: number };
      expect(result).toMatchObject({ answer: "landscape", text: question, model: "vision", authorization: "Bearer local", mime: "image/png" });
      expect(result.size.width).toBeLessThan(width);
      expect(result.size.width / result.size.height).toBeCloseTo(width / height, 2);
      expect(result.bytes).toBeLessThanOrEqual(750_000);
      expect(result.bytes).toBeGreaterThan(50_000);
    };
    const memberKey = token(recipient);
    expect((await send(memberKey, "/chat/completions")).status).toBe(403);
    console.info("Photo setup", { fixtureMs, setupMs: elapsed(started) });
    await serve(send(token(owner), "/chat/completions"));
    models.update(owner, { shareWith: { people: [recipient], teams: [] } });
    bridges.setAccess(owner, desktop, "ask");
    const ask = vi.fn(async () => false);
    bridges.setAskHook(ask);
    // D-20261202-014: the share is the owner's agreement; the person it is
    // shared with gets no card and is served even when the computer asks.
    await serve(send(memberKey, "/messages"));
    expect(ask).not.toHaveBeenCalled();
    models.update(owner, { shareWith: { people: [], teams: [] } });
    expect((await send(memberKey, "/messages")).status).toBe(403);
    expect((await send("invalid", "/chat/completions")).status).toBe(403);
    expect(await bridges.poll(other, "second", secret, 0)).toBeNull();
    expect(received).toEqual(["/v1/chat/completions", "/v1/messages"]);
    expect(readFileSync(photoPath).equals(photo)).toBe(true);
  } finally {
    resize.mockRestore();
    models.close();
    bridges.close();
    model.closeAllConnections();
    await new Promise<void>((resolve) => model.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
