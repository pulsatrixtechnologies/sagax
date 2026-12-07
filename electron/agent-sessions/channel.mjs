import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createSessionInbox } from "./inbox.mjs";

const LOOPBACK = "127.0.0.1";
const MAX_EVENT_BYTES = 64 * 1024;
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

export async function startSessionChannel() {
  const inbox = createSessionInbox();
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
      const result = hook ? inbox.hook(event) : inbox.operate(event, "embedded");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  server.unref();
  const port = server.address().port;
  return {
    hook: { port, token: hookKey },
    app: { port, token: appKey },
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
