// A stand-in for the headless Chrome: speaks the CDP subset the widget
// checker uses over --remote-debugging-pipe. The renderer starts it with
// stdio ["ignore","ignore","ignore","pipe","pipe"], so the CDP pipe is
// this process's own fds 3 (commands in) and 4 (answers and events out);
// Node 26 does not fill process.stdio, so the streams are built on the
// descriptors directly. Every command received is logged as one JSON line
// on stderr; every answer is a canned success; each Page.navigate is
// followed by its Page.loadEventFired, which draw() waits for.
// Started by fake-cdp-chrome.ts.
const net = require("node:net");
const inStream = new net.Socket({ fd: 3, readable: true, writable: false });
const outStream = new net.Socket({ fd: 4, readable: false, writable: true });

const reply = (id, result, sessionId) => outStream.write(`${JSON.stringify({ id, result, ...(sessionId ? { sessionId } : {}) })}\0`);
const event = (method, params, sessionId) => outStream.write(`${JSON.stringify({ method, params, ...(sessionId ? { sessionId } : {}) })}\0`);

const shot = Buffer.from("sagax-fake-cdp-marker").toString("base64");
let buffer = Buffer.alloc(0);
inStream.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  let end;
  while ((end = buffer.indexOf(0)) >= 0) {
    const message = JSON.parse(buffer.subarray(0, end).toString("utf8"));
    buffer = buffer.subarray(end + 1);
    const { id, method, params = {}, sessionId } = message;
    process.stderr.write(`${JSON.stringify({ method, params })}\n`);
    if (typeof id !== "number") continue;
    if (method === "Target.createTarget") reply(id, { targetId: "fake-target" });
    else if (method === "Target.attachToTarget") reply(id, { sessionId: "fake-session" });
    else if (method === "Page.captureScreenshot") reply(id, { data: shot });
    else reply(id, {});
    if (method === "Page.navigate") event("Page.loadEventFired", { timestamp: 0 }, sessionId);
  }
});
