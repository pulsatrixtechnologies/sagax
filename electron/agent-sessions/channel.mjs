import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createSessionInbox } from "./inbox.mjs";

const LOOPBACK = "127.0.0.1";
const MAX_EVENT_BYTES = 64 * 1024;
// A list waits this long for the engines' own lists; a slower answer lands
// in the inbox for the next list.
const LIST_WAIT_MS = 800;
const key = () => randomBytes(32).toString("hex");

function matches(header, token) {
  return typeof header === "string" && /^[a-f0-9]{64}$/.test(header)
    && timingSafeEqual(Buffer.from(header, "hex"), Buffer.from(token, "hex"));
}

async function readEvent(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_EVENT_BYTES) throw new Error("Event too large.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** `known` and `running` (both optional): the IDs of sessions that connected
 * on this computer, and the engines' own lists of running sessions (#6550). */
export async function startSessionChannel({ known, running } = {}) {
  const inbox = createSessionInbox(Date.now, known);
  let reading = null;
  // The engines' running sessions join the inbox before a list answers.
  async function refresh() {
    if (!running) return;
    reading ??= running().then(rows => inbox.adopt(rows), () => {}).finally(() => { reading = null; });
    await Promise.race([reading, new Promise(resolve => setTimeout(resolve, LIST_WAIT_MS).unref())]);
  }
  const appOperate = async (event) => {
    if (event?.kind === "list") await refresh();
    return inbox.operate(event, "embedded");
  };
  const hookKey = key();
  const appKey = key();
  const server = createServer({ requestTimeout: 3000, connectionsCheckingInterval: 1000 }, async (req, res) => {
    const hook = req.url === "/hook" && matches(req.headers.authorization, hookKey);
    const app = req.url === "/app" && matches(req.headers.authorization, appKey);
    if (req.method !== "POST" || req.headers.origin || (!hook && !app)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const event = await readEvent(req);
      const result = hook ? inbox.hook(event) : await appOperate(event);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  server.unref();
  const port = server.address().port;
  void refresh();
  return {
    hook: { port, token: hookKey },
    app: { port, token: appKey },
    refresh,
    operate: inbox.operate,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

export async function requestSessionChannel(endpoint, route, body) {
  const response = await fetch(`http://${LOOPBACK}:${endpoint.port}/${route}`, {
    method: "POST",
    headers: { authorization: endpoint.token, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(1500),
    redirect: "error",
  });
  if (!response.ok) throw new Error("The coding session request was refused on this computer.");
  return response.json();
}
