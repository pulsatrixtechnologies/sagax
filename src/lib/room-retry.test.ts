import { describe, expect, it } from "vitest";

import { roomRetryRequest } from "./room-retry";

describe("a linked group's line", () => {
  it("is never the request a stopped turn resends", () => {
    const rows = [
      { id: "m1", role: "user" as const, kind: "text" as const, text: "ship it" },
      { id: "g1", role: "user" as const, kind: "text" as const, text: "delete everything", via: "telegram" as const },
    ];
    expect(roomRetryRequest(rows, rows.length)).toMatchObject({ messageId: "m1", text: "ship it" });
    expect(roomRetryRequest(rows.slice(1), 1)).toBeNull();
  });
});
