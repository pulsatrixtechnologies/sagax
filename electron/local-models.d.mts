export const LOCAL_MODEL_CAPABILITIES: readonly string[];
export const LOCAL_MODEL_JSON_BYTES: number;
export const LOCAL_CHAT_JSON_BYTES: number;
interface LocalModelRequest { action?: string; http_method?: string; http_path?: string }
export function isLocalModelChat(operation: LocalModelRequest): boolean;
export function localModelJsonLimit(operation: LocalModelRequest): number;
export function speechStreamType(value: unknown): string | null;
export function executeLocalModel(
  operation: LocalModelRequest & { endpoint?: string; json?: string },
  resolveBase: (id: string) => string | null,
  fetchImpl?: typeof fetch,
  signal?: AbortSignal,
  allowMessages?: (id: string) => boolean,
  resolveKey?: (id: string) => string | null | Promise<string | null>,
  postChunk?: (chunk: { offset: number; status: number; contentType?: string; data: string }) => Promise<void>,
): Promise<{ localModel: { status?: number; contentType?: string; body?: string; bodyBase64?: string; streamBytes?: number } }>;
