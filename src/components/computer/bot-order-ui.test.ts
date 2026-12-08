import { describe, expect, it } from "vitest";

import { botOrderSummary, moveBotOrderToken, orderForServer, patchForBotOrder, shownBotOrder, toggleBotOrderToken } from "./bot-order-ui";

describe("a bot's own order on the page", () => {
  it("reads a cloud bot as Cloud, then your computers, and Off as following the person's order", () => {
    expect(shownBotOrder({ computer: "cloud" })).toEqual(["cloud", "computers"]);
    expect(shownBotOrder({ computer: "off", computerOrder: ["vm"] })).toBeNull();
    expect(shownBotOrder({})).toBeNull();
    expect(botOrderSummary(["cloud", "computers"], (token) => token === "cloud" ? "Cloud" : "Your computers", ", then ")).toBe("Cloud, then your computers");
  });

  it("toggles back to following the person's order when the last place is removed", () => {
    expect(toggleBotOrderToken(null, "cloud", true)).toEqual({ computer: "cloud", computerOrder: ["cloud", "computers"] });
    expect(toggleBotOrderToken(["computers"], "computers", true)).toEqual({ computer: null, computerOrder: null });
    expect(patchForBotOrder(null)).toEqual({ computer: null, computerOrder: null });
    expect(moveBotOrderToken(["cloud", "computers"], "cloud", 1)).toEqual({ computer: null, computerOrder: ["computers", "cloud"] });
  });

  it("saves one place on a solo server and does not promise a fallback the turn will not follow", () => {
    expect(toggleBotOrderToken(null, "cloud", true, true)).toEqual({ computer: "cloud", computerOrder: ["cloud"] });
    expect(toggleBotOrderToken(null, "computers", true, true)).toEqual({ computer: "local", computerOrder: ["computers"] });
    expect(toggleBotOrderToken(["cloud"], "computers", true, true)).toEqual({ computer: "local", computerOrder: ["computers"] });
    expect(toggleBotOrderToken(["cloud"], "cloud", true, true)).toEqual({ computer: null, computerOrder: null });
    expect(orderForServer(["cloud", "computers"], false)).toEqual(["cloud"]);
    expect(orderForServer(["computers", "cloud"], false)).toBeNull();
    expect(orderForServer(["vm", "computers"], false)).toEqual(["computers"]);
    expect(orderForServer(["cloud", "computers"], true)).toEqual(["cloud", "computers"]);
  });
});
