import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { desktopModelApiKey, withDesktopModelPerson } from "./desktop-model-grant.ts";
import { DESKTOP_MODEL_NO_ANTHROPIC, DESKTOP_MODEL_REFUSED, DESKTOP_MODEL_TIMED_OUT, DESKTOP_MODEL_TOO_LARGE, DESKTOP_MODEL_UNAVAILABLE, DESKTOP_MODEL_WRONG_ENGINE, DesktopLocalModels, injectHostId } from "./desktop-local-models.ts";
import { SEED_ENDPOINTS } from "../../shared/desktop-local-models.ts";
import { DesktopBridges, type DesktopBridgeOperation } from "./desktop-bridge.ts";
import { LocalModelEndpointKeys } from "./local-model-endpoint-keys.ts";
import {
  applyClaudeInject,
  applyOpenAIInject,
  clearDesktopInjectHosts,
  clearOwnInjectHosts,
  decodeInjectId,
  encodeInjectId,
  localHost,
  mergeLocalInject,
  ownInjectHostId,
  ownInjectHostIds,
  setDesktopInjectModels,
  upsertDesktopInjectHost,
} from "../drivers/local-inject.ts";

const dirs: string[] = [];
const services: DesktopLocalModels[] = [];

afterEach(() => {
  for (const service of services.splice(0)) service.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  clearDesktopInjectHosts();
  clearOwnInjectHosts();
  setDesktopInjectModels(() => []);
});

function grant(person: string): string {
  let token = "";
  withDesktopModelPerson(person, () => { token = desktopModelApiKey(); });
  return token;
}

async function start() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-desktop-models-"));
  dirs.push(dir);
  const calls: { person: string | null; operation: DesktopBridgeOperation }[] = [];
  const online = new Set<string>();
  // the service's clock, moved by a test that lets a request run long
  const clock = { now: 1_000_000 };
  const bridge = {
    calls,
    online,
    connected(person: string | null) { return Boolean(person && online.has(person)); },
    current(person: string | null) { return person && online.has(person) ? { name: "Mac", capabilities: { localModels: true, localMedia: true } } : null; },
    async request(person: string | null, operation: DesktopBridgeOperation) {
      calls.push({ person, operation });
      return { localModel: { status: 200, contentType: "application/json", body: "{\"ok\":true}" } };
    },
  };
  const service = new DesktopLocalModels(dir, bridge, (person) => ({ pr_owner: "Ada Nimbus" })[person] ?? "", (person) => ({ pr_teammate: ["team_support"] })[person] ?? [], () => clock.now);
  services.push(service);
  await service.listen();
  return { service, bridge, clock };
}

