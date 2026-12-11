// A stand-in for the headless Chrome: speaks the CDP subset the widget
// checker uses over --remote-debugging-pipe. The renderer starts it with
// stdio ["ignore","ignore","ignore","pipe","pipe"], so the CDP pipe is
// this process's own fds 3 (commands in) and 4 (answers and events out);
// Node 26 does not fill process.stdio, so the streams are built on the
// descriptors directly. Every command received is logged as one JSON line
// (SAGAX_FAKE_CDP_LOG when set, otherwise stderr); every answer is a canned
// success; each Page.navigate is followed by its Page.loadEventFired, which
// draw() waits for.
// Started by fake-cdp-chrome.ts.
const fs = require("node:fs");

const shot = Buffer.from("sagax-fake-cdp-marker").toString("base64");

const logLine = (entry) => {
  const line = `${JSON.stringify(entry)}\n`;
  const file = process.env.SAGAX_FAKE_CDP_LOG;
  if (file) fs.appendFileSync(file, line);
  else process.stderr.write(line);
};

// One reply, then the load event draw() waits for. Null when the message
// was not a command (no id).
const answer = (message) => {
  const { id, method, params = {}, sessionId } = message;
  if (!method) return null;
  logLine({ method, params });
  if (typeof id !== "number") return null;
  let result = {};
  if (method === "Target.createTarget") result = { targetId: "fake-target" };
  else if (method === "Target.attachToTarget") result = { sessionId: "fake-session" };
  else if (method === "Page.captureScreenshot") result = { data: shot };
  const payload = Buffer.from(`${JSON.stringify({ id, result, ...(sessionId ? { sessionId } : {}) })}\0`);
  if (method !== "Page.navigate") return payload;
  const event = Buffer.from(`${JSON.stringify({ method: "Page.loadEventFired", params: { timestamp: 0 }, ...(sessionId ? { sessionId } : {}) })}\0`);
  return Buffer.concat([payload, event]);
};

const writeAll = (fd, data) => {
  let offset = 0;
  while (offset < data.length) offset += fs.writeSync(fd, data, offset, data.length - offset);
};

const takeMessages = (buffer) => {
  const pending = [];
  let end;
  while ((end = buffer.indexOf(0)) >= 0) {
    const raw = buffer.subarray(0, end).toString("utf8");
    buffer = buffer.subarray(end + 1);
    try { pending.push(JSON.parse(raw)); } catch { /* a torn frame is skipped */ }
  }
  return { buffer, pending };
};

// Spawn's "pipe" descriptors are synchronous on Windows, and an async
// socket on them stalls. The same blocking read works on every platform,
// so there is one transport.
const chunk = Buffer.alloc(64 * 1024);
let buffer = Buffer.alloc(0);
for (;;) {
  let n;
  try { n = fs.readSync(3, chunk, 0, chunk.length, null); }
  catch { break; }
  if (!n) break;
  buffer = Buffer.concat([buffer, chunk.subarray(0, n)]);
  const taken = takeMessages(buffer);
  buffer = taken.buffer;
  for (const message of taken.pending) {
    const out = answer(message);
    if (out) writeAll(4, out);
  }
}
