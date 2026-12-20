/** Bound both JSON and binary responses before materializing their contents. */
export async function readBoundedResponse(response: Response, cap: number, tooLarge: () => Error, unreadable: () => Error): Promise<Buffer> {
  if (Number(response.headers.get("content-length")) > cap) {
    void response.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read().catch(() => { throw unreadable(); });
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > cap) {
        void reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, size);
  } finally { reader.releaseLock(); }
}
