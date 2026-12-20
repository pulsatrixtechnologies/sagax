// The /latest endpoint describes one release, not the entire version history.
const MAX_RELEASE_BYTES = 1_048_576;

export async function npmReleaseVersion(response: Response): Promise<unknown> {
  if (!response.ok || Number(response.headers.get("content-length")) > MAX_RELEASE_BYTES) {
    void response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RELEASE_BYTES) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks, size)))?.version;
  } finally {
    reader.releaseLock();
  }
}