async function post(port: number, hostId: string, token: string, path = "/chat/completions") {
  return fetch(`http://127.0.0.1:${port}/d/${hostId}/v1${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "demo-chat" }),
  });
}

describe("desktop local models", () => {
  it("lets the person's own bots use their computer by default and keeps sharing off", async () => {
    const { service, bridge } = await start();
    const view = service.read("pr_owner");
    expect(view.expose).toBe(true);
    expect(view.share).toBe(false);
    expect(view.endpoints[0]?.label).toBe("Splash");
    // Never toggled: the desktop's first publish is enough for the owner only.
    bridge.online.add("pr_owner");
    expect(service.publish("pr_owner", { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }] }).ok).toBe(true);
    expect(service.modelsFor("pr_owner").map((row) => row.label)).toEqual(["demo-chat"]);
    expect(service.modelsFor("pr_other")).toEqual([]);
    expect(service.modelsFor(null)).toEqual([]);
    expect(view.endpoints.map((row) => row.id)).toEqual(expect.arrayContaining(["desk8002", "desk9337", "desk9338", "desk11434"]));
    const refused = service.update("pr_owner", { endpoints: [{ label: "nope", baseUrl: "http://192.0.2.10:8002/v1" }] });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).not.toContain("192.0.2.10");
  });

  it("never accepts or stores a per-endpoint API key: the key stays desktop-side only", async () => {
    const { service, bridge } = await start();
    bridge.online.add("pr_owner");
    // The API key lives on the owner's desktop (electron/local-model-keys.mjs).
    // The organization store refuses any `key` field, on the settings body...
    expect(service.update("pr_owner", { expose: true, key: "sk-demo-fixture" } as never).ok).toBe(false);
    // ...on an endpoint...
    expect(service.update("pr_owner", { endpoints: [{ id: "desk8000", label: "Demo studio", baseUrl: "http://127.0.0.1:8000/v1", key: "sk-demo-fixture" }] } as never).ok).toBe(false);
    // ...and on a published catalog row.
    expect(service.publish("pr_owner", { endpoints: [{ id: "desk8000", label: "Demo studio", models: ["demo"], key: "sk-demo-fixture" }] } as never).ok).toBe(false);
    // A clean publish still works, and no key is anywhere in the stored view.
    expect(service.publish("pr_owner", { endpoints: [{ id: "desk8000", label: "Demo studio", models: ["demo"] }] }).ok).toBe(true);
    expect(JSON.stringify(service.read("pr_owner"))).not.toContain("sk-demo-fixture");
  });

  it("rejects another person when sharing is off and allows them when sharing is on", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    const other = "pr_other";
    bridge.online.add(owner);
    expect(service.update(owner, { expose: true, share: false }).ok).toBe(true);
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"], baseUrl: "http://127.0.0.1:8002/v1" }] }).ok).toBe(false);
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }] }).ok).toBe(true);
    const hostId = injectHostId(owner, "desk8002");
    const denied = await post(service.portNumber(), hostId, grant(other));
    expect(denied.status).toBe(403);
    expect(await denied.text()).toBe(DESKTOP_MODEL_UNAVAILABLE);
    expect(bridge.calls).toHaveLength(0);
    expect(service.modelsFor(other)).toEqual([]);
    const ownerCall = await post(service.portNumber(), hostId, grant(owner));
    expect(ownerCall.status).toBe(200);
    expect(service.update(owner, { share: true }).ok).toBe(true);
    bridge.calls.length = 0;
    const allowed = await post(service.portNumber(), hostId, grant(other));
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ ok: true });
    expect(bridge.calls[0]?.person).toBe(owner);
    expect(bridge.calls[0]?.operation).toMatchObject({ action: "local_model", endpoint: "desk8002", http_method: "POST", http_path: "/chat/completions" });
    expect(bridge.calls[0]?.operation.url).toBeUndefined();
    expect(JSON.stringify(bridge.calls[0]?.operation)).not.toContain("8002/v1");
    expect(service.modelsFor(other)[0]).toMatchObject({ label: "demo-chat", sharedBy: "Ada Nimbus" });
    expect(service.modelsFor(owner)[0]?.sharedBy).toBeUndefined();
    expect(injectHostId(owner, "desk8002")).not.toBe(injectHostId(other, "desk8002"));
  });

  // D-20261123-023: sharing chooses who it reaches (people, teams, or the whole organization)
  it("shares with the chosen people and teams only, and keeps a whole-organization share as it is", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    expect(service.update(owner, { expose: true, shareWith: { people: ["PR_Friend"], teams: ["team_support"] } }).ok).toBe(true);
    expect(service.read(owner)).toMatchObject({ share: false, shareWith: { people: ["pr_friend"], teams: ["team_support"] } });
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }] }).ok).toBe(true);
    const hostId = injectHostId(owner, "desk8002");
    const modelId = encodeInjectId(hostId, "demo-chat");
    // a chosen person, and a member of a chosen team
    for (const reached of ["pr_friend", "pr_teammate"]) {
      expect(service.modelsFor(reached)[0]).toMatchObject({ label: "demo-chat", sharedBy: "Ada Nimbus" });
      expect(service.available(reached, modelId)).toBe(true);
      expect((await post(service.portNumber(), hostId, grant(reached))).status).toBe(200);
    }
    // anyone else of the organization is not reached
    bridge.calls.length = 0;
    expect(service.modelsFor("pr_other")).toEqual([]);
    expect(service.available("pr_other", modelId)).toBe(false);
    const denied = await post(service.portNumber(), hostId, grant("pr_other"));
    expect(denied.status).toBe(403);
    expect(bridge.calls).toHaveLength(0);
    // the whole organization: everyone, and the chosen people and teams are kept beside it
    expect(service.update(owner, { share: true }).ok).toBe(true);
    expect(service.read(owner)).toMatchObject({ share: true, shareWith: { people: ["pr_friend"], teams: ["team_support"] } });
    expect((await post(service.portNumber(), hostId, grant("pr_other"))).status).toBe(200);
    // removing a recipient ends their reach
    expect(service.update(owner, { share: false, shareWith: { people: [], teams: ["team_support"] } }).ok).toBe(true);
    expect(service.available("pr_friend", modelId)).toBe(false);
    expect(service.available("pr_teammate", modelId)).toBe(true);
    // a malformed list is refused whole
    expect(service.update(owner, { shareWith: { people: "pr_friend" } }).ok).toBe(false);
    expect(service.update(owner, { shareWith: { people: [42], teams: [] } }).ok).toBe(false);
  });

  it("a whole-organization share saved before the recipients existed stays a whole-organization share", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-desktop-models-"));
    dirs.push(dir);
    writeFileSync(join(dir, "desktop-local-models.json"), JSON.stringify({ people: { pr_owner: { expose: true, share: true, endpoints: [{ id: "desk8002", label: "Splash", baseUrl: "http://127.0.0.1:8002/v1" }] } } }));
    const service = new DesktopLocalModels(dir, { connected: () => true, current: () => ({ name: "Mac" }), request: async () => ({}) });
    services.push(service);
    await service.listen();
    expect(service.read("pr_owner")).toMatchObject({ share: true, shareWith: { people: [], teams: [] } });
    expect(service.publish("pr_owner", { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }] }).ok).toBe(true);
    expect(service.available("pr_anyone", encodeInjectId(injectHostId("pr_owner", "desk8002"), "demo-chat"))).toBe(true);
  });

  // M-20261123-040: Splash on http://127.0.0.1:8100/v1 serving "demo/flash": no port is known in advance
  it("a server declared on any loopback port serves its models, a model id with a slash included", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    const saved = service.update(owner, { expose: true, endpoints: [{ id: "", label: "Splash", baseUrl: "http://127.0.0.1:8100/v1" }] });
    expect(saved.ok).toBe(true);
    const endpoint = saved.ok ? saved.value.endpoints[0]! : null;
    expect(endpoint).toMatchObject({ label: "Splash", baseUrl: "http://127.0.0.1:8100/v1" });
    expect(service.publish(owner, { endpoints: [{ id: endpoint!.id, label: "Splash", models: ["demo/flash", "flash"] }] }).ok).toBe(true);
    const hostId = injectHostId(owner, endpoint!.id);
    const modelId = encodeInjectId(hostId, "demo/flash");
    expect(decodeInjectId(modelId)).toEqual({ host: hostId, model: "demo/flash" });
    expect(service.modelsFor(owner).map((row) => row.model)).toEqual(["demo/flash", "flash"]);
    expect(service.available(owner, modelId)).toBe(true);
    expect((await post(service.portNumber(), hostId, grant(owner))).status).toBe(200);
    expect(bridge.calls[0]?.operation).toMatchObject({ endpoint: endpoint!.id, http_path: "/chat/completions" });
    // the declared server is removed from the same list
    const removed = service.update(owner, { endpoints: [] });
    expect(removed.ok && removed.value.endpoints).toEqual([]);
    expect(service.available(owner, modelId)).toBe(false);
  });

  // M-20261123-040: the owner's bridge log read "The operation was aborted" at exactly 240 s
  it("gives a long local answer the bridge's full time, and names the 10 minutes only when they really ran out", async () => {
    const { service, bridge, clock } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    expect(service.update(owner, { expose: true }).ok).toBe(true);
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }] }).ok).toBe(true);
    const hostId = injectHostId(owner, "desk8002");
    expect((await post(service.portNumber(), hostId, grant(owner))).status).toBe(200);
    expect(bridge.calls[0]?.operation.timeout_seconds).toBe(600);
    const stopsAfter = (seconds: number, text: string) => {
      bridge.request = async () => {
        clock.now += seconds * 1000;
        return { isError: true, content: [{ type: "text", text }] } as never;
      };
    };
    // the ceiling reached: the request ran its 600 s
    stopsAfter(600, "The operation was aborted");
    const late = await post(service.portNumber(), hostId, grant(owner));
    expect(late.status).toBe(504);
    expect(await late.text()).toBe(DESKTOP_MODEL_TIMED_OUT);
    // #5266 review: stopped before the ceiling, the answer never says "10 minutes": it gives the computer's own words
    for (const words of ["The operation was aborted", "Request timed out"]) {
      stopsAfter(45, words);
      const early = await post(service.portNumber(), hostId, grant(owner));
      expect(early.status).toBe(502);
      const said = await early.text();
      expect(said).toBe(`The local model request failed on your computer: ${words}`);
      expect(said).not.toContain("10 minutes");
    }
    stopsAfter(1, "connect ECONNREFUSED 127.0.0.1:8002");
    const down = await post(service.portNumber(), hostId, grant(owner));
    expect(down.status).toBe(502);
    expect(await down.text()).toContain("ECONNREFUSED");
  });

  it("round-trips a desktop inject id onto the server proxy, not the Mac address", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    service.update(owner, { expose: true });
    service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }] });
    const hostId = injectHostId(owner, "desk8002");
    const modelId = encodeInjectId(hostId, "demo-chat");
    expect(decodeInjectId(modelId)).toEqual({ host: hostId, model: "demo-chat" });
    const host = localHost(hostId);
    expect(host).toBeTruthy();
    expect(host!.baseUrl).toBe(`http://127.0.0.1:${service.portNumber()}/d/${hostId}/v1`);
    expect(host!.baseUrl).not.toBe("http://127.0.0.1:8002/v1");
    const env: Record<string, string | undefined> = {};
    expect(applyOpenAIInject(env, modelId)).toEqual({ model: "demo-chat", injected: true });
    expect(env.OPENAI_BASE_URL).toBe(host!.baseUrl);
    expect(() => upsertDesktopInjectHost({ id: "deskabc123", label: "x", baseUrl: "http://192.0.2.2:9/d/deskabc123/v1" })).toThrow(/refused/);
    expect(() => upsertDesktopInjectHost({ id: "deskabc123", label: "x", baseUrl: "http://127.0.0.1:8002/v1" })).toThrow(/refused/);
    setDesktopInjectModels(() => service.modelsFor(owner));
    const catalog = await mergeLocalInject({ default: "cloud", options: [{ id: "cloud", label: "Cloud" }] });
    expect(catalog.options.some((row) => row.id === modelId && row.custom === true)).toBe(true);
    // /messages is refused for an endpoint the desktop did not publish as speaking the Anthropic protocol.
    const messages = await post(service.portNumber(), hostId, grant(owner), "/messages");
    expect(messages.status).toBe(404);
    expect(await messages.text()).toBe(DESKTOP_MODEL_NO_ANTHROPIC);
    expect(bridge.calls).toHaveLength(0);
    // Other paths and a non-desk host id stay refused.
    expect((await post(service.portNumber(), hostId, grant(owner), "/embeddings")).status).toBe(404);
    expect((await post(service.portNumber(), "deskzzzzzz", grant(owner), "/messages")).status).toBe(403);
    expect(bridge.calls).toHaveLength(0);
  });

  it("forwards /v1/messages for an endpoint the desktop probed, to the owner's bots only", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    const other = "pr_other";
    bridge.online.add(owner);
    service.update(owner, { endpoints: [
      { id: "deskdemoa", label: "Demo chat", baseUrl: "http://127.0.0.1:4100/v1" },
      { id: "deskdemob", label: "Demo plain", baseUrl: "http://127.0.0.1:4101/v1" },
    ] });
    service.publish(owner, { endpoints: [
      { id: "deskdemoa", label: "Demo chat", models: ["demo-chat"], anthropic: true, details: [{ id: "demo-chat", contextLength: 4096 }] },
      { id: "deskdemob", label: "Demo plain", models: ["demo-plain"] },
    ] });
    const hostId = injectHostId(owner, "deskdemoa");
    const ok = await post(service.portNumber(), hostId, grant(owner), "/messages");
    expect(ok.status).toBe(200);
    expect(bridge.calls[0]?.person).toBe(owner);
    expect(bridge.calls[0]?.operation).toMatchObject({ action: "local_model", endpoint: "deskdemoa", http_method: "POST", http_path: "/messages", timeout_seconds: 600 });
    expect(bridge.calls[0]?.operation.url).toBeUndefined();
    expect(JSON.stringify(bridge.calls[0]?.operation)).not.toContain("4100/v1");
    // A probed-no endpoint on the same computer is refused without reaching the desktop.
    bridge.calls.length = 0;
    const no = await post(service.portNumber(), injectHostId(owner, "deskdemob"), grant(owner), "/messages");
    expect(no.status).toBe(404);
    // GET is not a way in.
    const get = await fetch(`http://127.0.0.1:${service.portNumber()}/d/${hostId}/v1/messages`, { headers: { authorization: `Bearer ${grant(owner)}` } });
    expect(get.status).toBe(405);
    // Another person is refused while sharing is off (the default), allowed once the owner turns it on.
    const denied = await post(service.portNumber(), hostId, grant(other), "/messages");
    expect(denied.status).toBe(403);
    expect(bridge.calls).toHaveLength(0);
    // Even with multibyte text, the advertised window determines the cap.
    const big = await fetch(`http://127.0.0.1:${service.portNumber()}/d/${hostId}/v1/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${grant(owner)}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "demo-chat", messages: [{ role: "user", content: "é".repeat(500_000) }] }),
    });
    expect(big.status).toBe(413);
    expect(await big.text()).toBe(DESKTOP_MODEL_TOO_LARGE);
    expect(bridge.calls).toHaveLength(0);
    // A re-publish that no longer reports the protocol closes the path again.
    service.publish(owner, { endpoints: [{ id: "deskdemoa", label: "Demo chat", models: ["demo-chat"], anthropic: false }] });
    expect((await post(service.portNumber(), hostId, grant(owner), "/messages")).status).toBe(404);
    expect(service.publish(owner, { endpoints: [{ id: "deskdemoa", label: "Demo chat", models: ["demo-chat"], anthropic: "yes" }] }).ok).toBe(false);
  });

  it("grafts the computer's models only on the engines that can run them (2026-10-30)", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    service.publish(owner, { endpoints: [
      { id: "desk8002", label: "Splash", models: ["demo-chat"], anthropic: true },
      { id: "desk9337", label: "llama-server", models: ["gguf"] },
    ] });
    const options = () => [{ id: "cloud", label: "Cloud" }] as { id: string; label: string; local?: boolean; anthropic?: boolean }[];
    const [compat, pi, claude] = service.overlay([
      { driverKind: "openai-compat", models: { default: "cloud", options: options() } },
      { driverKind: "piAgent", models: { default: "cloud", options: options() } },
      { driverKind: "claudeAgent", models: { default: "cloud", options: options() } },
    ], owner);
    // an OpenAI-compatible server (Azure, a gateway) never lists them, not even greyed out
    expect(compat!.models.options.map((option) => option.id)).toEqual(["cloud"]);
    expect(pi!.models.options.filter((option) => option.local)).toHaveLength(2);
    // Claude Code: only the server that speaks the Anthropic protocol
    expect(claude!.models.options.filter((option) => option.local).map((option) => option.id)).toEqual([encodeInjectId(injectHostId(owner, "desk8002"), "demo-chat")]);
  });

  it("runs Claude Code on an organization server against the person's local model", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    service.publish(owner, { endpoints: [
      { id: "desk8002", label: "Splash", models: ["demo-chat"], anthropic: true },
      { id: "desk9337", label: "llama-server", models: ["gguf"] },
    ] });
    const hostId = injectHostId(owner, "desk8002");
    const modelId = encodeInjectId(hostId, "demo-chat");
    // The picker row says the server speaks the protocol; the other does not.
    const [instance] = service.overlay([{ models: { default: "cloud", options: [{ id: "cloud", label: "Cloud" }] as { id: string; label: string; custom?: boolean; local?: boolean; anthropic?: boolean }[] } }], owner);
    const rows = instance!.models.options.filter((option) => option.local);
    expect(rows.find((row) => row.id === modelId)?.anthropic).toBe(true);
    expect(rows.find((row) => row.id === encodeInjectId(injectHostId(owner, "desk9337"), "gguf"))?.anthropic).toBeUndefined();
    // The turn guard passes the probed row on Claude Code and refuses the other with the protocol line.
    expect(() => service.assertAvailable(owner, modelId, "claudeAgent")).not.toThrow();
    expect(() => service.assertAvailable(owner, encodeInjectId(injectHostId(owner, "desk9337"), "gguf"), "claudeAgent")).toThrow(DESKTOP_MODEL_NO_ANTHROPIC);
    expect(() => service.assertAvailable(owner, modelId, "geminiAgent")).toThrow(DESKTOP_MODEL_WRONG_ENGINE);
    expect(() => service.assertAvailable("pr_other", modelId, "claudeAgent")).toThrow(DESKTOP_MODEL_UNAVAILABLE);
    // The driver points Claude at this server's loopback proxy with the desktop grant, never the Mac address or a real key.
    const env: Record<string, string | undefined> = { ANTHROPIC_API_KEY: "sk-ant-real" };
    withDesktopModelPerson(owner, () => {
      expect(applyClaudeInject(env, modelId)).toEqual({ model: "demo-chat", injected: true });
    });
    expect(env.ANTHROPIC_BASE_URL).toBe(`http://127.0.0.1:${service.portNumber()}/d/${hostId}`);
    expect(env.ANTHROPIC_MODEL).toBe("demo-chat");
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe(env.ANTHROPIC_API_KEY);
    expect(env.ANTHROPIC_API_KEY).not.toBe("sk-ant-real");
    expect(env.ANTHROPIC_AUTH_TOKEN).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(env)).not.toContain("127.0.0.1:8002");
    // What Claude Code really sends: the Anthropic SDK beta client posts to
    // base + /v1/messages?beta=true (Claude Code 2.1.x, seen on the wire).
    const body = JSON.stringify({ model: "demo-chat", max_tokens: 1, stream: true, system: "s".repeat(80_000), tools: [{ name: "Bash", input_schema: { type: "object" } }], messages: [{ role: "user", content: "hi" }] });
    const sent = await fetch(`${env.ANTHROPIC_BASE_URL}/v1/messages?beta=true`, {
      method: "POST",
      headers: { "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "anthropic-beta": "claude-code-20250219", "content-type": "application/json" },
      body,
    });
    expect(sent.status).toBe(200);
    expect(bridge.calls.at(-1)?.operation).toMatchObject({ http_path: "/messages", endpoint: "desk8002", json: body });
    // The query is dropped, never forwarded to the desktop.
    expect(JSON.stringify(bridge.calls.at(-1)?.operation)).not.toContain("beta=true");
    const before = bridge.calls.length;
    // Only that exact query, only on /messages.
    for (const path of ["/messages?beta=false", "/messages?beta=true&x=1", "/messages?url=http://10.0.0.8", "/chat/completions?beta=true", "/models?beta=true"]) {
      const refused = await fetch(`${env.ANTHROPIC_BASE_URL}/v1${path}`, {
        method: "POST",
        headers: { "x-api-key": env.ANTHROPIC_API_KEY!, "content-type": "application/json" },
        body: "{}",
      });
      expect(refused.status, path).toBe(400);
      // Claude Code prints the body as is: it says what to do, not a bare refusal.
      expect(await refused.text(), path).toBe(DESKTOP_MODEL_REFUSED);
    }
    // A path the proxy does not carry is "not here" whatever its query, so the
    // SDK's side calls (count_tokens?beta=true) fall back instead of failing the turn.
    for (const path of ["/messages/count_tokens?beta=true", "/models/qwen3?beta=true"]) {
      const missing = await fetch(`${env.ANTHROPIC_BASE_URL}/v1${path}`, {
        method: "POST",
        headers: { "x-api-key": env.ANTHROPIC_API_KEY!, "content-type": "application/json" },
        body: "{}",
      });
      expect(missing.status, path).toBe(404);
    }
    expect(bridge.calls.length).toBe(before);
  });

  it("keeps image and voice models out of the picker, and a bot's model stays runnable", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    const models = ["demo-flash", "demo-image", "demo-voice", "plain"];
    const details = [
      { id: "demo-flash", name: "Demo Flash", capabilities: ["chat.completions", "messages"] },
      { id: "demo-image", name: "Demo Image", capabilities: ["images.generations"], ready: true },
      { id: "demo-voice", name: "Demo Voice", capabilities: ["audio.speech", "audio.transcriptions"] },
    ];
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Gateway", models, details }] }).ok).toBe(true);
    expect(service.modelsFor(owner).map((row) => row.label)).toEqual(["Demo Flash", "plain"]);
    expect(service.read(owner).published[0]?.models).toEqual(["demo-flash", "plain"]);
    const image = injectHostId(owner, "desk8002");
    expect(service.available(owner, `${image}::demo-image`)).toBe(true);
    // a desktop older than details publishes ids only: unchanged
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Gateway", models }] }).ok).toBe(true);
    expect(service.modelsFor(owner)).toHaveLength(4);
  });

  it("keeps a disabled model out of the offered rows, so the first pick can answer", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    // ENG-01: the first offered model is one that can answer: a chat model the
    // desktop's probe marked not ready, and a ready image model, stay out.
    const details = [
      { id: "off", name: "Off Model", capabilities: ["chat.completions"], ready: false },
      { id: "paint", name: "Paint Model", capabilities: ["images.generations"], ready: true },
      { id: "on", name: "On Model", capabilities: ["chat.completions"], ready: true },
    ];
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Gateway", models: ["off", "paint", "on"], details }] }).ok).toBe(true);
    expect(service.modelsFor(owner).map((row) => row.model)).toEqual(["on"]);
  });

  it("marks a computer model that announces vision, and leaves a chat row unmarked", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Gateway", models: ["eye", "pen"], details: [
      { id: "eye", capabilities: ["vision"] },
      { id: "pen", capabilities: ["chat.completions"] },
    ] }] }).ok).toBe(true);
    const rows = service.modelsFor(owner);
    expect(rows.find((row) => row.model === "eye")?.images).toBe(true);
    expect(rows.find((row) => row.model === "pen")?.images).toBeUndefined();
    const options: Array<{ id: string; label: string; images?: boolean }> = [{ id: "cloud", label: "Cloud" }];
    const [instance] = service.overlay([{ models: { default: "cloud", options } }], owner);
    const eye = instance?.models.options.find((option) => option.id.endsWith("::eye"));
    const pen = instance?.models.options.find((option) => option.id.endsWith("::pen"));
    expect(eye?.images).toBe(true);
    expect(pen?.images).toBeUndefined();
  });

  it("says what a connected computer announces besides chat, and nothing once it is closed (#5742)", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    const details = [
      { id: "demo-flash", name: "Demo Flash", capabilities: ["chat.completions"] },
      { id: "demo-image", name: "Demo Image", capabilities: ["images.generations"] },
      { id: "demo-voice", name: "Demo Voice", capabilities: ["audio.speech", "audio.transcriptions"] },
    ];
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Gateway", models: details.map((row) => row.id), details }] }).ok).toBe(true);
    expect(service.announced(owner)).toEqual({ images: ["demo-image"], speech: ["demo-voice"], transcription: ["demo-voice"] });
    // closed: what it published stays (Settings still names it), it is a provider of nothing
    bridge.online.delete(owner);
    expect(service.read(owner).published[0]?.details?.["demo-image"]).toBeDefined();
    expect(service.announced(owner)).toBeNull();
  });

  it("serves ready image-only models to their owner and recipients while the share is live", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    const member = "pr_teammate";
    bridge.online.add(owner);
    const id = service.read(owner).endpoints[0]!.id;
    const publish = (ready: boolean) => service.publish(owner, { endpoints: [{ id, models: ["canvas"], details: [{ id: "canvas", capabilities: ["images.generations"], ready }] }] });
    expect(publish(false).ok).toBe(true);
    expect(service.announced(owner)).toBeNull();
    expect(publish(true).ok).toBe(true);
    expect(service.modelsFor(owner)).toEqual([]);
    expect(service.announced(owner)).toEqual({ images: ["canvas"] });
    expect(service.announced(member)).toBeNull();
    service.update(owner, { shareWith: { teams: ["team_support"] } });
    expect(service.announced(member)).toEqual({ images: ["canvas"] });
    const base = service.mediaEndpoints(member)[0]!.baseUrl;
    const headers = { authorization: `Bearer ${grant(member)}`, "content-type": "application/json" };
    const image = () => fetch(`${base}/images/generations`, { method: "POST", headers, body: '{"model":"canvas"}' });
    expect((await image()).status).toBe(200);
    expect(bridge.calls.at(-1)).toMatchObject({ person: owner, operation: { http_path: "/images/generations", json: '{"model":"canvas"}' } });
    service.update(owner, { shareWith: {} });
    expect(service.announced(member)).toBeNull();
    expect((await image()).status).toBe(403);
    service.update(owner, { shareWith: { people: [member] } });
    bridge.online.delete(owner);
    expect(service.announced(member)).toBeNull();
    expect((await image()).status).toBe(503);
    expect(bridge.calls).toHaveLength(1);
  });

  it("carries voice multipart and binary media, with the desktop's methods and limits", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    const id = service.read(owner).endpoints[0]!.id;
    const uses = ["images.generations", "audio.speech", "audio.transcriptions"];
    service.publish(owner, { endpoints: [{ id, models: ["demo"], details: [{ id: "demo", capabilities: uses }] }] });
    const base = service.mediaEndpoints(owner)[0]!.baseUrl;
    const headers = { authorization: `Bearer ${grant(owner)}` };
    const audio = new Uint8Array([0, 255, 128]);
    const form = new FormData();
    form.set("model", "demo");
    form.set("file", new Blob([audio], { type: "audio/wav" }), "clip.wav");
    const dictation = new Request(`${base}/audio/transcriptions`, { method: "POST", headers, body: form });
    const body = Buffer.from(await dictation.clone().arrayBuffer());
    expect((await fetch(dictation)).ok).toBe(true);
    expect(bridge.calls.at(-1)?.operation).toMatchObject({ http_path: "/audio/transcriptions", body_base64: body.toString("base64"), content_type: dictation.headers.get("content-type") });
    expect((await fetch(`${base}/audio/transcriptions`, { method: "POST", headers, body: "{}" })).status).toBe(415);
    expect((await fetch(`${base}/voices`, { headers })).ok).toBe(true);
    expect((await fetch(`${base}/audio/voices`, { headers })).ok).toBe(true);
    expect((await fetch(`${base}/voices`, { headers, method: "POST" })).status).toBe(405);
    expect((await fetch(`${base}/audio/voices`, { headers, method: "POST" })).status).toBe(405);
    expect((await fetch(`${base}/images/edits`, { headers, method: "POST" })).status).toBe(404);
    let encoded = Buffer.from(audio).toString("base64");
    Object.assign(bridge, { request: async () => ({ localModel: { status: 200, contentType: "audio/wav", bodyBase64: encoded } }) });
    const speak = () => fetch(`${base}/audio/speech`, { headers, method: "POST", body: '{"model":"demo"}' });
    const spoken = await speak();
    expect(spoken.headers.get("content-type")).toBe("audio/wav");
    expect(new Uint8Array(await spoken.arrayBuffer())).toEqual(audio);
    encoded = "!";
    expect((await speak()).status).toBe(502);
    encoded = Buffer.alloc(8_000_001).toString("base64");
    expect((await speak()).status).toBe(502);
  });

  it("gives a server saved with no name no name of its own, never its port (#8188)", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    const saved = service.update(owner, { expose: true, endpoints: [{ id: "", baseUrl: "http://127.0.0.1:8100/v1" }] });
    expect(saved.ok).toBe(true);
    const id = service.read(owner).endpoints[0]!.id;
    service.publish(owner, { endpoints: [{ id, models: ["clef-flash"], details: [{ id: "clef-flash", capabilities: ["systemone"] }] }] });
    const [endpoint] = service.mediaEndpoints(owner);
    expect(endpoint).toMatchObject({ uses: { decision: ["clef-flash"] } });
    // the menu then names the computer, as for a server that was given no name
    expect(endpoint!.label).toBe("");
  });

  it("carries a decision model's questions only to a model that announces it (#8129)", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    const id = service.read(owner).endpoints[0]!.id;
    service.publish(owner, { endpoints: [{ id, label: "Office server", models: ["clef-flash", "demo-voice"], details: [
      { id: "clef-flash", capabilities: ["systemone"] }, { id: "demo-voice", capabilities: ["audio.speech"] },
    ] }] });
    const [endpoint] = service.mediaEndpoints(owner);
    expect(endpoint).toMatchObject({ uses: { decision: ["clef-flash"], speech: ["demo-voice"] }, label: "Office server" });
    // the server's stable identity, the same on every route to it (#8182's review)
    expect(endpoint).toMatchObject({ hostId: injectHostId(owner, id) });
    const headers = { authorization: `Bearer ${grant(owner)}` };
    const answer = '{"answers":{"answer":{"type":"noul","noul":0.9}}}';
    Object.assign(bridge, { request: async (person: string, operation: DesktopBridgeOperation) => {
      bridge.calls.push({ person, operation });
      return { localModel: { status: 200, contentType: "application/json", body: answer } };
    } });
    const ask = (model: string, method = "POST") => fetch(`${endpoint!.baseUrl}/systemone`, { method, headers, ...(method === "POST" ? { body: JSON.stringify({ model, state: {}, questions: {} }) } : {}) });
    const decided = await ask("clef-flash");
    expect(decided.status).toBe(200);
    expect(await decided.text()).toBe(answer);
    expect(bridge.calls.at(-1)).toMatchObject({ person: owner, operation: { action: "local_model", http_method: "POST", http_path: "/systemone" } });
    const carried = bridge.calls.length;
    // a model that speaks but does not decide, a model nobody published, the other method
    expect((await ask("demo-voice")).status).toBe(503);
    expect((await ask("ghost")).status).toBe(503);
    expect((await ask("clef-flash", "GET")).status).toBe(405);
    expect(bridge.calls.length).toBe(carried);
  });

  it("reads the use a carried media path serves from the path, speech for the voice paths", async () => {
    const { mediaUseOfPath } = await import("./local-model-catalog.ts");
    expect(["/images/generations", "/audio/transcriptions", "/systemone", "/audio/speech", "/voices", "/audio/voices"].map(mediaUseOfPath))
      .toEqual(["images", "transcription", "decision", "speech", "speech", "speech"]);
  });

  it("holds the desktop's capability list equal to the shared one", async () => {
    const { LOCAL_MODEL_CAPABILITIES: desktop } = await import("../../electron/local-models.mjs");
    const { LOCAL_MODEL_CAPABILITIES: shared } = await import("../../shared/local-model-engines.ts");
    expect([...desktop].sort()).toEqual(Object.values(shared).flat().sort());
    // #8129: a decision model is announced by `systemone`, on both sides
    expect(shared.decision).toEqual(["systemone"]);
    expect(desktop).toContain("systemone");
  });

  it("labels the Splash catalog by name and keeps its context window", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    const models = ["demo-chat", "demo-chat-compact", "demo-chat-reasoner", "solo-name"];
    const details = [
      ...models.slice(0, 3).map((id) => ({ id, name: "Demo Chat", contextLength: 262144 })),
      { id: "solo-name", name: "Solo Model" },
    ];
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models, details }] }).ok).toBe(true);
    const rows = service.modelsFor(owner);
    expect(rows.map((row) => row.label)).toEqual([
      "Demo Chat",
      "Demo Chat Compact",
      "Demo Chat Reasoner",
      "Solo Model",
    ]);
    expect(rows[0]?.contextWindow).toBe(262144);
    expect(rows[3]?.contextWindow).toBeUndefined();
    const [instance] = service.overlay([{ models: { default: "cloud", options: [{ id: "cloud", label: "Cloud" }] as { id: string; label: string; custom?: boolean; local?: boolean }[] } }], owner);
    const local = instance!.models.options.filter((option) => option.local);
    expect(local).toHaveLength(4);
    expect(local.every((option) => option.custom === true)).toBe(true);
    // An unknown detail field refuses the catalog; a plain id list (an older desktop) still works.
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models, details: [{ id: models[0], url: "http://127.0.0.1:8002/v1" }] }] }).ok).toBe(false);
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }] }).ok).toBe(true);
    expect(service.modelsFor(owner).map((row) => row.label)).toEqual(["demo-chat"]);
  });

  it("shows the model name alone, with no host, port or server prefix (2026-10-26)", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    // A server the person never named reads ":8000" as its label.
    service.publish(owner, { endpoints: [
      { id: "desk8000", label: ":8000", models: ["Demo-Long-Context-Chat", "Demo-Compact-Chat"] },
    ] });
    const rows = service.modelsFor(owner);
    expect(rows.map((row) => row.label)).toEqual(["Demo-Long-Context-Chat", "Demo-Compact-Chat"]);
    expect(rows.every((row) => row.server === undefined && row.sharedBy === undefined)).toBe(true);
    // The technical id stays the row's id.
    expect(rows[0]!.id).toContain("::Demo-Long-Context-Chat");
    const [instance] = service.overlay([{ models: { default: "cloud", options: [{ id: "cloud", label: "Cloud" }] as { id: string; label: string; local?: boolean; server?: string; sharedBy?: string }[] } }], owner);
    expect(instance!.models.options.filter((option) => option.local).map((option) => option.label)).toEqual(["Demo-Long-Context-Chat", "Demo-Compact-Chat"]);
  });

  it("names who shares a model from another person's computer, never an email or an id", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    const other = "pr_other";
    bridge.online.add(owner);
    service.publish(owner, { endpoints: [{ id: "desk8000", label: "Demo studio", models: ["Demo-Long-Context-Chat"] }] });
    expect(service.update(owner, { share: true }).ok).toBe(true);
    const [row] = service.modelsFor(other);
    expect(row).toMatchObject({ label: "Demo-Long-Context-Chat", sharedBy: "Ada Nimbus" });
    expect(JSON.stringify(row)).not.toContain("pr_owner@");
    const [instance] = service.overlay([{ models: { default: "cloud", options: [{ id: "cloud", label: "Cloud" }] as { id: string; label: string; local?: boolean; sharedBy?: string }[] } }], other);
    expect(instance!.models.options.find((option) => option.local)?.sharedBy).toBe("Ada Nimbus");
  });

  it("adds the server as a hint only when two servers of one computer expose the same name", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    service.publish(owner, { endpoints: [
      { id: "desk8000", label: "Demo studio", models: ["Demo-Long-Context-Chat", "Only-Here"] },
      { id: "desk8002", label: ":8002", models: ["Demo-Long-Context-Chat"] },
    ] });
    const rows = service.modelsFor(owner);
    expect(rows.map((row) => [row.label, row.server])).toEqual([
      ["Demo-Long-Context-Chat", "Demo studio"],
      ["Only-Here", undefined],
      ["Demo-Long-Context-Chat", ":8002"],
    ]);
    const [instance] = service.overlay([{ models: { default: "cloud", options: [] as { id: string; label: string; local?: boolean; server?: string }[] } }], owner);
    expect(instance!.models.options.filter((option) => option.server).map((option) => option.server)).toEqual(["Demo studio", ":8002"]);
  });

  it("refuses a desktop model on an engine that cannot reach it, before the turn starts", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }] });
    const modelId = encodeInjectId(injectHostId(owner, "desk8002"), "demo-chat");
    // This server was not probed as speaking the Anthropic protocol.
    expect(() => service.assertAvailable(owner, modelId, "claudeAgent")).toThrow(DESKTOP_MODEL_NO_ANTHROPIC);
    expect(() => service.assertAvailable(owner, modelId, "geminiAgent")).toThrow(DESKTOP_MODEL_WRONG_ENGINE);
    for (const kind of ["piAgent", "codex", "grokAgent", "kimiAgent", "opencodeGo"]) {
      expect(() => service.assertAvailable(owner, modelId, kind)).not.toThrow();
    }
    expect(() => service.assertAvailable(owner, "claude-sonnet-5", "claudeAgent")).not.toThrow();
  });

  it("surfaces per-endpoint probe status for the panel, without adding a non-answering server to the picker", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    expect(service.update(owner, { expose: true, endpoints: [
      { id: "desk8002", label: "Splash", baseUrl: "http://127.0.0.1:8002/v1" },
      { id: "desk8000", label: "Demo studio", baseUrl: "http://127.0.0.1:8000/v1" },
      { id: "desk9337", label: "llama-server", baseUrl: "http://127.0.0.1:9337/v1" },
    ] }).ok).toBe(true);
    expect(service.publish(owner, {
      endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }],
      probes: [
        { id: "desk8002", status: "answered" },
        { id: "desk8000", status: "needs_key" },
        { id: "desk9337", status: "offline" },
      ],
    }).ok).toBe(true);
    const view = service.read(owner);
    expect(view.probes).toEqual([
      { id: "desk8002", status: "answered" },
      { id: "desk8000", status: "needs_key" },
      { id: "desk9337", status: "offline" },
    ]);
    // Only the server that answered with models reaches the picker.
    expect(service.modelsFor(owner).map((row) => row.label)).toEqual(["demo-chat"]);
    // An unknown status, or an id for an endpoint the person removed, is refused or dropped.
    expect(service.publish(owner, { endpoints: [], probes: [{ id: "desk8002", status: "maybe" }] }).ok).toBe(false);
    expect(service.publish(owner, { endpoints: [], probes: [{ id: "deskgone", status: "offline" }] }).ok).toBe(true);
    expect(service.read(owner).probes).toEqual([]);
    // An older desktop that publishes no probes leaves the picker row standing.
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }] }).ok).toBe(true);
    expect(service.modelsFor(owner).map((row) => row.label)).toEqual(["demo-chat"]);
    // Turning expose off clears the probes with the catalog.
    service.update(owner, { expose: false });
    expect(service.read(owner).probes).toEqual([]);
  });

  it("hides an offline desktop and fails the turn as unavailable", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    service.update(owner, { expose: true, share: true });
    service.publish(owner, { endpoints: [{ id: "desk8002", label: "Splash", models: ["demo-chat"] }] });
    const hostId = injectHostId(owner, "desk8002");
    const modelId = encodeInjectId(hostId, "demo-chat");
    bridge.online.delete(owner);
    expect(service.modelsFor(owner)).toEqual([]);
    expect(service.modelsFor("pr_other")).toEqual([]);
    expect(localHost(hostId)?.baseUrl.startsWith("http://127.0.0.1:")).toBe(true);
    expect(() => service.assertAvailable(owner, modelId)).toThrow(DESKTOP_MODEL_UNAVAILABLE);
    const response = await post(service.portNumber(), hostId, grant(owner));
    expect(response.status).toBe(503);
    expect(await response.text()).toBe(DESKTOP_MODEL_UNAVAILABLE);
    expect(bridge.calls).toHaveLength(0);
    service.update(owner, { expose: false });
    expect(localHost(hostId)).toBeUndefined();
    expect(() => service.assertAvailable(owner, modelId)).toThrow(DESKTOP_MODEL_UNAVAILABLE);
    expect(() => service.assertAvailable(owner, "claude-sonnet-5")).not.toThrow();
  });
  // #1137: a bot shared by its owner and running on the owner's computer's
  // model: when the owner pays, the turn of someone else runs under the
  // owner's grant (index.ts desktopModelPersonFor), so the relay serves it
  // even with sharing off. The other person still never reaches the model
  // directly, and an offline computer is named as the owner's.
  it("serves the owner's grant with sharing off, never the other person's (owner pays, #1137)", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    const other = "pr_other";
    bridge.online.add(owner);
    expect(service.update(owner, { expose: true, share: false }).ok).toBe(true);
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Demo studio", models: ["demo-chat"] }] }).ok).toBe(true);
    const hostId = injectHostId(owner, "desk8002");
    const modelId = encodeInjectId(hostId, "demo-chat");
    expect(service.personOfModel(modelId)).toBe(owner);
    expect(service.personOfModel("claude-sonnet-5")).toBeNull();
    // the other person's own grant: refused, as before
    expect((await post(service.portNumber(), hostId, grant(other))).status).toBe(403);
    expect(() => service.assertAvailable(other, modelId)).toThrow(DESKTOP_MODEL_UNAVAILABLE);
    // the owner pays: the turn carries the owner's grant, the relay answers
    expect(() => service.assertAvailable(owner, modelId)).not.toThrow();
    const served = await post(service.portNumber(), hostId, grant(owner));
    expect(served.status).toBe(200);
    expect(bridge.calls.at(-1)?.person).toBe(owner);
    expect(service.ownerComputerOffline(owner, modelId)).toBe(false);
    // the owner's computer goes offline: said as the owner's, not as access
    bridge.online.delete(owner);
    expect(service.ownerComputerOffline(owner, modelId)).toBe(true);
    expect(service.ownerComputerOffline("PR_OWNER", modelId)).toBe(true);
    // another person's model, or a cloud model, is never "the owner's offline"
    expect(service.ownerComputerOffline(other, modelId)).toBe(false);
    expect(service.ownerComputerOffline(owner, "claude-sonnet-5")).toBe(false);
    expect(() => service.assertAvailable(owner, modelId)).toThrow(DESKTOP_MODEL_UNAVAILABLE);
  });
  // The maintainer, 2026-10-27: the composer does not send while the computer or the
  // local server behind a bot's model is down, and comes back with it.
  it("says how the computer-shared server behind a model is doing", async () => {
    const { service, bridge } = await start();
    const owner = "pr_owner";
    bridge.online.add(owner);
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Demo studio", models: ["demo-chat"] }] }).ok).toBe(true);
    const modelId = encodeInjectId(injectHostId(owner, "desk8002"), "demo-chat");
    expect(service.reach(modelId)).toBe("ok");
    // the local server stops: the desktop publishes without it, probed offline
    expect(service.publish(owner, { endpoints: [], probes: [{ id: "desk8002", status: "offline" }] }).ok).toBe(true);
    expect(service.reach(modelId)).toBe("server_offline");
    // the computer goes away
    bridge.online.delete(owner);
    expect(service.reach(modelId)).toBe("computer_offline");
    // both come back
    bridge.online.add(owner);
    expect(service.publish(owner, { endpoints: [{ id: "desk8002", label: "Demo studio", models: ["demo-chat"] }], probes: [{ id: "desk8002", status: "answered" }] }).ok).toBe(true);
    expect(service.reach(modelId)).toBe("ok");
    // any other model is unknown, never a block
    expect(service.reach("claude-sonnet-5")).toBe("unknown");
    expect(service.reach("omlx::qwen3")).toBe("unknown");
  });
});

