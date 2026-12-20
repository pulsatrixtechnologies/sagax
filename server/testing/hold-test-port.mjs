// Bind the fixture server's port before server/index.ts finishes loading.
// A parallel suite can take a port that was only reserved, during the cold
// boot. The server adopts this listener and answers the queued requests.
// Off unless SAGAX_TEST_HOLD_PORT=1, so a normal launch is unchanged.
import { createServer } from "node:http";

const port = Number(process.env.SAGAX_PORT);
if (process.env.SAGAX_TEST_HOLD_PORT === "1" && Number.isInteger(port) && port > 0 && port < 65536) {
  let handler = null;
  const waiting = [];
  const server = createServer((req, res) => {
    if (handler) {
      handler(req, res);
      return;
    }
    const queued = [req, res];
    waiting.push(queued);
    // A probe that gives up must not be replayed: the handler would answer
    // a response the client already abandoned.
    const drop = () => {
      const index = waiting.indexOf(queued);
      if (index !== -1) waiting.splice(index, 1);
    };
    req.once("aborted", drop);
    res.once("close", () => {
      if (!res.writableEnded) drop();
    });
  });
  await new Promise((resolve, reject) => {
    const failed = (error) => {
      server.close();
      reject(new Error(`fixture port ${port} could not be held: ${error instanceof Error ? error.message : String(error)}`));
    };
    server.once("error", failed);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", failed);
      resolve();
    });
  });
  globalThis.__sagaxEarlyListener = {
    server,
    adopt(next) {
      handler = next;
      for (const [req, res] of waiting.splice(0)) next(req, res);
    },
  };
}
