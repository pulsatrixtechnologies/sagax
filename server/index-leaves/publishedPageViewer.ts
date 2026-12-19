/** publishedPageViewer (#1388). Pure move from server/index.ts. */
import type { IncomingMessage } from "node:http";
import type { PageViewer } from "../routes/published-pages.ts";
import type { SessionRecord } from "../auth/sessions.ts";
import { bearerToken, parseCookies, isProxied, isLoopbackHost, loopbackBrowserRefused } from "../auth/request-auth.ts";
export type Host = Record<string, any>;

export function createPublishedPageViewer(getHost: () => Host) {
function publishedPageViewer(req: IncomingMessage): PageViewer {
  const host = getHost();
  const cookie = parseCookies(typeof req.headers.cookie === "string" ? req.headers.cookie : undefined).get(host.SESSION_COOKIE);
  if (cookie) {
    const session = host.sessions.authenticate(cookie);
    return pageViewerForSession(host, session, "cookie");
  }
  const hostHeader = typeof req.headers.host === "string" ? req.headers.host : undefined;
  // A browser is never the owner by being on this computer (upstream
  // #2930 port): the desktop app's window proves itself with its header.
  if (host.IDENTITY.kind !== "perspicax" && host.LOOPBACK.trust !== "service" && !isProxied(req) && isLoopbackHost(hostHeader)
    && !loopbackBrowserRefused(req, { loopbackMutationToken: host.desktopMutationToken, trustLocalBrowser: host.LOOPBACK.localBrowsers })) return { computerOwner: true };
  return null;
}
  return publishedPageViewer;
}

function pageViewerForSession(host: Host, session: SessionRecord | null, via: "cookie" | "bearer"): PageViewer {
  // Only the main gate confirms a session awaiting a provider recheck.
  if (!session || host.sessions.needsRecheck(session.id)) return null;
  if (host.IDENTITY.kind !== "perspicax") {
    return { computerOwner: host.computerOwner({ kind: "session", session, via, scopes: session.scopes }) };
  }
  const person = session.principalId ? host.principals.byId(session.principalId) : null;
  if (!person || person.kind !== "human" || person.disabledAt !== undefined || person.consoleDisabled) return null;
  return { principalId: person.id, computerOwner: false };
}

export function createPublishedPagePreviewSessions(getHost: () => Host) {
  function previewViewer(host: Host, session: SessionRecord | null): PageViewer {
    // personal() is the registry's own rule (requireAdmin), the same one
    // authenticate applies: the frame recheck (viewerForFrame) must not
    // accept a session the bearer path would already refuse (#8510).
    if (!session || session.cookieOnly || session.ephemeral || !session.scopes.includes("client")
      || host.sessions.personal(session.scopes) || host.idpSessions?.mustRefuse(session)) return null;
    return pageViewerForSession(host, session, "bearer");
  }

  return {
    fromRequest(req: IncomingMessage) {
      const token = bearerToken(req.headers.authorization);
      if (!token) return undefined;
      const host = getHost();
      const session = host.sessions.authenticate(token) as SessionRecord | null;
      const viewer = previewViewer(host, session);
      return session && viewer ? { id: session.id, viewer } : null;
    },
    viewerForFrame(id: string): PageViewer {
      const host = getHost();
      host.sessions.recheckMembership();
      return previewViewer(host, host.sessions.byId(id));
    },
  };
}
