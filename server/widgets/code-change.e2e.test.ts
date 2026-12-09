import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../../scripts/control-omb.ts";
import type { WireMessage } from "../../shared/wire.ts";
import { parseUnifiedDiff } from "../../shared/code-runs.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { mintInternalCapability } from "../testing/internal-capability.ts";

it("applies only the stored proposal in its own conversation and remembers the decision", async () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "code-proposal-")));
  const project = join(scratch, "project");
  const file = join(project, "rate.ts");
  const before = "export const rate = 0.02;\n";
  const after = "export const rate = 0.03;\n";
  const key = "isolated-code-proposal-capability-fixture";
  mkdirSync(project);
  writeFileSync(file, before);
  writeFileSync(join(scratch, "outside.ts"), before);
  symlinkSync(join(scratch, "outside.ts"), join(project, "linked.ts"));
  linkSync(join(scratch, "outside.ts"), join(project, "alias.ts"));
  const fixture = await launchVerificationServer({ SAGAX_TEST_INTERNAL_CAPABILITY_KEY: key });
  try {
    const url = fixture.info.url;
    const api = async <T = unknown>(method: string, path: string, status: number, body?: unknown, capability?: string) => {
      const response = await fetch(url + path, {
        method, headers: { origin: url, "content-type": "application/json", ...(capability ? { authorization: `Bearer ${capability}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const data = await response.json() as T;
      expect(response.status, `${method} ${path}: ${JSON.stringify(data)}`).toBe(status);
      return data;
    };
    const { bot } = await api<{ bot: { id: string; threadId: string } }>("POST", "/api/bots", 201, { name: "Scout" });
    await api("PATCH", `/api/bots/${bot.id}`, 200, { cwd: project });
    const thread = bot.threadId;
    const capability = await mintInternalCapability(url, key, { botId: bot.id, threadId: thread, kind: "agents", depth: 0 });
    const widget = { type: "Card", presentation: "code_change", path: "rate.ts", before, after, caption: "Adjust the service rate." };
    const card = (status: number, fields = widget, widgetId?: string) => api<{ messageId: string }>("POST", "/api/internal/options-card", status, {
      tool: widgetId ? "update_widget" : "show_widget", widget: fields, ...(widgetId ? { widget_id: widgetId } : {}),
    }, capability);
    const transcript = async () => (await api<{ messages: WireMessage[] }>("GET", `/api/threads/${thread}/messages`, 200)).messages;
    const press = (messageId: string, ref: string, sendId: string, rev: number, status = 200) =>
      api<{ widgetMessage: WireMessage }>("POST", `/api/bots/${bot.id}/messages`, status, {
        threadId: thread, sendId, widgetAction: { messageId, ref, rev, values: { path: "../outside.ts", replacement: "ignored" } },
      });

    for (const path of ["../outside.ts", "linked.ts", "alias.ts", ".env"]) {
      const response = await fetch(url + "/api/internal/options-card", {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${capability}` },
        body: JSON.stringify({ tool: "show_widget", widget: { ...widget, path } }),
      });
      expect([400, 403]).toContain(response.status);
    }
    const { messageId } = await card(201);
    expect(await card(201)).toEqual({ messageId });
    const shown = (await transcript()).find((row: { id: string }) => row.id === messageId);
    expect(shown).toMatchObject({ role: "bot", kind: "text", text: expect.stringContaining("rate.ts (+1 / -1)") });
    expect(parseUnifiedDiff(String(shown?.widget?.root.patch))[0]).toMatchObject({ added: 1, removed: 1 });
    expect(readFileSync(file, "utf8")).toBe(before);

    expect(await card(201, { ...widget, caption: "Use the updated service rate." }, messageId)).toEqual({ messageId });
    await press(messageId, "confirm", "stale-proposal-request", 0, 409);
    expect(readFileSync(file, "utf8")).toBe(before);
    const applied = await press(messageId, "confirm", "apply-proposal-request", 1);
    expect(applied.widgetMessage).toMatchObject({ id: messageId, widget: { settled: { ref: "confirm", tone: "confirm" } } });
    expect(readFileSync(file, "utf8")).toBe(after);
    const retry = await press(messageId, "confirm", "apply-proposal-request", 1);
    expect(retry).toEqual(applied);
    await press(messageId, "cancel", "reject-answered-proposal", 1, 409);
    await card(409, { ...widget, before: after, after: before }, messageId);

    const rejection = await card(201, { ...widget, before: after, after: before });
    const changedByPerson = "export const rate = 0.04;\n";
    writeFileSync(file, changedByPerson);
    await press(rejection.messageId, "confirm", "apply-outdated-proposal", 0, 409);
    const rejected = await press(rejection.messageId, "cancel", "reject-proposal-request", 0);
    const rows = await transcript();
    expect(rows.find((row: { id: string }) => row.id === rejection.messageId)).toEqual(rejected.widgetMessage);
    expect(rejected.widgetMessage.widget?.settled).toMatchObject({ ref: "cancel", tone: "cancel" });
    expect(rows.some((row: { role: string }) => row.role === "user")).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(changedByPerson);
    expect(readFileSync(join(scratch, "outside.ts"), "utf8")).toBe(before);
  } finally {
    await fixture.close();
    await removeTempDir(scratch);
  }
}, 90_000);
