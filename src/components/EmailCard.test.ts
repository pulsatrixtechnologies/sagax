// 2026-10-16: an email draft can be edited and sent, and Send only ever asks
// for an approval card (server/mail/email-draft-send.ts).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EmailCard, emailSendBody, emailSendErrorText, emailSendStatusPath } from "./EmailCard";
import { activeLocale, loadLocale, setLocale, t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { ApiError } from "@/state/store";

const draft = { to: ["marie@example.com"], cc: [], bcc: [], subject: "Suivi", body: "Bonjour" };

describe("EmailCard", () => {
  it("offers Edit and Send in a conversation, and keeps Copy and Open", () => {
    const html = renderToStaticMarkup(createElement(EmailCard, { draft, threadId: "t1", botId: "b1" }));
    expect(html).toContain("data-email-send");
    expect(html).toContain("data-email-edit");
    expect(html).toContain("Open in mail app");
    expect(html).toContain("Sends only after you approve it on the approval card");
    // the recipient is said once, whole, on its own row (#10174)
    expect(html.match(/marie@example\.com<\/dd>/g)).toHaveLength(1);
    expect(html).not.toContain("Draft created for");
  });

  it("keeps the card and hides Send when drafts are off for the bot", () => {
    const html = renderToStaticMarkup(createElement(EmailCard, { draft, threadId: "t1", botId: "b1", draftsEnabled: false }));
    expect(html).toContain("data-email-drafts-off");
    expect(html).not.toContain("data-email-send");
  });

  it("offers no Send outside a conversation, while the bot is still writing, or without a recipient", () => {
    expect(renderToStaticMarkup(createElement(EmailCard, { draft }))).not.toContain("data-email-send");
    expect(renderToStaticMarkup(createElement(EmailCard, { draft, threadId: "t1", pending: true }))).not.toContain("data-email-send");
    expect(renderToStaticMarkup(createElement(EmailCard, { draft: { ...draft, to: [] }, threadId: "t1" }))).not.toContain("data-email-send");
  });

  it.each(["de", "en", "es", "fr", "hi", "ja", "pt-br", "uk", "zh", "zh-tw"])("translates sender refusals on both paths in %s", async locale => {
    const previous = activeLocale();
    try {
      await loadLocale(locale);
      const sender = { connector: "Gmail", from: "sales@example.test" };
      for (const [code, key] of [["sender_not_verified", "rich.email.senderNotVerified"], ["sender_unchecked", "rich.email.senderUnchecked"]] as const) {
        const failure = new ApiError("raw", 400, { code, ...sender });
        expect(readableError(failure)).toBe(t(key, sender));
        expect(emailSendErrorText(failure)).toBe(t(key, sender));
      }
    } finally {
      setLocale(previous);
    }
  });

  it("asks to send from the draft's own sender", () => {
    expect(JSON.parse(emailSendBody("b1", "k", { ...draft, from: "sales@acme.test" }))).toEqual({
      botId: "b1", draftKey: "k", draft: { ...draft, from: "sales@acme.test" },
    });
  });

  it("keeps the original lookup on retry without replacing the chosen From", () => {
    expect(JSON.parse(emailSendBody("b1", "k", { ...draft, from: "sales@acme.test" }, ""))).toMatchObject({
      sourceFrom: "", draft: { from: "sales@acme.test" },
    });
  });

  it("reads the send of the draft's own sender", () => {
    expect(emailSendStatusPath("t1", "k", "sales@acme.test")).toBe("/api/threads/t1/email-drafts/k?from=sales%40acme.test");
    expect(emailSendStatusPath("t1", "k", undefined)).toBe("/api/threads/t1/email-drafts/k?from=");
  });

  it("says why a send cannot start, in the person's words", () => {
    expect(emailSendErrorText(new ApiError("x", 409, { code: "no_mail_connector" }))).toMatch(/Connect Microsoft 365, Outlook or Gmail/);
    expect(emailSendErrorText(new ApiError("to needs at least one address", 400, { code: "invalid_draft" }))).toBe("Check the draft: to needs at least one address");
    expect(emailSendErrorText(new Error("offline"))).toBe("offline");
  });
});
