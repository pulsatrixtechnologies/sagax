import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { PersonArtifactCall } from "../claude-artifacts/service.ts";
import { ArtifactSummaryCache } from "../claude-artifacts/service.ts";
import { CLAUDE_ARTIFACT_FORGET_MS, TrackedArtifactStore } from "../claude-artifacts/tracked.ts";
import { createClaudeArtifactRoutes } from "./claude-artifacts.ts";
import type { RouteContext } from "./table.ts";

const URL_A = "https://claude.ai/artifact/abcdefgh12";
const URL_B = "https://claude.ai/artifact/ijklmnop34";
const URL_C = "https://claude.ai/artifact/qrstuvwx56";
const URL_OLD = "https://claude.ai/artifact/zzzzzzzz99";
type Sent = { status: number; body: any };
const tmpDirs: string[] = [];

function readOk(title: string, html: string): PersonArtifactCall {
  return async () => ({ ok: true, result: { read: { title }, owned: true }, text: `<x-html>${html}</x-html>` });
}

function client(opts: {
  principal?: string;
  call: PersonArtifactCall;
  tracked?: Pick<TrackedArtifactStore, "forBot">;
}) {
  const route = createClaudeArtifactRoutes({
    principalId: () => opts.principal,
    call: opts.call,
    cache: new ArtifactSummaryCache(),
    ...(opts.tracked ? { tracked: opts.tracked } : {}),
  });
  return async (path: string) => {
    const sent: Sent[] = [];
    const url = new URL(`http://x${path}`);
    await route({
      req: {} as IncomingMessage,
      res: { setHeader: () => {} } as unknown as ServerResponse,
      url, path: url.pathname, method: "GET",
      auth: { kind: "loopback", scopes: ["client"] } as unknown as RequestAuth,
      json: ((_res: ServerResponse, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as RouteContext["json"],
      readBody: (async () => undefined) as unknown as RouteContext["readBody"],
    } as unknown as RouteContext);
    return sent[0];
  };
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const T = Date.parse("2026-12-16T12:00:00Z");

/** The old page is published well over 14 days before T; the rest at T. */
function store(): TrackedArtifactStore {
  const dir = mkdtempSync(join(tmpdir(), "persla-8205-"));
  tmpDirs.push(dir);
  let clock = T - CLAUDE_ARTIFACT_FORGET_MS - 60_000;
  const store = new TrackedArtifactStore(join(dir, "tracked.json"), () => new Date(clock));
  store.track({ principalId: "p-1", botId: "bot-1", url: URL_OLD, title: "Vieille" });
  clock = T;
  store.track({ principalId: "p-1", botId: "bot-1", url: URL_A, title: "Plan" });
  store.track({ principalId: "p-1", botId: "bot-2", url: URL_B, title: "Autre bot" });
  store.track({ principalId: "p-2", botId: "bot-1", url: URL_C, title: "Autre personne" });
  return store;
}

describe("GET /api/claude-artifacts/page", () => {
  it("serves the page through the session person's own Claude account only", async () => {
    const log: string[] = [];
    const call: PersonArtifactCall = async (principalId, tool, input) => {
      log.push(`${principalId}:${tool}:${String(input.action)}`);
      return readOk("Plan", "<p>Body</p>")(principalId, tool, input);
    };
    const path = `/api/claude-artifacts/page?url=${encodeURIComponent(URL_A)}`;
    expect(await client({ principal: "p-1", call })(path)).toEqual({ status: 200, body: { url: URL_A, title: "Plan", owned: true, html: "<p>Body</p>" } });
    expect(await client({ principal: undefined, call })(path)).toMatchObject({ status: 403 });
    expect(log).toEqual(["p-1:Artifact:read"]);
  });

  it("answers 409 claude_not_signed_in when the person has no Claude login", async () => {
    const call = client({ principal: "p-1", call: async () => ({ ok: false, unavailable: "not_signed_in" }) });
    expect(await call(`/api/claude-artifacts/page?url=${encodeURIComponent(URL_A)}`))
      .toEqual({ status: 409, body: { error: "claude_not_signed_in" } });
  });

  it("answers blocked other_account with the account", async () => {
    const call = client({ principal: "p-1", call: async () => ({ ok: false, blocked: "other_account", account: "person@example.com" }) });
    expect(await call(`/api/claude-artifacts/page?url=${encodeURIComponent(URL_A)}`))
      .toEqual({ status: 200, body: { url: URL_A, blocked: "other_account", account: "person@example.com" } });
  });

  it("refuses a page above the cap with 413", async () => {
    const call = client({ principal: "p-1", call: readOk("Big", "<p>" + "x".repeat(2_000_001) + "</p>") });
    expect(await call(`/api/claude-artifacts/page?url=${encodeURIComponent(URL_A)}`))
      .toEqual({ status: 413, body: { error: "claude_artifact_page_too_large" } });
  });

  it("answers 413, not 502, when the read is cut on the page's own output cap", async () => {
    const call = client({ principal: "p-1", call: async () => ({ ok: false, tooLarge: true }) });
    expect(await call(`/api/claude-artifacts/page?url=${encodeURIComponent(URL_A)}`))
      .toEqual({ status: 413, body: { error: "claude_artifact_page_too_large" } });
  });

  it("refuses a read whose HTML is not whole, like the ceiling", async () => {
    const reads: Array<() => ReturnType<PersonArtifactCall>> = [
      async () => ({ ok: true, result: { read: { title: "Big" }, owned: true }, text: "The page is too large, a truncated head follows:\n<head><title>x" }),
      async () => ({ ok: true, result: { read: { title: "Big" }, owned: true }, text: "The page was not returned inline and was saved to disk." }),
    ];
    for (const read of reads) {
      expect(await client({ principal: "p-1", call: read })(`/api/claude-artifacts/page?url=${encodeURIComponent(URL_A)}`))
        .toEqual({ status: 413, body: { error: "claude_artifact_page_too_large" } });
    }
  });

  it("answers the page JSON with nosniff and the closed CSP", async () => {
    const headers: Record<string, string> = {};
    const route = createClaudeArtifactRoutes({ principalId: () => "p-1", call: readOk("Plan", "<p/>"), cache: new ArtifactSummaryCache() });
    const url = new URL(`http://x/api/claude-artifacts/page?url=${encodeURIComponent(URL_A)}`);
    await route({
      req: {} as IncomingMessage,
      res: { setHeader: (key: string, value: string) => { headers[key] = value; } } as unknown as ServerResponse,
      url, path: url.pathname, method: "GET",
      auth: { kind: "loopback", scopes: ["client"] } as unknown as RequestAuth,
      json: (() => {}) as unknown as RouteContext["json"],
      readBody: (async () => undefined) as unknown as RouteContext["readBody"],
    } as unknown as RouteContext);
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["content-security-policy"]).toBe("default-src 'none'; frame-ancestors 'none'");
  });

  it("refuses a url that is not a claude.ai artifact", async () => {
    const call = client({ principal: "p-1", call: readOk("x", "<p/>") });
    expect(await call("/api/claude-artifacts/page?url=https%3A%2F%2Fexample.com%2Fx")).toMatchObject({ status: 400 });
  });
});

describe("GET /api/claude-artifacts/tracked", () => {
  it("lists only this bot's pages for this person, none idle for 14 days", async () => {
    const tracked = store();
    expect(await client({ principal: "p-1", call: readOk("x", "<p/>"), tracked })(`/api/claude-artifacts/tracked?botId=bot-1`))
      .toEqual({ status: 200, body: { artifacts: [{ url: URL_A, title: "Plan", seenAt: new Date(T).toISOString() }] } });
    expect(await client({ principal: "p-2", call: readOk("x", "<p/>"), tracked })(`/api/claude-artifacts/tracked?botId=bot-1`))
      .toEqual({ status: 200, body: { artifacts: [{ url: URL_C, title: "Autre personne", seenAt: new Date(T).toISOString() }] } });
  });

  it("drops a row idle for 14 days before listing", async () => {
    const tracked = store();
    expect(await client({ principal: "p-1", call: readOk("x", "<p/>"), tracked })("/api/claude-artifacts/tracked?botId=bot-1"))
      .toMatchObject({ status: 200, body: { artifacts: [{ url: URL_A }] } });
    const dir = tmpDirs.at(-1)!;
    // the same file, read later: the page idle since T is forgotten
    const aged = new TrackedArtifactStore(join(dir, "tracked.json"), () => new Date(T + CLAUDE_ARTIFACT_FORGET_MS + 1000));
    expect(await client({ principal: "p-1", call: readOk("x", "<p/>"), tracked: aged })("/api/claude-artifacts/tracked?botId=bot-1"))
      .toEqual({ status: 200, body: { artifacts: [] } });
  });

  it("needs a bot id and a person", async () => {
    const tracked = store();
    expect(await client({ principal: "p-1", call: readOk("x", "<p/>"), tracked })("/api/claude-artifacts/tracked"))
      .toMatchObject({ status: 400 });
    expect(await client({ principal: undefined, call: readOk("x", "<p/>"), tracked })("/api/claude-artifacts/tracked?botId=bot-1"))
      .toMatchObject({ status: 403 });
  });
});