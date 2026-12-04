import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { InboxApproval } from "../../../shared/approvals-inbox";
import { ApprovalRow } from "./ApprovalRow";

it.each([true, false])("keeps the approval preview on a 16px line with command=%s", (command) => {
  const entry: InboxApproval = {
    key: "thread:request", threadId: "thread", requestId: "request", botId: "nimbus", botName: "Nimbus",
    scope: "mine", kind: "permission", at: 0, decidable: true, bulk: true,
    message: { card: command ? { commandAllowlist: { command: "git status" } } : { subtitle: "Review the notes." } },
  };
  const html = renderToStaticMarkup(createElement(ApprovalRow, {
    entry, now: 0, selected: false, checked: false, onSelect: () => {}, onCheck: () => {},
  }));
  expect(html).toContain(`data-approval-preview="${command ? "code" : "text"}" class="mt-0.5 truncate text-ink-secondary ${command ? "font-mono text-[11.5px]/4" : "text-[12px]/4"}"`);
});
