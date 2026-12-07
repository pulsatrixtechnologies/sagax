import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { CatalogInstance } from "../../shared/provider-catalog.ts";
import { desktopModelGrant, withDesktopModelPerson } from "../desktop/desktop-model-grant.ts";
import { carryKey, createMediaSourcesFor, issuedKey } from "./provider-sources.ts";

vi.mock("../desktop/desktop-model-grant.ts", async (original) => {
  const actual = await original<typeof import("../desktop/desktop-model-grant.ts")>();
  return { ...actual, withDesktopModelPerson: vi.fn(actual.withDesktopModelPerson) };
});

const address = (id: string, extra: Partial<CatalogInstance> = {}): CatalogInstance => ({
  instanceId: id, displayName: id, driverKind: "openai-compat", snapshot: { state: "available" },
  models: { options: [], uses: { images: ["canvas"], speech: ["narrator"] } }, ...extra,
});

describe("catalog media transports", () => {
  it("uses the connection's payer, caller and live media model, including an older personally owned address", async () => {
    let allowed = false;
    const instances = vi.fn(() => [
      address("shared"), address("personal", { providerAccount: { serverId: "mine" } }),
      address("older", { ownAddress: true }), address("closed", { snapshot: { state: "unavailable" } }),
    ]);
    const server = vi.fn((id: string) => ({
      mediaEndpoint: (use: "images" | "speech" | "transcription") => ({ baseUrl: `https://${id}.example.test/v1`, model: use === "images" ? "canvas" : "narrator" }),
    }));
    const resolve = createMediaSourcesFor({
      organization: true, instances, server, orgMeansForMembers: () => allowed,
      computer: () => [{ baseUrl: "http://computer.example.test/v1", uses: { images: ["painting"] }, desktopId: "source-computer" }],
    });
    expect(await resolve(null, "images")).toEqual([]);
    expect(instances).not.toHaveBeenCalled();
    const own = await resolve("viewer", "images");
    expect(own.map(({ id }) => id).sort()).toEqual(["computer", "server:mine", "server:older"]);
    expect(server).not.toHaveBeenCalledWith("shared");
    const computer = own.find((row) => row.payer === "computer")!;
    expect(computer.model).toBe("painting");
    expect(desktopModelGrant(computer.key)).toMatchObject({ person: "viewer", desktopId: "source-computer" });
    allowed = true;
    const speech = await resolve("viewer", "speech");
    expect(speech.find(({ payer }) => payer === "org")).toMatchObject({ id: "server:shared", model: "narrator" });
    expect(speech.every(({ payer }) => payer !== "computer")).toBe(true);
    expect(await resolve("viewer", "transcription")).toEqual([]);
  });

  it("a person's own speech server carries the stream its speaking model announces", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => Response.json({
      data: [{ id: "reader", capabilities: String(input).includes("streams.") ? ["audio.speech", "tts.stream"] : ["audio.speech"] }],
    })));
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const resolve = createMediaSourcesFor({
      organization: false, instances: () => [], server: () => null, orgMeansForMembers: () => false, computer: () => [],
      ownSpeechServers: () => [
        { id: "sx-streams", name: "Streams", url: "http://streams.example.test/v1", models: [] },
        { id: "sx-plain", name: "Plain", url: "http://plain.example.test/v1", models: [] },
      ],
    });
    expect(await resolve(null, "speech")).toEqual([
      { id: "server:sx-streams", label: "Streams", baseUrl: "http://streams.example.test/v1", model: "reader", streams: ["tts.stream"], payer: "me" },
      { id: "server:sx-plain", label: "Plain", baseUrl: "http://plain.example.test/v1", model: "reader", payer: "me" },
    ]);
  });

  it("issues a computer grant only when a source is used, never on a status read", async () => {
    const resolve = createMediaSourcesFor({
      organization: true, instances: () => [], server: () => null, orgMeansForMembers: () => false,
      computer: () => [{ baseUrl: "http://computer.example.test/v1", uses: { speech: ["reader"] }, desktopId: "demo-computer" }],
    });
    const listed = await resolve("viewer", "speech", undefined, { list: true });
    expect(listed).toEqual([expect.objectContaining({ id: "computer", payer: "computer", model: "reader" })]);
    expect(listed[0]!.key).toBeUndefined();
    const [used] = await resolve("viewer", "speech", { botId: "demo-bot", threadId: "demo-thread" });
    expect(desktopModelGrant(used!.key)).toMatchObject({ person: "viewer", desktopId: "demo-computer", context: { botId: "demo-bot", threadId: "demo-thread" } });
  });

  it("issues a grant for the source that is tried, not one per reachable computer at resolution", async () => {
    const issued = vi.mocked(withDesktopModelPerson);
    const resolve = createMediaSourcesFor({
      organization: true, instances: () => [], server: () => null, orgMeansForMembers: () => false,
      computer: () => ["demo-desk", "demo-laptop"].map((desktopId) => ({ baseUrl: `http://${desktopId}.example.test/v1`, uses: { speech: ["reader"] }, desktopId })),
    });
    issued.mockClear();
    const sources = await resolve("viewer", "speech");
    expect(sources.map((source) => source.baseUrl)).toEqual(["http://demo-desk.example.test/v1", "http://demo-laptop.example.test/v1"]);
    // a credential built from a source carries its key without reading it
    const candidates = sources.map((source) => carryKey({ model: source.model }, source));
    expect(issued).not.toHaveBeenCalled();
    // an error message hides only the keys that exist
    expect(candidates.map(issuedKey)).toEqual(["", ""]);
    expect(issued).not.toHaveBeenCalled();
    const key = candidates[1]!.key;
    expect(issued).toHaveBeenCalledTimes(1);
    expect(desktopModelGrant(key)).toMatchObject({ person: "viewer", desktopId: "demo-laptop" });
    // the same source read again is the same grant
    expect(candidates[1]!.key).toBe(key);
    expect(sources[1]!.key).toBe(key);
    expect(issuedKey(candidates[1]!)).toBe(key);
    expect(issued).toHaveBeenCalledTimes(1);
  });
});
