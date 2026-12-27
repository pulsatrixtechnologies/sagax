// Live control of a connected Tailcat session, over a WebSocket on the app's
// own origin (same upgrade plumbing as the in-chat terminal). The browser
// sends grant toggles and validated input events as text; the server streams
// the helper's screen metadata as text and its JPEG frames as binary. The
// tunnel address and the keys never cross this socket.
import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";

import { isSameOrigin, type RequestAuth } from "../auth/request-auth.ts";
import { websocketAccept } from "../streams/ws-bridge.ts";
import { webSocketSession } from "../streams/ws-session.ts";
import { HELPER_FRAME_JPEG, HELPER_FRAME_VIDEO, parseControlEvent, type ControlEvent } from "../../shared/remote-control.ts";
import { PASS, type RouteHandler } from "./table.ts";
import type { ControlHandle, OpenControl } from "../remote-support/remote-control-session.ts";
import { createRemoteControlChannels } from "../remote-support/remote-control-channels.ts";
import { createScreensChannel } from "../remote-support/remote-control-screens.ts";

const CONTROL = /^\/api\/bots\/([\w-]{1,80})\/remote-sessions\/([a-f0-9]{12})\/control$/;
/** Enough for a burst of input; frames only go the other way. */
const WS_MAX_BYTES = 128 * 1024;
const EVENTS_PER_MESSAGE = 200;
/** Drop screen frames while the socket's send buffer is backed up this far,
 * so a slow viewer never makes the server buffer without bound. */
const FRAME_BACKPRESSURE_BYTES = 4 * 1024 * 1024;
/** Re-check the viewer's session is still live on this cadence. */
const LIVENESS_MS = 15_000;
/** The caps this server can serve today; the relays register more. "codec"
 * parses the assistant's offers, relays V frames and answers codec_ok; a
 * viewer joins only by naming it in its own hello. */
const BASE_CAPS = ["typed", "codec"];

export function isRemoteControlPath(path: string): boolean {
  return CONTROL.test(path);
}

function handshake(req: IncomingMessage): { key: string } | { status: number; error: string } {
  if (!isSameOrigin(req)) return { status: 403, error: "forbidden" };
  const wsKey = req.headers["sec-websocket-key"];
  if (req.headers.upgrade?.toLowerCase() !== "websocket" || req.headers["sec-websocket-version"] !== "13"
    || typeof wsKey !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(wsKey)) {
    return { status: 400, error: "Invalid WebSocket handshake" };
  }
  return { key: wsKey };
}

export interface OpenControlRequest {
  principalId: string;
  botId: string;
  id: string;
  onMeta: OpenControl["onMeta"];
  onFrame: OpenControl["onFrame"];
  onVideo: OpenControl["onVideo"];
  onCodecOffer: OpenControl["onCodecOffer"];
  onClosed: OpenControl["onClosed"];
  /** The service sets this: called for each frame the send backlog drops. */
  onDrop?: () => void;
}

export interface RemoteControlRouteDeps {
  principalId(auth: RequestAuth): string | undefined;
  live(auth: RequestAuth): boolean;
  /** Open the control helper for a session this person owns, or an error. */
  openControl(input: OpenControlRequest): ControlHandle | { error: string };
  upgrade?(req: IncomingMessage): { socket: Socket; head: Buffer; release(): void } | undefined;
}

