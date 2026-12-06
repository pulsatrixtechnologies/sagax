export const SESSION_TEXT_LIMIT = 4000;
export const isSessionId = (id) => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
export const isSessionText = (text) => typeof text === "string" && text.length <= SESSION_TEXT_LIMIT && Boolean(text.trim());

export function validAgentSessionOperation(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  if (args.kind === "list") return Object.keys(args).length === 1;
  if (typeof args.actor !== "string" || !args.actor || args.actor.length > 512) return false;
  if (args.kind === "send") {
    return Object.keys(args).length === 4 && isSessionId(args.session) && isSessionText(args.message);
  }
  return args.kind === "read" && Object.keys(args).length === 3 && isSessionId(args.messageId);
}
