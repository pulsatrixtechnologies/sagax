import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import type { CatalogInstance } from "../../shared/provider-catalog.ts";
import { createMediaSourcesFor, type MediaProviderSource } from "../media/provider-sources.ts";
import type { VoiceModeDeps, VoiceSpeaker } from "./voice-mode-types.ts";
import { phoneVoiceChains } from "./voice-provider-routing.ts";
import type { VoiceKeyCandidate, VoiceKeys } from "./voice-keys.ts";

const OPENAI_KEY = "sk-test-openai-voice-chain";
const GRANT = "grant-for-tests-only";
const SERVER_KEY = "server-key-for-tests-only";

describe("phoneVoiceChains", () => {
  const speaker: VoiceSpeaker = { principalId: "pr_ada" };
  const resolved: VoiceKeys = {
    ok: true,
    keys: [{ key: "xai-test-key-0001aaaa", via: "speaker-key", source: "perspicax-key", last4: "aaaa" }],
  };

  it("lists each other provider in the route's order and does not issue a computer grant", async () => {
    let issued = false;
    const computer: MediaProviderSource = { id: "computer", label: "This computer", baseUrl: "http://127.0.0.1:9/v1", model: "demo-voice", payer: "computer" };
    const server: MediaProviderSource = { id: "server:lab", label: "Demo lab", baseUrl: "http://127.0.0.1:9/v1", model: "demo-voice", payer: "me" };
    const deps = {
      openai: { synthesize: () => undefined },
      providerKeys: (provider: string) => (provider === "openai"
        ? [{ key: OPENAI_KEY, via: "speaker-key", source: "voice-key", last4: "hain", provider: "openai" } satisfies VoiceKeyCandidate]
        : []),
      mediaSourcesFor: async (_person: string | null, use: string, _context: unknown, options?: { list?: boolean }) => {
        if (use !== "speech") return [];
        if (!options?.list) {
          issued = true;
          return [{ ...computer, key: GRANT }, { ...server, key: SERVER_KEY }];
        }
        return [computer, server];
      },
    } as unknown as VoiceModeDeps;
    const chains = await phoneVoiceChains(deps, speaker, resolved);
    expect(issued).toBe(false);
    expect(chains.map((chain) => chain.provider)).toEqual(["openai", "computer", "server:lab"]);
    expect(chains[0]!.voice_keys).toEqual([{ source: "voice-key", auth: "api-key", key: OPENAI_KEY }]);
    expect(chains[1]!.voice_keys).toEqual([{ source: "computer", auth: "api-key" }]);
    expect(chains[2]!.voice_keys).toEqual([{ source: "server", auth: "api-key" }]);
    expect(chains.some((chain) => chain.provider === "xai")).toBe(false);
    const text = JSON.stringify(chains);
    expect(text).not.toContain(GRANT);
    expect(text).not.toContain(SERVER_KEY);
  });

  it("still lists another provider when no xAI credential serves", async () => {
    const deps = {
      openai: { synthesize: () => undefined },
      providerKeys: (provider: string) => (provider === "openai"
        ? [{ key: OPENAI_KEY, via: "speaker-key", source: "voice-key", last4: "hain" } satisfies VoiceKeyCandidate]
        : []),
      mediaSourcesFor: async () => [],
    } as unknown as VoiceModeDeps;
    const chains = await phoneVoiceChains(deps, speaker, { ok: false, cause: "no_credentials" });
    expect(chains).toEqual([{ provider: "openai", voice_keys: [{ source: "voice-key", auth: "api-key", key: OPENAI_KEY }] }]);
  });

  it("returns nothing when the xAI resolution refused the person", async () => {
    let asked = false;
    const deps = { providerKeys: () => { asked = true; return []; } } as unknown as VoiceModeDeps;
    expect(await phoneVoiceChains(deps, speaker, { ok: false, cause: "payer_disabled" })).toEqual([]);
    expect(asked).toBe(false);
  });

  // The cases below run the real source resolver (createMediaSourcesFor),
  // not a stand-in list: the review of this change measured three defects
  // that a stand-in could not show.
  const servers: Server[] = [];
  const sockets: Socket[] = [];
  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.destroy();
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  });

  /** A speech server that accepts the connection and never answers. */
  async function silentServer(): Promise<string> {
    const server = createServer((socket) => { sockets.push(socket); });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  }

  const computer = () => [{ baseUrl: "http://computer.example.test/v1", uses: { speech: ["reader"] }, desktopId: "demo-computer" }];
  const ownKey = (provider: string) => (provider === "openai"
    ? [{ key: OPENAI_KEY, via: "speaker-key", source: "perspicax-key", last4: "hain", provider: "openai" } satisfies VoiceKeyCandidate]
    : []);

  it("keeps the person's computer and own key when the organization gave no xAI voice, as the app does", async () => {
    const deps = {
      openai: { synthesize: () => undefined },
      providerKeys: ownKey,
      mediaSourcesFor: createMediaSourcesFor({ organization: true, instances: () => [], server: () => null, orgMeansForMembers: () => false, computer }),
    } as unknown as VoiceModeDeps;
    const expected = [
      { provider: "openai", voice_keys: [{ source: "perspicax-key", auth: "api-key", key: OPENAI_KEY }] },
      { provider: "computer", voice_keys: [{ source: "computer", auth: "api-key" }] },
    ];
    for (const cause of ["server_engine_not_allowed", "perspicax_unreachable", "no_credentials"] as const) {
      expect(await phoneVoiceChains(deps, speaker, { ok: false, cause }), cause).toEqual(expected);
    }
    // the one rule that turns a person off is the app route's own
    expect(await phoneVoiceChains(deps, speaker, { ok: false, cause: "payer_disabled" })).toEqual([]);
    expect(await phoneVoiceChains(deps, { ...speaker, disabled: true }, resolved)).toEqual([]);
  });

  it("names a declared server without its key: the key never leaves without its address", async () => {
    const instance: CatalogInstance = {
      instanceId: "lab", displayName: "Demo lab", driverKind: "openai-compat", snapshot: { state: "available" },
      models: { options: [], uses: { speech: ["narrator"] } }, providerAccount: { serverId: "lab" },
    };
    const deps = {
      mediaSourcesFor: createMediaSourcesFor({
        organization: true, instances: () => [instance], orgMeansForMembers: () => false, computer: () => [],
        server: () => ({ mediaEndpoint: () => ({ baseUrl: "https://lab.example.test/v1", model: "narrator", key: SERVER_KEY }) }),
      }),
    } as unknown as VoiceModeDeps;
    const chains = await phoneVoiceChains(deps, speaker, resolved);
    expect(chains).toEqual([{ provider: "server:lab", voice_keys: [{ source: "server", auth: "api-key" }] }]);
    expect(JSON.stringify(chains)).not.toContain(SERVER_KEY);
    expect(JSON.stringify(chains)).not.toContain("lab.example.test");
  });

  it("a declared speech server that does not answer is left out alone, within the wait", async () => {
    const url = await silentServer();
    const deps = {
      mediaSourcesFor: createMediaSourcesFor({
        organization: true, instances: () => [], server: () => null, orgMeansForMembers: () => false, computer,
        ownSpeechServers: () => [{ id: "sx-silent", name: "Silent", url, key: SERVER_KEY, models: [] }],
      }),
    } as unknown as VoiceModeDeps;
    const started = Date.now();
    const chains = await phoneVoiceChains(deps, speaker, resolved, 150);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(chains).toEqual([{ provider: "computer", voice_keys: [{ source: "computer", auth: "api-key" }] }]);
  });
});
