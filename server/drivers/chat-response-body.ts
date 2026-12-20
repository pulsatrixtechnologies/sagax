// Count decoded transport bytes even for compressed or chunked responses.
async function readBody(response: Response, limit: number, prefix: boolean): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      if (value.length > limit || (prefix && value.length === limit)) {
        void reader.cancel().catch(() => {});
        if (!prefix) throw new Error("Provider JSON response too large");
        return text + decoder.decode(value.subarray(0, limit));
      }
      text += decoder.decode(value, { stream: true });
      limit -= value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

export function chatErrorBody(response: Response): Promise<string> {
  return readBody(response, 64 * 1024, true);
}

export async function chatResponseJson(response: Response): Promise<unknown> {
  return JSON.parse(await readBody(response, 16 * 1024 * 1024, false));
}
