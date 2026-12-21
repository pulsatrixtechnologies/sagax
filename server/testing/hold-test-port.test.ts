// The fixture port is taken before the server module runs, and left alone
// when the hold flag is off. A port already taken fails the process at once.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// --import takes a specifier, and a bare Windows path (D:\...) parses as an
// unsupported URL scheme; the file URL form works on every platform.
const holder = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "hold-test-port.mjs")).href;

function listen(port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function freePort(): Promise<number> {
  const server = await listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  return port;
}

function canBind(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close(() => resolve(true));
    });
  });
}

async function portFreed(port: number): Promise<boolean> {
  const deadline = Date.now() + 2_000;
  for (;;) {
    if (await canBind(port)) return true;
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function stop(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    child.once("exit", () => resolve());
    child.kill("SIGKILL");
  });
}

describe("hold-test-port", () => {
  it("binds the fixture port before the server module runs", async () => {
    const port = await freePort();
    const child = spawn(process.execPath, ["--import", holder, "--eval", `
      const listener = globalThis.__sagaxEarlyListener;
      if (!listener?.server?.listening) {
        console.error("port was not held before the entry ran");
        process.exit(2);
      }
      console.log("held");
      setTimeout(() => {
        listener.adopt((req, res) => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        });
        console.log("adopted");
      }, 200);
      setInterval(() => {}, 1_000);
    `], {
      env: { SAGAX_TEST_HOLD_PORT: "1", SAGAX_PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout!.on("data", (chunk) => { out += chunk; });
    child.stderr!.on("data", (chunk) => { err += chunk; });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no ready line\n${out}\n${err}`)), 5_000);
        const done = () => {
          if (!out.includes("held")) return;
          clearTimeout(timer);
          resolve();
        };
        child.stdout!.on("data", done);
        child.once("exit", (code) => {
          clearTimeout(timer);
          reject(new Error(`exited ${code}\n${out}\n${err}`));
        });
      });
      expect(await canBind(port)).toBe(false);
      const queued = await fetch(`http://127.0.0.1:${port}/api/health`);
      expect(queued.status).toBe(200);
      expect(await queued.json()).toEqual({ ok: true });
      const direct = await fetch(`http://127.0.0.1:${port}/api/health`);
      expect(direct.status).toBe(200);
    } finally {
      await stop(child);
    }
    expect(await portFreed(port)).toBe(true);
  });

  it("leaves the port free when the hold flag is off", async () => {
    const port = await freePort();
    const child = spawn(process.execPath, ["--import", holder, "--eval", "console.log('ran'); setInterval(() => {}, 1_000);"], {
      env: { SAGAX_PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout!.on("data", (chunk) => { out += chunk; });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`entry did not run\n${out}`)), 5_000);
        child.stdout!.on("data", () => {
          if (!out.includes("ran")) return;
          clearTimeout(timer);
          resolve();
        });
      });
      expect(await canBind(port)).toBe(true);
    } finally {
      await stop(child);
    }
  });

  it("exits at once when the fixture port is already taken", async () => {
    const blocker = await listen(0);
    const address = blocker.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const child = spawn(process.execPath, ["--import", holder, "--eval", "console.log('should-not');"], {
      env: { SAGAX_TEST_HOLD_PORT: "1", SAGAX_PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let err = "";
    child.stderr!.on("data", (chunk) => { err += chunk; });
    try {
      const code = await new Promise<number | null>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`still running\n${err}`)), 5_000);
        child.once("exit", (status) => {
          clearTimeout(timer);
          resolve(status);
        });
      });
      expect(code, err).not.toBe(0);
      expect(err).toContain("could not be held");
    } finally {
      await stop(child);
      await new Promise<void>((resolve, reject) => blocker.close((error) => (error ? reject(error) : resolve())));
    }
  });
});
