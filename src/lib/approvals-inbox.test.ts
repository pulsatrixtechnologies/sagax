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
