import { isShuttingDown } from "./http-shutdown.ts";

const timeoutCodes = new Set([
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

// Fetch can wrap the transport error twice. Never infer a timeout from prose.
function isTimeout(reason: unknown): boolean {
  for (let depth = 0; depth < 3 && reason && typeof reason === "object"; depth++) {
    const { name, code, cause } = reason as { name?: unknown; code?: unknown; cause?: unknown };
    if (name === "TimeoutError" || (typeof code === "string" && timeoutCodes.has(code))) return true;
    reason = cause;
  }
  return false;
}

const recent: number[] = [];
let lastWarning = -Infinity;
let suppressed = 0;

// Register only for promise rejections. Uncaught exceptions stay with Node.
export function handleUnhandledRejection(reason: unknown): void {
  if (isShuttingDown() || !isTimeout(reason)) throw reason;

  const now = Date.now();
  while (recent.length && now - recent[0]! > 60_000) recent.shift();
  // A sustained failure loop still takes the server's normal fatal path.
  if (recent.length >= 100) throw reason;
  recent.push(now);

  if (now - lastWarning < 5_000) {
    suppressed++;
    return;
  }
  const suffix = suppressed ? ` (+${suppressed} suppressed)` : "";
  console.warn(`[server] unhandled timeout rejection${suffix}`);
  lastWarning = now;
  suppressed = 0;
}
