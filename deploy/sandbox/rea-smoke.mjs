import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { REA_PLUGIN } from "../../shared/builtin-plugins.ts";

// What the provisioner gives a sandbox (server/sandbox/user-sandbox-spec.ts,
// sandboxContainerSpec; server/sandbox/rea-smoke-env.test.ts keeps the two equal):
// a clean environment, not the build's, /workspace as HOME and working
// folder, 1024 open files, no core files. A build step cannot make the root
// read-only, so the run is followed by a scan for regular files created or
// changed outside /workspace and /tmp after the run began. It only catches a
// write that succeeded: the build runs as uid 1000, so most read-only paths
// already answer with a permission error (and the run fails) rather than a
// file. Files the builder itself mounts and rewrites (resolver, hosts,
// hostname) are ignored.
const SANDBOX_ENV = {
  HOME: "/workspace",
  LANG: "C.UTF-8",
  PATH: "/workspace/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
  SAGAX_ENVIRONMENT: "user-sandbox",
};
const SANDBOX_NOFILE = 1024;
const MARKER = "/tmp/rea-smoke-marker";

function writesOutsideScratch() {
  const scan = spawnSync("find", [
    "/", "-xdev", "(", "-path", "/workspace", "-o", "-path", "/tmp", "-o", "-path", "/proc", "-o", "-path", "/sys", "-o", "-path", "/dev", "-o", "-path", "/run", ")", "-prune",
    "-o", "-newer", MARKER, "-not", "-type", "d",
    "-not", "-path", "/etc/resolv.conf", "-not", "-path", "/etc/hosts", "-not", "-path", "/etc/hostname", "-print",
  ], { encoding: "utf8" });
  return scan.stdout.split("\n").filter(Boolean);
}

async function checkRea() {
  const { command, args, env } = REA_PLUGIN.sandboxSpec;
  spawnSync("touch", [MARKER]);
  const start = performance.now();
  const child = spawn("sh", ["-c", `ulimit -n ${SANDBOX_NOFILE} && ulimit -c 0 && exec "$@"`, "sh", command, ...args], {
    env: { ...SANDBOX_ENV, ...env },
    cwd: "/workspace",
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = once(child, "close");
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const deadline = setTimeout(() => child.kill("SIGKILL"), 20_000);
  const send = (frame) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
  try {
    child.stdin.on("error", () => {}); // Process exit is checked below.
    send({
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "sagax-sandbox-smoke", version: "1" },
      },
    });
    for await (const line of output) {
      const response = JSON.parse(line);
      if (response.id === 1) {
        assert.equal(response.jsonrpc, "2.0");
        assert.equal(response.result?.protocolVersion, "2025-06-18");
        assert.equal(response.result.serverInfo?.name, "rea");
        assert.equal(response.result.serverInfo?.version, REA_PLUGIN.version);
        assert.ok(response.result.capabilities?.tools);
        console.log(`REA ${REA_PLUGIN.version} initialized in ${Math.round(performance.now() - start)} ms`);
        send({ method: "notifications/initialized" });
        send({ id: 2, method: "tools/list", params: {} });
      }
      if (response.id === 2) {
        assert.ok(response.result?.tools?.length > 0, "REA returned no tools");
        console.log(`REA listed ${response.result.tools.length} tools in ${Math.round(performance.now() - start)} ms`);
        child.stdin.end();
        const [code, signal] = await exited;
        assert.equal(code, 0, `REA exited with ${signal ?? code}`);
        const stray = writesOutsideScratch();
        assert.deepEqual(stray, [], `REA wrote outside /workspace and /tmp (a read-only root refuses it): ${stray.slice(0, 5).join(", ")}`);
        return;
      }
    }
    const [code, signal] = await exited;
    throw new Error(`REA stopped before the MCP handshake completed (${signal ?? code})`);
  } finally {
    clearTimeout(deadline);
    output.close();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
  }
}

await checkRea();
