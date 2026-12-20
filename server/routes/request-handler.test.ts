import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createRequestHandler } from "./request-handler.ts";

const auth = { kind: "loopback", scopes: [] } as RequestAuth;

function requestFixture(options: { publicRoute?: boolean; authenticatedRoute?: boolean } = {}) {
  const steps: string[] = [];
  const req = { url: "/fixture", method: "GET", headers: {} } as IncomingMessage;
  const writeHead = vi.fn();
  const end = vi.fn();
  const res = { writeHead, end, getHeader: () => undefined } as unknown as ServerResponse;
  const handle = createRequestHandler({
    port: 80,
    originGates: async () => { steps.push("origin"); return false; },
    runPreAuth: async () => { steps.push("public"); return options.publicRoute === true; },
    authenticate: async (_req, _res, _url, _path, _method, state) => {
      steps.push("authenticate");
      state.scopes = "viewer";
      state.releaseWorkspaceRequest = () => steps.push("release");
      return auth;
    },
    surfaceTargetRefused: () => false,
    serverVersion: () => "1.0.0",
    noteRequestLanguage: () => { steps.push("language"); },
    enterRequestScopes: (scope) => steps.push(scope),
    emptyScopes: () => "empty",
    runRoutes: async () => { steps.push("routes"); return options.authenticatedRoute === true; },
    runInternal: async () => { steps.push("internal"); return false; },
  });
  return { run: () => handle(req, res), steps, writeHead, end };
}

describe("HTTP request handler", () => {
  it("answers a public request before authentication", async () => {
    const fixture = requestFixture({ publicRoute: true });
    await fixture.run();
    expect(fixture.steps).toEqual(["origin", "public"]);
  });

  it("enters request scopes before routing and releases the workspace when a route answers", async () => {
    const fixture = requestFixture({ authenticatedRoute: true });
    await fixture.run();
    expect(fixture.steps).toEqual(["origin", "public", "authenticate", "language", "viewer", "routes", "release"]);
    expect(fixture.writeHead).not.toHaveBeenCalled();
  });

  it("answers 404 after every authenticated route passes", async () => {
    const fixture = requestFixture();
    await fixture.run();
    expect(fixture.steps).toEqual(["origin", "public", "authenticate", "language", "viewer", "routes", "internal", "release"]);
    expect(fixture.writeHead.mock.calls[0]?.[0]).toBe(404);
    expect(JSON.parse(fixture.end.mock.calls[0]?.[0])).toEqual({ error: "no route: GET /fixture" });
  });
});