it.each([
  { path: "/chat/completions", truncated: false }, { path: "/messages", truncated: false },
  { path: "/chat/completions", truncated: true },
])("delivers the first SSE bytes before the linked desktop completes $path, truncated=$truncated", async ({ path, truncated }) => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-stream-"));
  dirs.push(dir);
  const person = "pr_owner";
  const session = "fixture-session";
  const secret = "a".repeat(64);
  const id = randomUUID();
  const bridge = new DesktopBridges((key) => key === session ? person : null);
  bridge.register({ id, name: "Test desktop", platform: "linux", attachmentsDir: "/tmp",
    capabilities: { shell: false, browser: false, files: false, fetch: false, computer: false, localVm: false, localModels: true } }, session, secret);
  const service = new DesktopLocalModels(dir, bridge);
  services.push(service);
  await service.listen();
  const endpoint = SEED_ENDPOINTS[0]!.id;
  service.publish(person, { endpoints: [{ id: endpoint, label: "Test model", models: ["fixture"], anthropic: true }] });
  const response = post(service.portNumber(), injectHostId(person, endpoint), grant(person), path);
  try {
    const job = await bridge.poll(id, session, secret, 2000);
    expect(job?.operation.arguments?.streamResponse).toBe(true);
    const jobId = job!.id;
    const data = Buffer.from("data: first\n\n");
    const chunk = { offset: 0, status: 200, data: data.toString("base64") };
    await expect(bridge.localModelChunk(id, "other-session", secret, jobId, chunk)).rejects.toThrow();
    expect(await bridge.localModelChunk(id, session, secret, "other-job", chunk)).toBe(false);
    expect(await bridge.localModelChunk(id, session, secret, jobId, { ...chunk, data: "not-base64" })).toBe(false);
    expect(await bridge.localModelChunk(id, session, secret, jobId, { ...chunk, data: Buffer.alloc(32_769).toString("base64") })).toBe(false);
    expect(await bridge.localModelChunk(id, session, secret, jobId, chunk)).toBe(true);
    expect(await bridge.localModelChunk(id, session, secret, jobId, chunk)).toBe(false);
    const body = (await response).body!.getReader();
    expect(Buffer.from((await body.read()).value!)).toEqual(data);
    if (truncated) {
      bridge.complete(id, session, secret, jobId, { localModel: { streamBytes: data.length + 1 } });
      await expect(body.read()).rejects.toThrow();
      return;
    }
    const last = Buffer.from("data: [DONE]\n\n");
    expect(await bridge.localModelChunk(id, session, secret, jobId, { ...chunk, offset: data.length, data: last.toString("base64") })).toBe(true);
    bridge.complete(id, session, secret, jobId, { localModel: { streamBytes: data.length + last.length } });
    expect(Buffer.from((await body.read()).value!)).toEqual(last);
    expect((await body.read()).done).toBe(true);
    expect(await bridge.localModelChunk(id, session, secret, jobId, chunk)).toBe(false);
  } finally { bridge.close(); await response.catch(() => {}); }
});

