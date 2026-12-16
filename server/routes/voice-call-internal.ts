// POST /api/internal/voice-call/end and /chat-post — the bot hangs up, or
// puts written content into the call's conversation (server/voice). The
// capability check and the sessions live in the internal block of
// server/index.ts; that block calls these matchers so index.ts does not gain
// more path === "/ guards. The paths stay string literals here so
// route-inventory still lists the live routes (a `path === PATH` alias drops
// them from the catalogue).

/** True when this request is the bot's hang-up. */
export function isInternalVoiceCallEnd(method: string, path: string): boolean {
  return method === "POST" && path === "/api/internal/voice-call/end";
}

/** True when this request is the call's post_to_chat (M-20261215-044). */
export function isInternalVoiceCallChatPost(method: string, path: string): boolean {
  return method === "POST" && path === "/api/internal/voice-call/chat-post";
}