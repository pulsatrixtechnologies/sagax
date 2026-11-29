// Loopback fake of the page-facing /voice/realtime protocol for --dry-run
// and unit tests. Speaks ready, PCM reply, first-audio, clear on interrupt.
import { WebSocketServer, type WebSocket as WsSocket } from "ws";

import { PROBE_FRAME_SAMPLES, PROBE_SAMPLE_RATE } from "./audio.ts";

export interface FakeRealtimeServer {
  url: string;
  base: string;
  botId: string;
  stop(): Promise<void>;
}

const REPLY_CHUNK = Buffer.alloc(PROBE_FRAME_SAMPLES * 2, 7);

export async function startFakeRealtimeServer(options: {
  botId?: string;
  /** ms before the first reply chunk after speech ends (silent frames). */
  firstAudioMs?: number;
  replyChunks?: number;
} = {}): Promise<FakeRealtimeServer> {
  const botId = options.botId ?? "b-probe";
  const firstAudioMs = options.firstAudioMs ?? 120;
  const replyChunks = options.replyChunks ?? 8;
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const { port } = server.address() as { port: number };

  server.on("connection", (socket: WsSocket, request) => {
    if (!request.url?.includes(`/api/bots/${botId}/voice/realtime`)) {
      socket.close(4004, "not_found");
      return;
    }
    let quiet = 0;
    let hearing = false;
    let streaming: ReturnType<typeof setInterval> | null = null;
    let speechEndedAt: number | null = null;
    let cancelled = false;

    const sendJson = (frame: Record<string, unknown>) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(frame));
    };
    const stopStream = () => {
      if (streaming) {
        clearInterval(streaming);
        streaming = null;
      }
    };
    const speak = () => {
      cancelled = false;
      sendJson({ type: "thinking" });
      setTimeout(() => {
        if (cancelled || socket.readyState !== socket.OPEN) return;
        const waited = speechEndedAt == null ? firstAudioMs : Math.max(0, Date.now() - speechEndedAt);
        sendJson({ type: "first-audio", ms: waited, responseId: "resp_1" });
        sendJson({ type: "speaking", responseId: "resp_1" });
        let sent = 0;
        streaming = setInterval(() => {
          if (cancelled || socket.readyState !== socket.OPEN) {
            stopStream();
            return;
          }
          if (sent++ >= replyChunks) {
            stopStream();
            sendJson({ type: "done", responseId: "resp_1" });
            return;
          }
          socket.send(REPLY_CHUNK);
        }, 40);
      }, firstAudioMs);
    };

    sendJson({ type: "ready", sampleRate: PROBE_SAMPLE_RATE, callId: "call-probe" });

    socket.on("message", (raw, isBinary) => {
      if (!isBinary) {
        let frame: { type?: string };
        try {
          frame = JSON.parse(String(raw)) as { type?: string };
        } catch {
          return;
        }
        if (frame.type === "ping") {
          sendJson({ type: "pong" });
          return;
        }
        if (frame.type === "interrupt") {
          cancelled = true;
          stopStream();
          sendJson({ type: "clear", reason: "interrupt" });
          return;
        }
        if (frame.type === "hangup") {
          stopStream();
          sendJson({ type: "ended", by: "person" });
          socket.close(1000);
          return;
        }
        return;
      }
      const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
      const voiced = bytes.some((byte) => byte !== 0);
      if (voiced) {
        if (!hearing) {
          hearing = true;
          quiet = 0;
          sendJson({ type: "hearing" });
          if (streaming) {
            cancelled = true;
            stopStream();
            sendJson({ type: "clear", reason: "speech" });
          }
        } else {
          quiet = 0;
        }
        return;
      }
      if (hearing && ++quiet >= 3) {
        hearing = false;
        speechEndedAt = Date.now();
        speak();
      }
    });

    socket.on("close", () => stopStream());
  });

  return {
    url: `ws://127.0.0.1:${port}/api/bots/${botId}/voice/realtime`,
    base: `http://127.0.0.1:${port}`,
    botId,
    stop: () =>
      new Promise((resolve) => {
        for (const client of server.clients) client.terminate();
        server.close(() => resolve());
      }),
  };
}
