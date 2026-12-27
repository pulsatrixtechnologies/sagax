import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { appUpdateRefusal } from "../app-update-gate.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { json } from "../harness/http.ts";
import { actSource, serveWork } from "../messages/work-source.ts";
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
    const parsed = parseRequest(req, res, port, json);
    if (!parsed) return;
    const { url, path, method } = parsed;
    const state: RequestState<Scopes> = { m: null };
    try {
      if (await originGates(req, res, url, path, method)) return;
      if (await runPreAuth(req, res, url, path, method)) return;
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
      serveWork(actSource(req.headers), res);
      if (await runRoutes(req, res, url, path, method, auth)) return;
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
