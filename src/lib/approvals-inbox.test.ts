import { afterEach, expect, it } from "vitest";
import type { InboxApproval } from "../../shared/approvals-inbox";
import { personAttention } from "../../shared/person-attention";
import { inboxPreview, inboxTitle } from "./approvals-inbox";
import { activeLocale, loadLocale, setLocale } from "./i18n";

const originalLocale = activeLocale();
afterEach(() => { setLocale(originalLocale); });

function row(status: string): InboxApproval {
  return {
    key: "work", threadId: "work", requestId: "attention:report", botId: "bot", botName: "Bot",
    kind: "attention", at: 1, scope: "mine", decidable: true, bulk: "question",
    message: { attention: personAttention(status) },
  };
}

it("reads generated Needs you lines in the reader's language and preserves the bot's reason", async () => {
  const failed = row("RUN_STATUS: failed");
  await loadLocale("en");
  expect(inboxTitle(failed)).toBe("The bot reported that the work failed.");
  await loadLocale("fr");
  expect(inboxTitle(row("RUN_STATUS: failed: **Check the report**"))).toBe("Check the report");
  expect(inboxTitle(failed)).toBe("Le bot indique que le travail a échoué.");
  expect(inboxTitle(row("RUN_STATUS: partial"))).toBe("Le bot indique que le travail est fait en partie.");
});

it("localizes coded preview items and keeps uncoded text intact", async () => {
  await loadLocale("fr");
  const entry = row("RUN_STATUS: partial");
  entry.message = { attention: { items: [
    { text: "First" },
    { text: "The bot reported that the work failed." },
    ...personAttention("RUN_STATUS: partial")!.items,
  ] } };
  expect(inboxPreview(entry)).toEqual({
    text: "The bot reported that the work failed. · Le bot indique que le travail est fait en partie.",
    code: false,
  });
});

it("names the work handed to a person in their language (#9864)", async () => {
  const handed = (message: Record<string, unknown>): InboxApproval => ({ ...row("RUN_STATUS: partial"), kind: "handoff", bulk: "special", message });
  const signIn = handed({ signIn: { site: "example.com", url: "https://example.com/", place: "browser", reason: "The dashboard is behind a login." } });
  const vault = handed({ secret: { target: "vaultLogin", label: "Login", description: "d", placeholder: "", vault: { domain: "example.com", principalId: "p" } } });
  const custom = handed({ secret: { target: "customSecret", label: "Acme token", description: "d", placeholder: "", reason: "To publish the page." } });
  await loadLocale("en");
  expect(inboxTitle(signIn)).toBe("Bot needs you to sign in to example.com");
  expect(inboxPreview(signIn)).toEqual({ text: "The dashboard is behind a login.", code: false });
  expect(inboxTitle(vault)).toBe("Login for example.com");
  expect(inboxTitle(custom)).toBe("Acme token");
  expect(inboxPreview(custom).text).toBe("To publish the page.");
  await loadLocale("fr");
  expect(inboxTitle(signIn)).toContain("example.com");
  expect(inboxTitle(signIn)).not.toBe("Bot needs you to sign in to example.com");
});
