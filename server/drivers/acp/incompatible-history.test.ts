// #6645 (the regression of #5554): Grok answers a session whose stored history
// was written under another model with "Invalid params: This session's
// conversation history is incompatible with the current model. Please start a
// new session. (session/prompt)", even when the session reports the very model
// the turn asked for. The turn must not die on that raw text: the person is
// told one plain line and the next send goes on in a fresh session that
// carries the conversation.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ensureDirs } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { recordEvents } from "../../testing/events.ts";
import { GrokAgentDriver } from "./grok.ts";
import { historyRefusedMessage, isIncompatibleHistoryText } from "./incompatible-history.ts";

const cli = join(dirname(fileURLToPath(new URL(import.meta.url))), "../../testing/fake-acp-cli.ts");
const directories: string[] = [];
const instances: ProviderInstance[] = [];
afterEach(async () => {
  for (const instance of instances.splice(0)) await instance.dispose();
  for (const directory of directories.splice(0)) await removeTempDir(directory);
});
async function fixture(environment: Record<string, string>) {
  ensureDirs();
  const home = mkdtempSync(join(tmpdir(), "demo-grok-history-")); directories.push(home);
  const dump = join(home, "dump.json");
  const instance = await GrokAgentDriver.create({
    instanceId: "history", displayName: "History fixture", enabled: true,
    config: { cli, fullAuto: true },
    environment: { HOME: home, USERPROFILE: home, FAKE_ACP_DUMP: dump, ...environment },
  });
  instances.push(instance);
  return { instance, recorder: recordEvents(instance.adapter), dump };
}

describe("isIncompatibleHistoryText (#6645)", () => {
  it("recognises Grok's refusal in the ACP wrapper it arrives in", () => {
    expect(isIncompatibleHistoryText(
      "Invalid params: This session's conversation history is incompatible with the current model. Please start a new session. (session/prompt)",
    )).toBe(true);
    expect(isIncompatibleHistoryText("conversation history are incompatible")).toBe(true);
    expect(isIncompatibleHistoryText("Invalid params: Session \"abc\" not found (session/load)")).toBe(false);
    expect(isIncompatibleHistoryText(undefined)).toBe(false);
  });

  it("words the row a person reads", () => {
    expect(historyRefusedMessage("Grok", true)).toMatch(/new session that was given its summary/);
    expect(historyRefusedMessage("Grok", false)).toMatch(/starts fresh in a new session/);
    expect(historyRefusedMessage("Grok", true)).not.toMatch(/conversation history is incompatible/i);
  });
});

// The engine keeps the stored session's history under its old model while the
// session reports the turn's model, so no Sagax-side check catches it: the
// prompt itself is refused. The turn must end on one plain line, and the next
// send must carry the conversation into a fresh session.
it("survives a mid-conversation history refusal and rebuilds on the next send (#6645)", async () => {
  const store = join(mkdtempSync(join(tmpdir(), "demo-grok-history-store-")), "models.json");
  directories.push(dirname(store));
  const rpc = join(dirname(store), "requests.json");
  const f = await fixture({
    FAKE_ACP_GROK_VERSION: "1.0.41", FAKE_ACP_SESSION_MODELS: "grok-4.7,grok-4.6",
    FAKE_ACP_SESSION_MODEL_STORE: store, FAKE_ACP_DUMP_PROMPT: "1", FAKE_ACP_RPC_DUMP: rpc,
    FAKE_ACP_INCOMPATIBLE_HISTORY: "1", FAKE_ACP_MODELS: "grok-4.7,grok-4.6",
  });
  const first = await f.instance.adapter.sendTurn({ threadId: "history-refused", text: "first question", model: "grok-4.7" });
  await f.recorder.until(event => event.type === "turn.completed" && event.turnId === first.turnId);

  // A model switch the session reports as done (the #5554 check passes) but
  // whose stored history the engine refuses at the prompt.
  writeFileSync(store, JSON.stringify({ "fake-acp-session": "grok-4.6" }));
  f.recorder.events.length = 0;
  const second = await f.instance.adapter.sendTurn({
    threadId: "history-refused", text: "publish on X", model: "grok-4.6", resumeCursor: "fake-acp-session",
    recoveryText: "User: first question\nAssistant: fixture answer\nUser: publish on X",
  });
  await f.recorder.until(event => event.type === "turn.completed" && event.turnId === second.turnId);
  const events = f.recorder.events.filter(event => event.turnId === second.turnId);
  const error = events.find(event => event.type === "runtime.error");
  expect(error).toBeDefined();
  // one plain line, never the raw refusal and never "start a new session" by hand
  expect(String(error?.message)).not.toMatch(/Invalid params|incompatible with the current model/i);
  expect(String(error?.message)).toMatch(/new session/);

  // The next send opens a fresh session that carries the conversation.
  f.recorder.events.length = 0;
  const third = await f.instance.adapter.sendTurn({
    threadId: "history-refused", text: "and then?", model: "grok-4.6", resumeCursor: "fake-acp-session",
    recoveryText: "User: publish on X\nAssistant: fixture answer\nUser: and then?",
  });
  await f.recorder.until(event => event.type === "turn.completed" && event.turnId === third.turnId);
  const thirdEvents = f.recorder.events.filter(event => event.turnId === third.turnId);
  expect(thirdEvents.filter(event => event.type === "runtime.error")).toEqual([]);
  expect(thirdEvents.find(event => event.type === "turn.completed")).toMatchObject({ ok: true });
  expect(thirdEvents.find(event => event.type === "session.started")).toMatchObject({ rebuilt: true });
  const methods = JSON.parse(readFileSync(rpc, "utf8")) as string[];
  // the rebuild opened a fresh session (a new process: its own session/new)
  expect(methods).toContain("session/new");
  const prompt = JSON.stringify(JSON.parse(readFileSync(`${f.dump}.prompt.json`, "utf8")));
  expect(prompt).toContain("publish on X");
  expect(prompt).toContain("and then?");
});