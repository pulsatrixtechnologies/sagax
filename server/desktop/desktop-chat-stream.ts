import type { ServerResponse } from "node:http";

/** Bytes already delivered to the requesting engine, for one local chat job. */
export class DesktopChatStream {
  bytes = 0;
  private status?: number;
  private failed = false;

  private readonly response: ServerResponse;
  private readonly limit: number;

  constructor(response: ServerResponse, limit: number) {
    this.response = response;
    this.limit = limit;
  }

  async append(value: unknown): Promise<boolean> {
    if (this.failed || this.response.destroyed || !value || typeof value !== "object") return false;
    const { offset, status, data } = value as Record<string, unknown>;
    // The desktop slices UTF-8 bytes before encoding: no split scalar is lost.
    if (offset !== this.bytes || typeof status !== "number" || !Number.isInteger(status) || status < 200 || status > 299
      || (this.status !== undefined && status !== this.status) || typeof data !== "string" || !data.length || data.length > 43_692) return false;
    const chunk = Buffer.from(data, "base64");
    if (!chunk.length || chunk.toString("base64") !== data || chunk.length > 32_768 || this.bytes + chunk.length > this.limit) return false;
    if (this.status === undefined) {
      this.response.writeHead(status, { "content-type": "text/event-stream", "cache-control": "no-store" });
      this.status = status;
    }
    this.bytes += chunk.length;
    if (this.response.write(chunk)) return true;
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        this.response.off("drain", drained);
        this.response.off("close", closed);
        if (!ok) this.failed = true;
        resolve(ok);
      };
      const drained = () => finish(true);
      const closed = () => finish(false);
      this.response.once("drain", drained);
      this.response.once("close", closed);
    });
  }

  /** After headers have gone out, a torn stream is a transport error. */
  end(value: unknown): void {
    const record = value as { isError?: boolean; localModel?: { streamBytes?: number } } | null;
    if (!record?.isError && record?.localModel?.streamBytes === this.bytes && !this.failed) this.response.end();
    else this.response.destroy();
  }
}
