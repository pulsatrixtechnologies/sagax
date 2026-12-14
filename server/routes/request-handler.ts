import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { appUpdateRefusal } from "../app-update-gate.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { json } from "../harness/http.ts";
import { parseRequest } from "../request/parse-request.ts";
import { answerRequestError } from "../request/request-error.ts";

type RequestState<Scopes> = {
  m: RegExpMatchArray | null;
  releaseWorkspaceRequest?: () => void;
  scopes?: Scopes;
};

type RequestArgs = [req: IncomingMessage, res: ServerResponse, url: URL, path: string, method: string];

interface RequestHandlerDeps<Scopes> {
  port: number;
  originGates(...args: RequestArgs): Promise<boolean>;
  runPreAuth(...args: RequestArgs): Promise<boolean>;
  authenticate(...args: [...RequestArgs, RequestState<Scopes>]): Promise<RequestAuth | null>;
  surfaceTargetRefused(auth: RequestAuth, path: string): boolean;
  serverVersion(): string;
  noteRequestLanguage(headers: IncomingHttpHeaders, auth: RequestAuth): void;
  enterRequestScopes(scopes: Scopes): void;
  emptyScopes(): Scopes;
  runRoutes(...args: [...RequestArgs, RequestAuth]): Promise<boolean>;
  runInternal(...args: [...RequestArgs, RequestAuth]): Promise<boolean>;
}

export function createRequestHandler<Scopes>({
  port,
  originGates,
  runPreAuth,
  authenticate,
  surfaceTargetRefused,
  serverVersion,
  noteRequestLanguage,
  enterRequestScopes,
  emptyScopes,
  runRoutes,
  runInternal,
}: RequestHandlerDeps<Scopes>) {
  return async function handleRequest(req: IncomingMessage, res: ServerResponse) {
    // 2026-12-14 diag: name the stage a request waits in.
    const t0 = Date.now();
    const tTimer = setInterval(() => console.warn(`[req-timing] ${Date.now() - t0}ms stage=${diagStage} ${req.method ?? ""} ${req.url ?? ""}`.slice(0, 140)), 4000);
    req.on("close", () => clearInterval(tTimer));
    let diagStage = "parse";
    const parsed = parseRequest(req, res, port, json);
    if (!parsed) return;
    const { url, path, method } = parsed;
    const state: RequestState<Scopes> = { m: null };
    try {
      diagStage = "originGates";
      if (await originGates(req, res, url, path, method)) return;
      diagStage = "runPreAuth";
      if (await runPreAuth(req, res, url, path, method)) return;
      diagStage = "authenticate";
      const auth = await authenticate(req, res, url, path, method, state);
      if (!auth) return;
      // A surface bot and its conversations are visible only to their person.
      if (surfaceTargetRefused(auth, path)) return void json(res, 404, { error: "no such bot" });
      // Check the minimum app version before handling a write.
      const outdated = appUpdateRefusal({ method, path, headers: req.headers, baseVersion: serverVersion });
      if (outdated) return void json(res, outdated.status, outdated.body);
      noteRequestLanguage(req.headers, auth);
      // Set for every request, so a kept-alive connection never inherits one.
      enterRequestScopes(state.scopes ?? emptyScopes());
      diagStage = "runRoutes";
      if (await runRoutes(req, res, url, path, method, auth)) return;
      diagStage = "runInternal";
      if (await runInternal(req, res, url, path, method, auth)) return;
      json(res, 404, { error: `no route: ${method} ${path}` });
    } catch (e) {
      // A reply that has already started cannot send its headers again.
      return answerRequestError(res, e, method, path);
    } finally {
      state.releaseWorkspaceRequest?.();
    }
  };
}
