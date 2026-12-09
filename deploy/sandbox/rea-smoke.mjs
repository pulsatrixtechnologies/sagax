import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { REA_PLUGIN } from "../../shared/builtin-plugins.ts";

async function checkRea() {
  const { command, args, env } = REA_PLUGIN.sandboxSpec;
  const start = performance.now();
  const child = spawn(command, args, {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = once(child, "close");
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const deadline = setTimeout(() => child.kill("SIGKILL"), 10_000);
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
