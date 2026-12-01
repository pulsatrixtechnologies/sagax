// Which engines can run a local model (a `host::model` inject row), and why
// not when they cannot. One list for the picker (src/components/ModelPicker.tsx)
// and the turn guard (server/desktop/desktop-local-models.ts).
//
// Two kinds of local row:
// - "loopback": a server on the same machine as the Sagax server (solo, or
//   the organization server's own machine). The engine talks to it directly.
// - "desktop": a model on the signed-in person's own computer, reached
//   through the desktop bridge (server/desktop/desktop-local-models.ts). The bridge
//   carries /v1/models and /v1/chat/completions, and /v1/messages only to a
//   loopback server the desktop probed as speaking the Anthropic protocol.

export type LocalModelKind = "loopback" | "desktop";

/** Harnesses that take an OpenAI-compatible base URL and a model id from
 * Sagax for a turn (server/drivers/local-inject.ts: applyOpenAIInject,
 * codexLocalProviderArgs, the pi provider file, the Grok [model.x] block,
 * the Kimi, Qwen, Droid, Hermes and OpenCode configs). */
const OPENAI_BASE_URL_ENGINES = new Set([
  "piAgent",
  "codex",
  "grokAgent",
  "kimiAgent",
  "qwenAgent",
  "droidAgent",
  "hermesAgent",
  "opencodeGo",
]);

export type LocalModelUnavailable =
  /** Claude Code speaks the Anthropic protocol; this local server does not answer /v1/messages. */
  | "anthropic"
  /** The engine keeps its own endpoint and does not take a local base URL. */
  | "engine";

/** Null when this engine can run that kind of local row. */
export function localModelUnavailable(
  driverKind: string | undefined,
  kind: LocalModelKind,
  /** Desktop rows: the desktop's probe saw /v1/messages answer. */
  speaksAnthropic?: boolean,
): LocalModelUnavailable | null {
  if (OPENAI_BASE_URL_ENGINES.has(driverKind ?? "")) return null;
  // Claude Code sets ANTHROPIC_BASE_URL. A loopback server that answers
  // /v1/messages (DwarfStar, Ollama, LM Studio, llama-server) works. A
  // desktop row works when the desktop probed that server for /v1/messages
  // (the bridge then forwards it); a server that does not answer keeps it greyed.
  if (driverKind === "claudeAgent") return kind === "loopback" || speaksAnthropic === true ? null : "anthropic";
  return "engine";
}

/** A desktop bridge inject id: a desk host, then ::, then the model. */
export function isDesktopModelId(id: string | null | undefined): boolean {
  if (!id) return false;
  const sep = id.indexOf("::");
  return sep > 0 && /^desk[a-z0-9]{3,24}$/.test(id.slice(0, sep));
}

/** How long an answer about this person's local models stays fresh: a model
 * menu opened again inside this window does not probe again. One window for
 * the picker (src/lib/local-models.ts) and for the server re-checking a
 * person's own model servers (server/pi-own-model-servers.ts). */
export const LOCAL_MODELS_REFRESH_FRESH_MS = 10_000;

/** What a local server announces per model (`capabilities` on /v1/models),
 * by use. Keep in step with LOCAL_MODEL_CAPABILITIES in electron/local-models.mjs
 * (a test holds the two lists equal). */
export const LOCAL_MODEL_CAPABILITIES = {
  chat: ["chat.completions", "messages", "completions", "responses"],
  images: ["images.generations"],
  speech: ["audio.speech"],
  transcription: ["audio.transcriptions"],
} as const;

export type LocalModelUse = keyof typeof LOCAL_MODEL_CAPABILITIES;

/** The uses a /v1/models record announces. Unknown strings are ignored. */
export function localModelUses(record: unknown): LocalModelUse[] {
  const raw = record && typeof record === "object" ? (record as { capabilities?: unknown }).capabilities : undefined;
  if (!Array.isArray(raw)) return [];
  const uses: LocalModelUse[] = [];
  for (const use of Object.keys(LOCAL_MODEL_CAPABILITIES) as LocalModelUse[]) {
    if (raw.some((item) => typeof item === "string" && (LOCAL_MODEL_CAPABILITIES[use] as readonly string[]).includes(item))) uses.push(use);
  }
  return uses;
}

/** #5742: a server's models that announce something besides chat, ids by
 * use (ModelCatalog.uses). Absent use: no model announces it. */
export type AnnouncedModels = Partial<Record<Exclude<LocalModelUse, "chat">, string[]>>;

/** The ids of the /v1/models records that announce each use besides chat,
 * in the list's order. Records that announce nothing add nothing. */
export function announcedModels(records: readonly unknown[]): AnnouncedModels {
  const out: AnnouncedModels = {};
  for (const record of records) {
    const id = record && typeof record === "object" ? (record as { id?: unknown }).id : undefined;
    if (typeof id !== "string" || !id) continue;
    for (const use of localModelUses(record)) {
      if (use === "chat") continue;
      const ids = (out[use] ??= []);
      if (!ids.includes(id)) ids.push(id);
    }
  }
  return out;
}

