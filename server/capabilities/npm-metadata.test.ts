import { expect, it, vi } from "vitest";
import { latestPackageVersion } from "./capability-updates.ts";

it.each(["oversized", "declared", "error"])("cancels %s npm metadata", async (kind) => {
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"version":"1.2.3"}'));
      if (kind === "oversized") controller.enqueue(new Uint8Array(1_048_576).fill(32));
    },
    pull(controller) { controller.close(); },
    cancel,
  }, { highWaterMark: 0 });
  const response = new Response(stream, {
    status: kind === "error" ? 503 : 200,
    headers: kind === "declared" ? { "content-length": "2000000" } : {},
  });
  const fetcher = async () => response;
  expect(await latestPackageVersion({ registry: "npm", name: "nimbus" }, fetcher)).toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
});
