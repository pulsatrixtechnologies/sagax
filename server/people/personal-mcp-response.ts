// What a path that carries a person's own server (the tailnet route) sends back
// to its caller once their server's answer has started. Whatever their server
// then does (more bytes than it declared, fewer, a broken chunk, a reset, a
// body that never ends) stays on that one call: the caller's connection is cut,
// never ended as if the answer were whole, and nothing is left for the process
// to throw.
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline, Transform } from "node:stream";

import { MAX_REMOTE_MCP_BYTES } from "../mcp/mcp-http.ts";

/** How long their server may take to start its answer, and how long a plain
 * answer may then stay silent before its call is cut. A streamed answer (SSE)
 * is never cut for being quiet once it has started. */
export const PERSONAL_MCP_RESPONSE_MS = 30_000;

/** Whether a plain answer declares more than this server's own MCP client reads
 * of one (`MAX_REMOTE_MCP_BYTES`): refused before anything of it is passed on. */
export function personalMcpResponseTooLarge(answer: IncomingMessage): boolean {
  return Number(answer.headers["content-length"]) > MAX_REMOTE_MCP_BYTES;
}

/** Their answer's body, to the caller. `pipeline` listens to every stream of
 * it: an error on any of them destroys the others, so a cut answer cuts the
 * caller's connection (a partial answer never reads as a whole one) and a
 * caller that left closes their server's side.
 *
 * A plain answer is bounded in size, like the one this server's own client
 * reads, and in silence. A streamed one goes through `eventStream` (the reader
 * that says an `endpoint` again, which bounds what it holds) and lives as long
 * as both ends keep it. */
export function pipePersonalMcpResponse(answer: IncomingMessage, res: ServerResponse, eventStream?: Transform, silenceMs = PERSONAL_MCP_RESPONSE_MS): void {
  if (eventStream) {
    pipeline(answer, eventStream, res, () => undefined);
    return;
  }
  const silence = setTimeout(() => res.destroy(), silenceMs);
  silence.unref();
  pipeline(answer, boundedPlainAnswer(() => silence.refresh()), res, () => clearTimeout(silence));
}

/** A plain answer, passed on while it holds no more than
 * `MAX_REMOTE_MCP_BYTES`; `heard` is told of each part that passes. Past the
 * bound it is refused once: a refusal answered in its part's own turn is
 * handled by the stream a tick later, and meanwhile it hands over every part
 * still queued behind it (up to 64K of one byte), which is let go unread. */
export function boundedPlainAnswer(heard: () => void): Transform {
  let bytes = 0;
  let refused = false;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      if (refused) {
        callback();
        return;
      }
      bytes += chunk.length;
      if (bytes > MAX_REMOTE_MCP_BYTES) {
        refused = true;
        callback(new Error("your MCP server sent a response larger than the limit"));
        return;
      }
      heard();
      callback(null, chunk);
    },
  });
}