// M-20261207-025: a call's voice from the person's computer is heard as the
// computer makes it. The proxy answers in the audio type the first block
// names, and refuses a block without an audio type or with another one.
it("delivers a spoken answer's first audio before the linked desktop completes, in its audio type", async () => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-speech-"));
  dirs.push(dir);
  const person = "pr_owner";
  const session = "fixture-session";
  const secret = "a".repeat(64);
  const id = randomUUID();
  const bridge = new DesktopBridges((key) => key === session ? person : null);
  bridge.register({ id, name: "Test desktop", platform: "linux", attachmentsDir: "/tmp",
    capabilities: { shell: false, browser: false, files: false, fetch: false, computer: false, localVm: false, localModels: true, localMedia: true } }, session, secret);
  const service = new DesktopLocalModels(dir, bridge);
  services.push(service);
  await service.listen();
  const endpoint = SEED_ENDPOINTS[0]!.id;
  service.publish(person, { endpoints: [{ id: endpoint, label: "Test voice", models: ["fixture-voice"], details: [{ id: "fixture-voice", capabilities: ["audio.speech"] }] }] }, id);
  const response = fetch(`${service.mediaEndpoints(person)[0]!.baseUrl}/audio/speech`, {
    method: "POST", headers: { authorization: `Bearer ${grant(person)}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "fixture-voice", input: "Bonjour", response_format: "pcm" }),
  });
  try {
    const job = await bridge.poll(id, session, secret, 2000);
    expect(job?.operation).toMatchObject({ http_path: "/audio/speech", arguments: { streamResponse: true } });
    const jobId = job!.id;
    const first = Buffer.from([1, 0, 2, 0]);
    const chunk = { offset: 0, status: 200, contentType: "audio/pcm", data: first.toString("base64") };
    for (const contentType of [undefined, "text/event-stream", "audio/pcm\r\nx-evil: 1", `audio/${"x".repeat(100)}`]) {
      expect(await bridge.localModelChunk(id, session, secret, jobId, { ...chunk, contentType })).toBe(false);
    }
    expect(await bridge.localModelChunk(id, session, secret, jobId, chunk)).toBe(true);
    const answer = await response;
    expect(answer.headers.get("content-type")).toBe("audio/pcm");
    const body = answer.body!.getReader();
    expect(Buffer.from((await body.read()).value!)).toEqual(first);
    const last = Buffer.from([3, 0]);
    // the type stays the first block's
    expect(await bridge.localModelChunk(id, session, secret, jobId, { ...chunk, offset: first.length, contentType: "audio/wav", data: last.toString("base64") })).toBe(false);
    expect(await bridge.localModelChunk(id, session, secret, jobId, { ...chunk, offset: first.length, data: last.toString("base64") })).toBe(true);
    bridge.complete(id, session, secret, jobId, { localModel: { streamBytes: first.length + last.length } });
    expect(Buffer.from((await body.read()).value!)).toEqual(last);
    expect((await body.read()).done).toBe(true);
  } finally { bridge.close(); await response.catch(() => {}); }
});

function modelsJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("solo server local models", () => {
  function solo(fetchImpl: typeof fetch, paired = false, names: (person: string) => string = () => "") {
    const dir = mkdtempSync(join(tmpdir(), "sagax-solo-models-"));
    dirs.push(dir);
    const keys = new LocalModelEndpointKeys(dir, () => ({ kind: "key", key: Buffer.alloc(32, 7) }));
    const bridge = { connected: () => paired, current: () => paired ? { name: "Demo" } : null, request: async () => ({}) };
    const service = new DesktopLocalModels(dir, bridge, names, () => [], () => 0, () => "en", { solo: true, keys, fetchImpl });
    services.push(service);
    return service;
  }
  // #9621: on a solo server a shared model is probed by the server itself and
  // no desktop publishes it; the owner and a chosen recipient must still get
  // through to the endpoint's own catalog, with the endpoint's own key.
  it("shares a networked model with the owner and chosen people on a solo server, and refuses anyone else", async () => {
    const calls: { url: string; authorization: string | undefined }[] = [];
    const send: typeof fetch = (input, init) => {
      const url = String(input);
      calls.push({ url, authorization: new Headers(init?.headers).get("authorization") ?? undefined });
      const path = url.slice(endpoint.baseUrl.length);
      if (path === "/models") return Promise.resolve(modelsJson({ data: [{ id: "demo-chat" }] }));
      if (path === "/chat/completions") return Promise.resolve(new Response("{\"ok\":true}", { status: 200, headers: { "content-type": "application/json" } }));
      return Promise.resolve(new Response("no", { status: 404 }));
    };
    const service = solo(send, false, (person) => ({ ada: "Ada Nimbus" })[person] ?? "");
    await service.listen();
    expect(service.read("ada").transport).toBe("server");
    expect(service.update("ada", { endpoints: [endpoint] }).ok).toBe(true);
    await service.prepare("ada");
    expect(service.read("ada").published.map((row) => row.id)).toEqual([endpoint.id]);
    const hostId = ownInjectHostId("ada", endpoint.id);
    expect(ownInjectHostIds()).toContain(hostId);
    const run = (person: string) => withDesktopModelPerson(person, () => fetch(`http://127.0.0.1:${service.portNumber()}/solo/${hostId}/v1/chat/completions`, {
      method: "POST", headers: { authorization: `Bearer ${desktopModelApiKey()}`, "content-type": "application/json" }, body: JSON.stringify({ model: "demo-chat" }),
    }));
    // the owner's own request reaches the endpoint with the saved key (none: "local")
    expect((await run("ada")).status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ url: endpoint.baseUrl + "/chat/completions", authorization: "Bearer local" });
    // not shared yet: a chosen person and anyone else are refused
    expect((await run("friend")).status).toBe(403);
    expect((await run("other")).status).toBe(403);
    // sharing on: the chosen person reaches it, labelled by the owner
    expect(service.update("ada", { shareWith: { people: ["FRIEND"], teams: [] } }).ok).toBe(true);
    expect(service.modelsFor("friend")[0]?.sharedBy).toBe("Ada Nimbus");
    expect((await run("friend")).status).toBe(200);
    expect((await run("other")).status).toBe(403);
    // a saved key is the one sent to the endpoint, never the proxy grant
    service.update("ada", { endpoints: [endpoint], keys: { [endpoint.id]: "fixture" } });
    await service.prepare("ada");
    calls.length = 0;
    expect((await run("friend")).status).toBe(200);
    expect(calls.at(-1)?.authorization).toBe("Bearer fixture");
  });

  // A real turn: the picker row the recipient sees is decoded by the driver,
  // pointed at this server's proxy with the turn's grant, and the proxy is the
  // only place the endpoint's address and key are reached.
  it("routes a real turn to a shared model through the proxy, listed once, and cuts it with the share", async () => {
    const calls: { url: string; authorization: string | undefined }[] = [];
    const send: typeof fetch = (input, init) => {
      const url = String(input);
      calls.push({ url, authorization: new Headers(init?.headers).get("authorization") ?? undefined });
      const path = url.slice(endpoint.baseUrl.length);
      if (path === "/models") return Promise.resolve(modelsJson({ data: [{ id: "demo-chat" }] }));
      if (path === "/chat/completions") return Promise.resolve(new Response("{\"ok\":true}", { status: 200, headers: { "content-type": "application/json" } }));
      return Promise.resolve(new Response("no", { status: 404 }));
    };
    const service = solo(send);
    await service.listen();
    service.update("ada", { endpoints: [endpoint], keys: { desk9001: "fixture" } });
    await service.prepare("ada");
    const hostId = ownInjectHostId("ada", endpoint.id);
    const modelId = encodeInjectId(hostId, "demo-chat");
    const rows = (person: string) => service.overlay([{ models: { default: "", options: [] as { id: string; label: string }[] } }], person)[0]!.models.options;
    // the owner sees the model once; nobody else sees it before the share
    expect(rows("ada").map((row) => row.id)).toEqual([modelId]);
    expect(rows("friend")).toEqual([]);
    const turn = (person: string) => withDesktopModelPerson(person, () => {
      const env: Record<string, string | undefined> = {};
      applyOpenAIInject(env, modelId);
      expect(env.OPENAI_BASE_URL).toBe(`http://127.0.0.1:${service.portNumber()}/solo/${hostId}/v1`);
      expect(env.OPENAI_API_KEY).toBe(desktopModelApiKey());
      return fetch(env.OPENAI_BASE_URL! + "/chat/completions", {
        method: "POST", headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ model: "demo-chat" }),
      });
    });
    expect((await turn("ada")).status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ url: endpoint.baseUrl + "/chat/completions", authorization: "Bearer fixture" });
    expect((await turn("friend")).status).toBe(403);
    service.update("ada", { shareWith: { people: ["FRIEND"], teams: [] } });
    expect(rows("friend").map((row) => row.id)).toEqual([modelId]);
    expect((await turn("friend")).status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ url: endpoint.baseUrl + "/chat/completions", authorization: "Bearer fixture" });
    // cutting the share cuts the next turn, and the row leaves the picker
    service.update("ada", { shareWith: { people: [], teams: [] } });
    expect(rows("friend")).toEqual([]);
    expect((await turn("friend")).status).toBe(403);
  });

  it("keeps a shared address out of the catalog every person reads", async () => {
    const seen: string[] = [];
    const service = solo(async () => modelsJson({ data: [{ id: "demo-chat" }] }));
    await service.listen();
    service.update("ada", { endpoints: [endpoint], keys: { desk9001: "fixture" } });
    await service.prepare("ada");
    const catalog = await mergeLocalInject(
      { default: "", options: [] },
      { SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => { seen.push(String(url)); return modelsJson({}, 404); },
    );
    expect(seen.some((url) => url.startsWith(endpoint.baseUrl) || url.includes("/solo/"))).toBe(false);
    expect(catalog.options.some((row) => row.id.startsWith("own"))).toBe(false);
  });

  it("keeps a paired desktop's models for a chosen person when the server probe finds nothing", async () => {
    const service = solo(async () => modelsJson({ data: [] }), true);
    await service.listen();
    service.update("ada", { endpoints: [endpoint], shareWith: { people: ["FRIEND"], teams: [] } });
    service.publish("ada", { endpoints: [{ id: endpoint.id, label: "Demo", models: ["paired-chat"] }] }, "deskX");
    await service.prepare("ada");
    const rows = service.overlay([{ models: { default: "", options: [] as { id: string; label: string }[] } }], "friend")[0]!.models.options;
    expect(rows.map((row) => row.id)).toEqual([encodeInjectId(injectHostId("ada", endpoint.id), "paired-chat")]);
  });

  it("cuts a shared turn at the proxy when the owner stops exposing", async () => {
    const service = solo(async () => modelsJson({ data: [{ id: "demo-chat" }] }));
    await service.listen();
    service.update("ada", { endpoints: [endpoint], shareWith: { people: ["FRIEND"], teams: [] } });
    await service.prepare("ada");
    const hostId = ownInjectHostId("ada", endpoint.id);
    const turn = () => withDesktopModelPerson("friend", () => fetch(`http://127.0.0.1:${service.portNumber()}/solo/${hostId}/v1/chat/completions`, {
      method: "POST", headers: { authorization: `Bearer ${desktopModelApiKey()}`, "content-type": "application/json" }, body: JSON.stringify({ model: "demo-chat" }),
    }));
    expect((await turn()).status).toBe(200);
    service.update("ada", { expose: false });
    expect((await turn()).status).toBe(403);
  });

  it("serves the re-probed catalog again once the endpoints change", async () => {
    const service = solo(async () => modelsJson({ data: [{ id: "demo-chat" }] }));
    await service.listen();
    service.update("ada", { endpoints: [endpoint], shareWith: { people: ["FRIEND"], teams: [] } });
    await service.prepare("ada");
    const hostId = ownInjectHostId("ada", endpoint.id);
    const turn = () => withDesktopModelPerson("friend", () => fetch(`http://127.0.0.1:${service.portNumber()}/solo/${hostId}/v1/chat/completions`, {
      method: "POST", headers: { authorization: `Bearer ${desktopModelApiKey()}`, "content-type": "application/json" }, body: JSON.stringify({ model: "demo-chat" }),
    }));
    expect((await turn()).status).toBe(200);
    service.update("ada", { endpoints: [endpoint] });
    expect((await turn()).status).toBe(403);
  });

  it("refuses a computer grant on the solo transport", async () => {
    const service = solo(async () => modelsJson({ data: [{ id: "demo-chat" }] }), true);
    await service.listen();
    service.update("ada", { endpoints: [endpoint], shareWith: { people: ["FRIEND"], teams: [] } });
    service.publish("ada", { endpoints: [{ id: endpoint.id, label: "Demo", models: ["demo-chat"] }] }, "deskX");
    await service.prepare("ada");
    const hostId = ownInjectHostId("ada", endpoint.id);
    const status = await withDesktopModelPerson("friend", () => fetch(`http://127.0.0.1:${service.portNumber()}/solo/${hostId}/v1/chat/completions`, {
      method: "POST", headers: { authorization: `Bearer ${desktopModelApiKey()}`, "content-type": "application/json" }, body: JSON.stringify({ model: "demo-chat" }),
    }), "deskX");
    expect(status.status).toBe(403);
  });

  it("refuses an own address on the desktop transport", async () => {
    const service = solo(async () => modelsJson({ data: [{ id: "demo-chat" }] }));
    await service.listen();
    service.update("ada", { endpoints: [endpoint], shareWith: { people: ["FRIEND"], teams: [] } });
    await service.prepare("ada");
    const hostId = ownInjectHostId("ada", endpoint.id);
    const status = await withDesktopModelPerson("friend", () => fetch(`http://127.0.0.1:${service.portNumber()}/d/${hostId}/v1/chat/completions`, {
      method: "POST", headers: { authorization: `Bearer ${desktopModelApiKey()}`, "content-type": "application/json" }, body: JSON.stringify({ model: "demo-chat" }),
    }));
    expect(status.status).toBe(403);
  });

  it("keeps image, voice and transcription turns with the owner on the solo transport", async () => {
    const calls: string[] = [];
    const service = solo(async (url, init) => {
      if (String(url).endsWith("/images/generations")) {
        calls.push(String(url));
        if (new Headers(init?.headers).get("authorization") !== "Bearer fixture") return modelsJson({}, 401);
        return modelsJson({ image: true });
      }
      return modelsJson({ data: [{ id: "demo-image", capabilities: ["images.generations"], ready: true }] });
    });
    await service.listen();
    service.update("ada", { endpoints: [endpoint], keys: { desk9001: "fixture" }, shareWith: { people: ["FRIEND"], teams: [] } });
    await service.prepare("ada");
    const hostId = injectHostId("ada", endpoint.id);
    const base = `http://127.0.0.1:${service.portNumber()}/solo/${hostId}/v1`;
    const run = (person: string) => withDesktopModelPerson(person, () => fetch(base + "/images/generations", {
      method: "POST", headers: { authorization: `Bearer ${desktopModelApiKey()}`, "content-type": "application/json" }, body: JSON.stringify({ model: "demo-image" }),
    }));
    expect((await run("ada")).status).toBe(200);
    expect(calls).toEqual([endpoint.baseUrl + "/images/generations"]);
    expect((await run("friend")).status).toBe(403);
    expect(calls).toHaveLength(1);
  });

  it("probes an added port, stays connected, and registers a distinct own host", async () => {
    const fetchImpl = (async (url: string) => {
      if (String(url).endsWith("/messages")) return new Response("no", { status: 404 });
      if (String(url).includes("127.0.0.1:9001")) return modelsJson({ data: [{ id: "demo-chat", name: "Demo chat", context_length: 8192 }] });
      return new Response("down", { status: 500 });
    }) as typeof fetch;
    const service = solo(fetchImpl);
    await service.listen();
    expect(service.read("ada").connected).toBe(true);
    expect(service.update("ada", { endpoints: [{ id: "desk9001", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1" }] }).ok).toBe(true);
    const view = await service.prepare("ada");
    expect(view.probes).toEqual([{ id: "desk9001", status: "answered" }]);
    expect(view.published[0]?.models).toEqual(["demo-chat"]);
    expect(view.connected).toBe(true);
    const ids = ownInjectHostIds();
    expect(ids).toHaveLength(1);
    expect(ids[0]?.startsWith("own")).toBe(true);
    expect(localHost(ids[0]!)?.baseUrl).toBe(`http://127.0.0.1:${service.portNumber()}/solo/${ids[0]}/v1`);
    const catalog = await mergeLocalInject({ default: "keep", options: [] }, { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" }, fetchImpl);
    expect(catalog.options.some((row) => row.id.startsWith(`${ids[0]}::`))).toBe(false);
  });

  it("reads a dead port as offline and still shows the card as connected", async () => {
    const fetchImpl = (async () => { throw new Error("down"); }) as typeof fetch;
    const service = solo(fetchImpl);
    expect(service.update("ada", { endpoints: [{ id: "desk9001", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1" }] }).ok).toBe(true);
    const view = await service.prepare("ada");
    expect(view.probes).toEqual([{ id: "desk9001", status: "offline" }]);
    expect(view.published).toEqual([]);
    expect(view.connected).toBe(true);
  });

  it("announces Ollama from the same probes, on its usual port only (D-20261215-026)", async () => {
    const fetchImpl = (async (url: string) => {
      if (String(url).endsWith("/messages")) return new Response("no", { status: 404 });
      if (String(url).includes("127.0.0.1:11434")) return modelsJson({ data: [{ id: "llama3" }] });
      return new Response("down", { status: 500 });
    }) as typeof fetch;
    const service = solo(fetchImpl);
    const saved = service.update("ada", { endpoints: [
      { id: "desk11434", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
      { id: "desk9001", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1" },
    ] });
    expect(saved.ok).toBe(true);
    await service.prepare("ada");
    expect(service.ollama("ada")).toEqual({ hostIds: ["desk11434"], responded: true });
  });

  it("reads an Ollama address that does not answer as found and not answered, and no Ollama where none is saved", async () => {
    const fetchImpl = (async () => new Response("down", { status: 500 })) as typeof fetch;
    const service = solo(fetchImpl);
    expect(service.ollama("ada")).toBe(null);
    service.update("ada", { endpoints: [{ id: "desk9001", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1" }] });
    await service.prepare("ada");
    expect(service.ollama("ada")).toBe(null);
    service.update("ada", { endpoints: [{ id: "desk11434", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" }] });
    await service.prepare("ada");
    expect(service.ollama("ada")).toEqual({ hostIds: ["desk11434"], responded: false });
  });

  it("announces an Ollama a connected computer published on its usual port", async () => {
    const { service, bridge } = await start();
    bridge.online.add("pr_owner");
    expect(service.publish("pr_owner", { endpoints: [{ id: "desk11434", label: "Ollama", models: ["llama3"] }] }).ok).toBe(true);
    expect(service.ollama("pr_owner")).toEqual({ hostIds: ["desk11434"], responded: true });
  });

  it("accepts an address on this network on a solo server and refuses it on an organization server", async () => {
    const fetchImpl = (async () => new Response("down", { status: 500 })) as typeof fetch;
    const service = solo(fetchImpl);
    // A synthetic LAN name exercises the same split without publishing a private address.
    const saved = service.update("ada", { endpoints: [{ id: "desk9001", label: "Lab", baseUrl: "http://demo.local:8081/v1" }] });
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.value.endpoints[0]?.baseUrl).toBe("http://demo.local:8081/v1");
    for (const baseUrl of ["https://127.0.0.1:8081/v1", "http://127.0.0.1:8081/v1/extra", "http://exemple.com:8081/v1"]) {
      expect(service.update("ada", { endpoints: [{ label: "no", baseUrl }] }).ok).toBe(false);
    }
    const { service: org } = await start();
    expect(org.update("ada", { endpoints: [{ label: "Lab", baseUrl: "http://demo.local:8081/v1" }] }).ok).toBe(false);
  });

  it("keeps the key out of the settings read, then uses it after a 401", async () => {
    const secret = "sk-solo-fixture-key";
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/messages")) return new Response("no", { status: 404 });
      const auth = new Headers(init?.headers).get("authorization") ?? "";
      if (!auth.includes(secret)) return new Response("unauthorized", { status: 401 });
      return modelsJson({ data: [{ id: "demo-chat" }] });
    }) as typeof fetch;
    const service = solo(fetchImpl);
    expect(service.update("ada", { endpoints: [{ id: "desk9001", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1" }] }).ok).toBe(true);
    const locked = await service.prepare("ada");
    expect(locked.probes).toEqual([{ id: "desk9001", status: "needs_key" }]);
    expect(locked.published).toEqual([]);
    const saved = service.update("ada", { keys: { desk9001: secret } });
    expect(saved.ok).toBe(true);
    expect(JSON.stringify(saved)).not.toContain(secret);
    if (saved.ok) expect(saved.value.keyed).toEqual(["desk9001"]);
    const open = await service.prepare("ada");
    expect(open.probes).toEqual([{ id: "desk9001", status: "answered" }]);
    expect(open.published[0]?.models).toEqual(["demo-chat"]);
    expect(JSON.stringify(open)).not.toContain(secret);
  });

  it("keeps an image model out of the chat list and announces it", async () => {
    const fetchImpl = (async (url: string) => {
      if (String(url).endsWith("/messages")) return new Response("no", { status: 404 });
      return modelsJson({ data: [
        { id: "demo-chat" },
        { id: "demo-image", capabilities: ["images.generations"], ready: true },
      ] });
    }) as typeof fetch;
    const service = solo(fetchImpl);
    // An announcement now requires a listening transport, as on a paired desktop.
    await service.listen();
    expect(service.update("ada", { endpoints: [{ id: "desk9001", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1" }] }).ok).toBe(true);
    const view = await service.prepare("ada");
    expect(view.published[0]?.models).toEqual(["demo-chat"]);
    expect(view.published[0]?.models).not.toContain("demo-image");
    expect(service.announced("ada")?.images).toContain("demo-image");
  });

  const endpoint = { id: "desk9001", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1" };

  it("keeps paired rows and solo rows through a probe and a republication", async () => {
    const service = solo(async () => modelsJson({ data: [{ id: "solo-chat" }] }), true);
    await service.listen();
    service.update("ada", { endpoints: [endpoint] });
    const publish = () => service.publish("ada", { endpoints: [{ id: endpoint.id, label: "Demo", models: ["paired-chat"] }] });
    expect(publish().ok).toBe(true);
    await service.prepare("ada");
    // The probed model is served by the server, the paired one by the desktop.
    expect(service.modelsFor("ada").map((row) => [row.model, row.host])).toEqual([["solo-chat", ownInjectHostId("ada", endpoint.id)], ["paired-chat", injectHostId("ada", endpoint.id)]]);
    expect(publish().ok).toBe(true);
    expect(service.read("ada").published[0]?.models).toEqual(["solo-chat", "paired-chat"]);
    expect(ownInjectHostIds()).toHaveLength(1);
  });

  it("serves only announced media through the solo transport with the endpoint credential", async () => {
    const calls: string[] = [];
    const service = solo(async (url, init) => {
      if (String(url).endsWith("/images/generations")) {
        calls.push(String(url));
        if (new Headers(init?.headers).get("authorization") !== "Bearer fixture") return modelsJson({}, 401);
        return modelsJson({ image: true });
      }
      return modelsJson({ data: [{ id: "demo-image", capabilities: ["images.generations"], ready: true }] });
    });
    await service.listen();
    service.update("ada", { endpoints: [endpoint], keys: { desk9001: "fixture" } });
    await service.prepare("ada");
    const base = service.mediaEndpoints("ada")[0]!.baseUrl;
    const run = (person: string, model: string) => fetch(base + "/images/generations", {
      method: "POST", headers: { authorization: "Bearer " + grant(person) }, body: JSON.stringify({ model }),
    });
    expect((await run("other", "demo-image")).status).toBe(403);
    expect((await run("ada", "unknown")).status).toBe(403);
    expect(await (await run("ada", "demo-image")).json()).toEqual({ image: true });
    expect(calls).toEqual([endpoint.baseUrl + "/images/generations"]);
  });

  it("rolls a move back on provider failure and transfers the credential on retry", async () => {
    const service = solo(async (_url, init) => new Headers(init?.headers).get("authorization") === "Bearer fixture"
      ? modelsJson({ data: [{ id: "demo-chat" }] }) : modelsJson({}, 401));
    service.update("ada", { endpoints: [], expose: false });
    const move = (persist: () => Promise<void>) => service.takeOver("ada", endpoint.baseUrl, endpoint.label, "fixture", persist);
    await expect(move(async () => { throw new Error("write failed"); })).rejects.toThrow("write failed");
    expect(service.read("ada")).toMatchObject({ endpoints: [], keyed: [], expose: false });
    const view = await move(async () => {});
    expect(view?.published[0]?.models).toEqual(["demo-chat"]);
    expect(view?.keyed).toEqual([view?.endpoints[0]?.id]);
    expect(JSON.stringify(view)).not.toContain("fixture");
    service.update("ada", { endpoints: [{ ...view!.endpoints[0], baseUrl: "http://127.0.0.1:9002/v1" }] });
    expect((await service.prepare("ada")).keyed).toEqual([]);
  });

  it("keeps the previous key and media catalog when takeover of an existing endpoint fails", async () => {
    const service = solo(async (_url, init) => new Headers(init?.headers).get("authorization") === "Bearer prior"
      ? modelsJson({ data: [{ id: "demo-speech", capabilities: ["audio.speech"] }] }) : modelsJson({}, 401));
    await service.listen();
    service.update("ada", { endpoints: [endpoint], keys: { desk9001: "prior" } });
    await service.prepare("ada");
    await expect(service.takeOver("ada", endpoint.baseUrl, "Demo", "replacement", async () => {
      throw new Error("write failed");
    })).rejects.toThrow("write failed");
    expect(service.announced("ada")?.speech).toEqual(["demo-speech"]);
    expect((await service.prepare("ada")).probes[0]?.status).toBe("answered");
    expect(service.read("ada").endpoints).toEqual([endpoint]);
  });

  it("never replaces an unreadable sealed store when another endpoint changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-keys-"));
    dirs.push(dir);
    const open = (byte: number) => new LocalModelEndpointKeys(dir, () => ({ kind: "key", key: Buffer.alloc(32, byte) }));
    open(1).apply("ada", [["desk9001", "fixture"]]);
    expect(() => open(2).apply("ada", [["desk9002", "replacement"]])).toThrow();
    expect(open(1).ids("ada")).toEqual(["desk9001"]);
  });
});