export function createRemoteControlRoutes(deps: RemoteControlRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json }) => {
    const match = CONTROL.exec(path);
    if (!match) return PASS;
    if (method !== "GET") return json(res, 405, { error: "method not allowed" });
    const botId = match[1]!;
    const id = match[2]!;
    const principalId = deps.principalId(auth);
    if (!principalId) return json(res, 401, { error: "Sign in to control a remote session." });

    const upgrade = deps.upgrade?.(req);
    if (!upgrade) return json(res, 426, { error: "WebSocket upgrade required" });
    const shake = handshake(req);
    if ("status" in shake) return json(res, shake.status, { error: shake.error });
    if (!deps.live(auth)) return json(res, 401, { error: "Session expired" });

    const { socket } = upgrade;
    upgrade.release();
    res.detachSocket(socket);
    if (socket.destroyed) return;
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${websocketAccept(shake.key)}\r\n\r\n`,
    );

    let handle: ControlHandle | null = null;
    let liveness: ReturnType<typeof setInterval> | null = null;
    // The v4 handshake: caps agreed with this viewer. Until its hello lands,
    // the binary stays raw JPEG and no hello goes upstream.
    const channels = createRemoteControlChannels();
    channels.register("screens", createScreensChannel((id) => handle?.selectScreen(id) === true));
    let agreed: string[] = [];
    const ws = webSocketSession(socket, {
      onText(text) {
        let message: unknown;
        try { message = JSON.parse(text); } catch { return; }
        if (!message || typeof message !== "object" || Array.isArray(message)) return;
        const record = message as Record<string, unknown>;
        if (record.t === "hello") {
          const want = Array.isArray(record.caps) ? record.caps.filter((c): c is string => typeof c === "string") : [];
          agreed = [...BASE_CAPS, ...channels.caps()].filter((cap) => want.includes(cap));
          ws.sendText(JSON.stringify({ t: "caps", caps: agreed }));
          handle?.hello(agreed);
          return;
        }
        if (!handle) return;
        if (record.t === "codec_ok" && typeof record.c === "string") {
          // The viewer says it can decode an offered codec; the session
          // answers upstream only if the assistant did offer it.
          handle.codecOk(record.c);
          return;
        }
        if (record.t === "grant") {
          // A grant is honored only while the viewer's session is still live.
          if (record.on === true && !deps.live(auth)) { handle.close("closed"); return; }
          handle.setControl(record.on === true);
          return;
        }
        if (record.t === "release") {
          handle.releaseAll();
          return;
        }
        if (record.t === "ev" && Array.isArray(record.e)) {
          const events: ControlEvent[] = [];
          for (const raw of record.e.slice(0, EVENTS_PER_MESSAGE)) {
            const ev = parseControlEvent(raw);
            if (ev) events.push(ev);
          }
          if (events.length) handle.input(events);
          return;
        }
        // Anything else belongs to a registered relay, once the viewer
        // agreed to its cap.
        channels.dispatch(record, agreed);
      },
      onClose() {
        if (liveness) clearInterval(liveness);
        handle?.viewerLeft();
      },
    }, WS_MAX_BYTES);

    const request: OpenControlRequest = {
      principalId,
      botId,
      id,
      onMeta: (meta) => ws.sendText(JSON.stringify({
        t: "meta", w: meta.w, h: meta.h,
        ...(agreed.includes("screens") ? { screens: meta.screens, screen: meta.screen } : {}),
      })),
      // Drop a frame when the socket is already backed up: a slow viewer must
      // not make the server buffer screenshots without bound. The service
      // counts each dropped frame through onDrop (the session's statistics).
      // After the handshake the binary carries a leading type byte, so one
      // socket can carry the new kinds; before it, raw JPEG as always.
      onFrame: (bytes) => {
        if (socket.destroyed || socket.writableLength >= FRAME_BACKPRESSURE_BYTES) { request.onDrop?.(); return; }
        if (!agreed.includes("typed")) {
          ws.sendBinary(bytes);
          return;
        }
        // One allocation and a copy: spreading every byte of every frame into
        // a JS array would be the hot path's cost, not the wire's.
        const out = new Uint8Array(bytes.length + 1);
        out[0] = HELPER_FRAME_JPEG;
        out.set(bytes, 1);
        ws.sendBinary(out);
      },
      // A video frame only exists once the typed handshake agreed on the
      // codec cap, so it is always tagged; the viewer that named the cap
      // decodes it, any other drops the unknown type.
      onVideo: (bytes) => {
        if (socket.destroyed || socket.writableLength >= FRAME_BACKPRESSURE_BYTES) return;
        if (!agreed.includes("typed")) return;
        const out = new Uint8Array(bytes.length + 1);
        out[0] = HELPER_FRAME_VIDEO;
        out.set(bytes, 1);
        ws.sendBinary(out);
      },
      onCodecOffer: (offer) => ws.sendText(JSON.stringify({ t: "codec", c: offer })),
      onClosed: (reason) => {
        if (liveness) clearInterval(liveness);
        ws.sendText(JSON.stringify({ t: "closed", reason }));
        ws.close();
      },
    };
    const opened = deps.openControl(request);
    if ("error" in opened) {
      ws.sendText(JSON.stringify({ t: "error", message: opened.error }));
      ws.close();
      return;
    }
    handle = opened;
    liveness = setInterval(() => {
      if (!deps.live(auth)) { if (liveness) clearInterval(liveness); handle?.close("closed"); ws.close(); }
    }, LIVENESS_MS);
    if (typeof (liveness as { unref?: () => void }).unref === "function") (liveness as { unref: () => void }).unref();
    return;
  };
}
