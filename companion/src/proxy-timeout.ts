/** The harness has this long to send a status line and headers.
 *
 * Headers only. Once they arrive the clock is off and the body may take as
 * long as it likes, which is the whole point: an SSE stream is a response
 * that deliberately never ends, and a timeout that could not tell the
 * difference would cut every live stream at thirty seconds. */
const HEADERS_TIMEOUT_MS = 30_000;
// Secure credential saves include bounded provider validation before the
// encrypted desktop store commits. Keep this beyond the server's 90-second
// private-save deadline but comfortably inside the hosted proxy's deadline,
// leaving time for the final card update and response to travel back.
const PHONE_SECRET_HEADERS_TIMEOUT_MS = 105_000;
const PHONE_SECRET_PROVIDE_PATH = /^\/api\/bots\/[\w-]+\/secret-cards\/[\w-]+\/provide(?:\?|$)/;

export function proxyHeadersTimeoutMs(url: string, override?: number): number {
  return override
    ?? (PHONE_SECRET_PROVIDE_PATH.test(url) ? PHONE_SECRET_HEADERS_TIMEOUT_MS : HEADERS_TIMEOUT_MS);
}
