import { describe, expect, it } from "vitest";

import { applyServerDescriptor } from "./server-features";
import { copiedBotUrl, copiedThreadUrl, parseBotRefUrl, parseThreadRefUrl, threadRefUrl } from "./thread-refs";

// Two servers can hold a conversation with the same identifier, so a copied
// link also names the server the page was drawn from.
const conversation = { botId: "ada", threadId: "release" };

describe("the server in a copied conversation link", () => {
  it("names the right server for the same conversation on two servers", () => {
    applyServerDescriptor({ environmentId: "server-one" });
    const one = copiedThreadUrl(conversation);
    const oneBot = copiedBotUrl("ada");
    applyServerDescriptor({ environmentId: "server-two" });
    const two = copiedThreadUrl(conversation);

    expect(one).toBe("sagax://thread/release?bot=ada&server=server-one");
    expect(two).toBe("sagax://thread/release?bot=ada&server=server-two");
    expect(oneBot).toBe("sagax://bot/ada?server=server-one");
    expect(parseThreadRefUrl(one)).toEqual({ ...conversation, serverId: "server-one" });
    expect(parseBotRefUrl(oneBot)).toEqual({ botId: "ada", serverId: "server-one" });
  });

  it("carries the ids only, no access token", () => {
    applyServerDescriptor({ environmentId: "server-one", token: "sgx_session_secret" });
    for (const link of [copiedThreadUrl(conversation), copiedBotUrl("ada")]) {
      const url = new URL(link);
      expect([...url.searchParams.keys()].filter((key) => key !== "bot" && key !== "server")).toEqual([]);
      expect(url.username + url.password).toBe("");
      expect(link).not.toContain("secret");
    }
  });

  it("leaves the server out when none is known, and never puts it in a sent reference", () => {
    applyServerDescriptor({});
    expect(copiedThreadUrl(conversation)).toBe("sagax://thread/release?bot=ada");
    expect(copiedBotUrl("ada")).toBe("sagax://bot/ada");
    applyServerDescriptor({ environmentId: "server-one" });
    expect(threadRefUrl(conversation)).toBe("sagax://thread/release?bot=ada");
  });

  it("still refuses an empty, repeated or unknown query", () => {
    for (const query of ["server=", "bot=ada&server=a&server=b", "bot=ada&bot=ada", "bot=ada&token=x"]) {
      expect(parseThreadRefUrl(`sagax://thread/release?${query}`), query).toBeNull();
    }
    for (const query of ["server=", "server=a&server=b", "bot=ada", "server=a&token=x"]) {
      expect(parseBotRefUrl(`sagax://bot/ada?${query}`), query).toBeNull();
    }
  });
});
