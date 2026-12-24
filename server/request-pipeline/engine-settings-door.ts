// The data tools write files of this machine themselves, and no engine tells what they are asked: an email's call to them
// is read here, before any card, by the same reader as an engine's own ask [D-20261222-025] (runtime-events/request-opened.ts).
// The other tool servers of this one act elsewhere (the person's environment or computer, a virtual machine, a connector):
// no file of the bot's engine is there, and what they are asked is a card as any other [D-20261222-102].
import { DATA_INTERNAL_MCP_PATH } from "../data/rpc.ts";
import { ENGINE_SETTINGS_REFUSED } from "../workspace/engine-settings-files.ts";
import { reachesEngineSettings } from "../workspace/engine-settings-reach.ts";

export const passesSettingsDoor = (path: string, method: string): boolean => method === "POST" && path === DATA_INTERNAL_MCP_PATH;

const fieldsOf = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** What the route answers instead; null: it goes on. */
export function engineSettingsRefusal(request: { botId: string; body: unknown; readsOnly: (command: string) => boolean }): { status: number; body: unknown } | null {
  const { method, params } = fieldsOf(request.body);
  const { name, arguments: args } = fieldsOf(params);
  if (method !== "tools/call" || !reachesEngineSettings({ tool: String(name ?? ""), args: args ?? {} }, request.botId, request.readsOnly)) return null;
  return { status: 200, body: { result: { content: [{ type: "text", text: ENGINE_SETTINGS_REFUSED }], isError: true } } };
}
