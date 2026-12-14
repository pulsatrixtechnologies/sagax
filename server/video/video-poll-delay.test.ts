import { expect, it, vi } from "vitest";
import { createXaiVideoProvider } from "./video-provider.ts";

const clock = Date.UTC(2032, 4, 7, 14);
it.each([
  [429, "17", 17_000],
  [503, new Date(clock + 23_000).toUTCString(), 23_000],
  [502, "800", 120_000],
  [503, "later", undefined],
  [429, "0", undefined],
  [503, new Date(clock - 3000).toUTCString(), undefined],
] as const)("keeps polling on HTTP %i with Retry-After %s", async (status, value, retryAfterMs) => {
  const now = vi.spyOn(Date, "now").mockReturnValue(clock);
  try {
    const response = new Response("busy", { status, headers: { "Retry-After": value } });
    const provider = createXaiVideoProvider({ fetch: async () => response });
    const poll = await provider.poll("fixture", "clip", new AbortController().signal);
    expect(poll).toEqual({ status: "pending", retryAfterMs });
    expect(response.bodyUsed).toBe(true);
  } finally { now.mockRestore(); }
});

it("keeps a missing video terminal even with a delay header", async () => {
  const provider = createXaiVideoProvider({ fetch: async () => new Response(null, { status: 404, headers: { "Retry-After": "17" } }) });
  await expect(provider.poll("fixture", "clip", new AbortController().signal)).rejects.toMatchObject({ code: "http_404" });
});
