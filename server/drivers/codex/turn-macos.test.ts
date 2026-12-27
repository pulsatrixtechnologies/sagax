import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, it } from "vitest";
import { spawnCli } from "../../procs.ts";
import { removeTempDir, waitForExit } from "../../testing/cleanup.ts";
import { settingsSandbox } from "../../workspace/engine-settings-sandbox.ts";
import { CODEX_WITHHELD_APPROVAL } from "../host-tools.ts";
import { withResolvedSandbox } from "./approvals.ts";

const installed = process.platform === "darwin" && spawnSync("/usr/bin/which", ["codex"]).status === 0;

it.skipIf(!installed)("completes an approved local command in a native turn", async () => {
  const home = mkdtempSync(join(tmpdir(), "demo-native-"));
  const cwd = join(home, "project");
  mkdirSync(cwd);
  const env = { HOME: home, CODEX_HOME: home, PATH: process.env.PATH, SHELL: "/bin/sh" };
  const profile = settingsSandbox({ cwd, asksEach: true }, env);
  expect(profile).toBeTruthy();
  const command = "/bin/echo demo-ok";
  let requests = 0;
  const provider = createServer((request, response) => {
    request.resume();
    if (!request.url?.endsWith("/responses")) return void response.writeHead(404).end();
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const emit = (type: string, fields: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`);
    const result = { id: "resp_" + ++requests, object: "response", status: "in_progress", output: [] };
    emit("response.created", { response: result });
    const item = requests === 1 ? {
      type: "function_call", name: "exec_command", id: "fc_1", call_id: "call_1",
      arguments: JSON.stringify({ cmd: command, login: false, sandbox_permissions: "require_escalated", justification: "Print demo text?" }),
    } : { type: "message", role: "assistant", id: "msg_2", content: [{ type: "output_text", text: "done" }] };
    emit("response.output_item.done", { item, output_index: 0 });
    emit("response.completed", { response: { ...result, output: [item], status: "completed" } });
    response.end();
  });
  try {
    provider.listen(0, "127.0.0.1");
    await once(provider, "listening");
    const url = "http://127.0.0.1:" + (provider.address() as AddressInfo).port + "/v1";
    const child = spawnCli("codex", ["app-server", "-c", 'model_provider="demo"', "-c",
      `model_providers.demo={name="Demo",base_url="${url}",wire_api="responses",requires_openai_auth=false}`,
      "-c", "analytics.enabled=false"], { cwd, env, stdio: ["pipe", "pipe", "pipe"] }, "bot", profile);
    const timer = setTimeout(() => child.kill("SIGTERM"), 45_000);
    try {
      child.stderr.resume();
      const send = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
      send({ method: "initialize", id: 1, params: { clientInfo: { name: "demo", version: "1" }, capabilities: { experimentalApi: true } } });
      let approved = false;
      let completed = false;
      let output = "";
      for await (const line of createInterface({ input: child.stdout })) {
        const { id, method, params, result, error } = JSON.parse(line);
        expect(error).toBeUndefined();
        if (method === "item/commandExecution/requestApproval") {
          expect(params.command).toContain(command);
          approved = true;
          send({ id, result: { decision: "accept" } });
        } else if (id === 1) {
          send({ method: "initialized", params: {} });
          send({ method: "thread/start", id: 2, params: { cwd, model: "gpt-5.4", ephemeral: true, ...CODEX_WITHHELD_APPROVAL.thread } });
        } else if (id === 2) {
          const policy = withResolvedSandbox(CODEX_WITHHELD_APPROVAL, result);
          send({ method: "turn/start", id: 3, params: { threadId: result.thread.id, input: [{ type: "text", text: "demo" }], ...policy.turn } });
        } else if (method === "item/completed" && params.item.type === "commandExecution") {
          expect(params.item.exitCode).toBe(0);
          output = params.item.aggregatedOutput;
        } else if (method === "turn/completed") {
          completed = params.turn.status === "completed";
          break;
        }
      }
      expect({ approved, completed, output: output.trim() }).toEqual({ approved: true, completed: true, output: "demo-ok" });
    } finally {
      clearTimeout(timer);
      child.stdin.end();
      await waitForExit(child);
    }
  } finally {
    provider.closeAllConnections();
    provider.close();
    await removeTempDir(home);
  }
}, 60_000);
