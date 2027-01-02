// A context window the service point published on a model row. The hardcoded
// table is only the fallback when this is absent (server/context/context-budget.ts).

const KEYS = ["context_window", "context_length", "max_context_length", "max_model_len", "contextWindow"] as const;

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

const object = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** The window a model object published, including a nested provider block. llama.cpp's server lists the window each
 * slot runs at as meta.n_ctx (meta.n_ctx_train is the model's training length, never the server's). A row that
 * publishes no other window uses max_input_tokens, on the row or under model_info. max_tokens is an output budget
 * and is ignored. */
export function publishedContextWindow(row: unknown): number | undefined {
  if (!row || typeof row !== "object") return undefined;
  const record = row as Record<string, unknown>;
  const slot = positive(object(record.meta)?.n_ctx);
  if (slot) return slot;
  const sources = [record, object(record.top_provider), object(record.metadata), object(record.meta), object(record.config)];
  for (const source of sources) {
    if (!source) continue;
    for (const key of KEYS) {
      const found = positive(source[key]);
      if (found) return found;
    }
  }
  return positive(record.max_input_tokens) ?? positive(object(record.model_info)?.max_input_tokens);
}

/** #6574: the window of the one model a llama.cpp server runs, from its properties (GET /props,
 * default_generation_settings.n_ctx), for a build whose /v1/models row has no meta.n_ctx yet. Undefined for a server
 * that serves no such page. */
export async function serverPropsContextWindow(apiUrl: string, headers: Record<string, string>): Promise<number | undefined> {
  try {
    const response = await fetch(`${apiUrl.replace(/\/v1\/?$/, "")}/props`, { headers, redirect: "error", signal: AbortSignal.timeout(8_000) });
    return response.ok ? positive(object(object(await response.json())?.default_generation_settings)?.n_ctx) : undefined;
  } catch {
    return undefined;
  }
}