/** True for a model that talks: it announces a chat capability, or announces
 * no capability we know (a server that says nothing stays as it was). */
export function chatCapable(record: unknown): boolean {
  const uses = localModelUses(record);
  return uses.length === 0 || uses.includes("chat");
}

/** The media a /v1/models record says a chat with it can carry (#5929), or
 * null when it says nothing: a server that lists no modality keeps its rows
 * exactly as they were. `chat` is false when the record will not take text in
 * or cannot answer in text: the model that paints and the model that speaks
 * are not chat rows. `images` is true when it takes pictures in. */
export function localModelModalities(record: unknown): { chat: boolean; images: boolean } | null {
  if (!record || typeof record !== "object") return null;
  const row = record as Record<string, unknown>;
  const nested = row.architecture && typeof row.architecture === "object" ? row.architecture as Record<string, unknown> : {};
  // The same fact under the three names local servers use today (LM Studio,
  // vLLM, llama.cpp). An empty list says nothing, it does not close the door.
  const listed = (keys: string[], source: Record<string, unknown>): string[] | null => {
    for (const key of keys) {
      const value = source[key];
      if (!Array.isArray(value) || value.length === 0) continue;
      const items = value.filter((item): item is string => typeof item === "string").map((item) => item.trim().toLowerCase());
      if (items.length) return items;
    }
    return null;
  };
  const input = listed(["supported_input_modalities", "input_modalities"], row) ?? listed(["input_modalities"], nested);
  const output = listed(["supported_output_modalities", "output_modalities"], row) ?? listed(["output_modalities"], nested);
  // Ollama lists its media in a flat `capabilities` array next to its uses
  // ("vision", "completion"); the dotted tokens of #5742 stay with
  // localModelUses, which reads the same field for what a model is for.
  const words = localModelUses(row).length ? null : listed(["capabilities"], row);
  if (!input && !output && !words) return null;
  const takesText = input ? input.includes("text") : true;
  const answersText = output ? output.includes("text") : true;
  return { chat: takesText && answersText, images: (input?.includes("image") ?? false) || (words?.includes("vision") ?? false) };
}

export interface LocalModelFacts {
  id: string;
  /** The server's display name (DwarfStar's `name`), when it has one. */
  name?: string;
}

/** Picker names for one local server's models: "Qwen3.8 Flash Next", the
 * model alone, never "Server: name" nor ":8000: name" (2026-10-26). Several
 * ids under one name stay apart by what tells them apart, not by the whole
 * id (2026-10-13: three rows read "DwarfStar: Qwen3.8 Flash Next (qwen3.8-f..."
 * once truncated). DwarfStar serves one model as `qwen3.8-flash-next`,
 * `-chat` and `-reasoner`: the shortest id keeps the name, the others add
 * their own end ("Chat", "Reasoner"). Ids that do not share a stem keep the
 * id in parentheses. The server is a separate hint, only when two servers of
 * one computer expose the same name (`withServerHints`). */
export function localModelLabels(rows: readonly LocalModelFacts[]): Map<string, string> {
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    const name = row.name?.trim() || row.id;
    groups.set(name, [...(groups.get(name) ?? []), row.id]);
  }
  const out = new Map<string, string>();
  for (const row of rows) {
    const name = row.name?.trim() || row.id;
    const ids = groups.get(name) ?? [row.id];
    out.set(row.id, ids.length > 1 && name !== row.id ? `${name}${sharedNameSuffix(row.id, ids)}` : name);
  }
  return out;
}

/** Two servers of the same computer exposing the same model name: only then
 * does a row carry its server (the label given in Local models, else the
 * host) as a quiet sub-line. Rows whose name is unique carry none. */
export function withServerHints<T extends { label: string }>(rows: readonly (T & { serverLabel: string })[]): T[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.label, (counts.get(row.label) ?? 0) + 1);
  return rows.map(({ serverLabel, ...row }) => {
    const hint = serverLabel.trim();
    return ((counts.get(row.label) ?? 0) > 1 && hint ? { ...row, server: hint } : row) as unknown as T;
  });
}

/** What follows a shared name for one id of its group: nothing for the stem
 * every other id extends, " Chat" for `<stem>-chat`, else " (<id>)". */
function sharedNameSuffix(id: string, ids: readonly string[]): string {
  const stem = [...ids].sort((left, right) => left.length - right.length)[0]!;
  const extendsStem = (candidate: string) => candidate === stem || /^[-_.:/]/.test(candidate.slice(stem.length)) && candidate.startsWith(stem);
  if (!ids.every(extendsStem) || ids.filter((candidate) => candidate === stem).length > 1) return ` (${id})`;
  if (id === stem) return "";
  const words = id.slice(stem.length).split(/[-_.:/]+/).filter(Boolean);
  return ` ${words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ")}`;
}
