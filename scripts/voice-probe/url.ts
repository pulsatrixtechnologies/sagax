// Build the same realtime socket URL the app uses
// (src/lib/voice-mode/api.ts voiceModeRealtimeUrl).

export interface RealtimeProbeQuery {
  botId: string;
  language?: string;
  voice?: string;
  threadId?: string;
  locale?: string;
}

/** HTTP(S) base -> ws(s) GET /api/bots/<id>/voice/realtime?... */
export function voiceProbeRealtimeUrl(base: string, query: RealtimeProbeQuery): string {
  const origin = base.replace(/\/+$/, "");
  const params = new URLSearchParams({
    language: query.language ?? "auto",
    ...(query.voice ? { voice: query.voice } : {}),
    ...(query.locale ? { locale: query.locale } : {}),
    ...(query.threadId ? { threadId: query.threadId } : {}),
  });
  const http = new URL(`${origin}/api/bots/${encodeURIComponent(query.botId)}/voice/realtime?${params}`);
  http.protocol = http.protocol === "https:" ? "wss:" : "ws:";
  return http.toString();
}
