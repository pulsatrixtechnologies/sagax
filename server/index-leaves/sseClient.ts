// SseClient. Pure move from server/index.ts.
import type { StreamSeen, Viewer } from "../bots/bot-visibility.ts";
import type { ViewerIdentity } from "../people/viewer-identity.ts";
import type { PageViewer } from "../routes/published-pages.ts";
import type { ServerResponse } from "node:http";

/** One connected client, and what it asked to be sent. */
export interface SseClient {
  res: ServerResponse;
  admin: boolean;
  /** Live screen frames carry a base64 desktop capture every few seconds
   * while a bot works. A client that isn't showing the computer panel —
   * a phone on cellular, most of all — should not pay for them. */
  screens: boolean;
  /** The paired session behind this stream, when there is one: revoking or
   * expiring it must end the stream, not just future requests. */
  sessionId?: string;
  /** Set once this client's socket has signalled it can't keep up (write()
   * returned false); cleared implicitly once it's disconnected. See
   * ./sse-fanout.ts for what this does to fan-out. */
  backpressured: boolean;
  /** Who is watching, for bot visibility; a member's stream is narrowed to
   * what that person may see once any bot is restricted. */
  viewer: Viewer;
  /** Channel and Direct membership id. Absent for loopback and a local
   * session with no userId, which see every group. */
  viewerId?: string;
  /** Account id for approval delivery. Absent for a service loopback. */
  approvalUserId?: string;
  /** The bots and rooms this stream has been shown (bot-visibility.ts). */
  seen: StreamSeen;
  /** Who is watching, for config frames: the operator sees their profile,
   * anyone else sees themselves (server/people/viewer-identity.ts). Read at each
   * frame, so a changed role is current. Absent for a local service. */
  identity?: () => ViewerIdentity | null;
  /** A person of this organization's directory: receives presence.changed
   * (server/routes/presence.ts). Never a service account or the loopback. */
  presence?: boolean;
  /** APNs token this phone sent on the stream (`x-sagax-push-token`). */
  pushToken?: string;
  /** Who reads pages here: the page.changed frames it hears (server/pages/page-changed-audience.ts). */
  pageReader?: PageViewer | null;
  /** Stops the heartbeat and leaves `sseClients` before ending the response;
   * every way a stream ends goes through it (sse-fanout.ts openSseHeartbeat). */
  close: () => void;
  /** Same leave, then destroys the response so a full write queue is freed. */
  abort: () => void;
}
