import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const { forkVersion } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const home = mkdtempSync(join(tmpdir(), "native server "));
const cwd = join(home, "package");
const log = join(home, "listeners");
const ports = [createServer(), createServer()];
try {
  mkdirSync(cwd);
  execFileSync("tar", ["-xzf", resolve(process.argv[2]), "-C", cwd]);
  // The v1 manifest uses a flat subset of TOML with JSON-compatible values.
  const product = Object.fromEntries(readFileSync(join(cwd, "product.toml"), "utf8").trim().split("\n").map(line => {
    const [key, value] = line.split(" = ");
    return [key, JSON.parse(value)];
  }));
  assert.equal(product.version, forkVersion);
  const node = join(cwd, product.binary);
  for (const socket of ports) await once(socket.listen(0, "127.0.0.1"), "listening");
  const [port, webhook] = ports.map(socket => socket.address().port);
  await Promise.all(ports.map(socket => once(socket.close(), "close")));
  const env = {
    HOME: home, USERPROFILE: home, PATH: join(home, "empty"), COMPANION_DATA: join(home, "data"),
    SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(webhook),
    ...(process.platform === "win32" && { SystemRoot: process.env.SystemRoot,
      APPDATA: join(home, "roaming"), LOCALAPPDATA: join(home, "local") }),
  };
  const options = { env, cwd, windowsHide: true, stdio: "ignore" };
  execFileSync(node, ["--check", "companion/index.js"], options);
  execFileSync(node, ["-e", 'require("@duckdb/node-api"); require("@resvg/resvg-js")'], options);
  // Observe actual TCP binds across platforms, including the webhook listener.
  const hook = join(home, "listen.cjs");
  writeFileSync(hook, `
    const { Server } = require("node:net");
    const listen = Server.prototype.listen;
    Server.prototype.listen = function (...args) {
      this.once("listening", () => require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify(this.address()) + "\\n"));
      return listen.apply(this, args);
    };
  `);
  const child = spawn(node, ["--require", hook, ...product.args], { ...options, stdio: ["pipe", "ignore", "ignore"] });
  const closed = once(child, "close");
  try {
    const get = path => fetch("http://127.0.0.1:" + port + path, { signal: AbortSignal.timeout(2000) });
    const deadline = Date.now() + 45000;
    while (!(await get(product.ready).catch(() => null))?.ok) {
      assert(child.exitCode === null && Date.now() < deadline, "server failed readiness");
      await delay(200);
    }
    assert.equal((await (await get(product.health)).json()).version, forkVersion);
    assert.deepEqual(await (await get(product.ready)).json(), { database: "ok", write_ok: true, journal_failed_writes: 0 });
    assert.deepEqual(await (await get(product.busy)).json(), { busy: false });
    assert.equal((await get("/")).status, 200);
    const listeners = readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(item => typeof item === "object");
    for (const item of listeners) assert.equal(item.address, "127.0.0.1");
    for (const expected of [port, webhook]) assert(listeners.some(item => item.port === expected));
    child.stdin.end();
    const stopped = await Promise.race([closed, delay(5000, null, { ref: false })]);
    assert.equal(stopped?.[0], 0, "server must stop on supervisor EOF");
    const backup = join(home, "backup");
    execFileSync(node, [...product.export, backup], { ...options, timeout: 30000 });
    execFileSync(node, [...product.restore, backup], {
      ...options, env: { ...env, COMPANION_DATA: join(home, "restored") }, timeout: 30000,
    });
    console.log(JSON.stringify({ version: forkVersion, listeners, busy: false, restored: true, exit: 0 }));
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    await closed;
  }
} finally {
  for (const socket of ports) if (socket.listening) socket.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
