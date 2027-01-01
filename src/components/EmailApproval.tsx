import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { useUiCustomize } from "./ui-customize/UiCustomizeMode";
import { api } from "@/state/store";
import { emailSendErrorText } from "./EmailCard";
import { PillSelect } from "./SettingsPrimitives";
import { SettingsChoiceBlocks } from "./settings/SettingsChoiceBlocks";
import { beginSenderChange, failSenderChange, useEmailSenderState } from "@/lib/email-approval";
import { ApprovalFacts } from "./ApprovalFacts";
import type { ToolApprovalView } from "./approval-card-display";

// A change replaces the keyed card. Its options and the response may arrive
// in either order, so try both when returning focus to the live trigger.
let focusRequest: string | undefined;
function restoreSenderFocus() {
  if (!focusRequest || document.activeElement !== document.body) return;
  for (const row of document.querySelectorAll<HTMLElement>("[data-email-sender]")) {
    if (row.dataset.emailSender !== focusRequest || row.closest("[inert]")) continue;
    const trigger = row.querySelector<HTMLButtonElement>("button");
    if (!trigger) continue;
    trigger.focus({ preventScroll: true });
    focusRequest = undefined;
    break;
  }
}

/** The request id changes with From. Keep the old answer unavailable while
 * the server checks the choice and publishes the replacement card. */
export function EmailApproval({ from, threadId, requestId, botId, details, children }: {
  from: string;
  threadId: string;
  requestId: string;
  botId?: string;
  details?: ToolApprovalView;
  children: ReactNode;
}) {
  const saved = useUiLayout();
  const { active: customizing, draft } = useUiCustomize();
  const hidden = (customizing ? draft : saved).zones.emailApproval.hidden.includes("sender");
  const path = `/api/threads/${encodeURIComponent(threadId)}/email-drafts`;
  const [addresses, setAddresses] = useState<string[]>([]);
  const { busy: changing, revision } = useEmailSenderState(requestId);
  const field = useRef<HTMLDivElement>(null);
  useEffect(restoreSenderFocus, [addresses, changing]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (hidden) return;
    let active = true;
    void api<{ addresses: string[] }>(path, {
      method: "POST", body: JSON.stringify({ action: "senderOptions", requestId, botId }),
    }).then(result => {
      if (active) setAddresses(result.addresses);
    }, failure => {
      if (active) setError(emailSendErrorText(failure));
    });
    return () => { active = false; };
  }, [path, requestId, botId, revision, hidden]);

  const change = async (next: string) => {
    if (next === from || !beginSenderChange(requestId)) return;
    const keyboard = field.current?.querySelector("button")?.matches(":focus-visible");
    setError("");
    try {
      const replacement = await api<{ requestId: string }>(path, {
        method: "POST", body: JSON.stringify({ action: "changeSender", requestId, botId, from: next }),
      });
      if (keyboard) {
        focusRequest = replacement.requestId;
        restoreSenderFocus();
      }
    } catch (failure) {
      setError(emailSendErrorText(failure));
      failSenderChange(requestId);
      if (keyboard) focusRequest = requestId;
    }
  };
  const label = t("rich.email.from");
  const control = (
    <div ref={field} data-email-sender={requestId} className="min-w-0 text-[13px]">
      {!hidden && addresses.some(address => address !== from) ? (
        <PillSelect wrapLabel value={from} ariaLabel={label} disabled={changing}
          options={addresses.map(address => ({ value: address, label: address }))}
          onChange={next => void change(next)} />
      ) : <span className="min-w-0 break-all text-ink">{from}</span>}
      {error && <p role="alert" className="break-words text-danger">{error}</p>}
    </div>
  );
  const sender = details ? (
    <div className="min-w-0 px-4">
      <ApprovalFacts view={details} tool={details.tool ?? ""} sender={control} />
    </div>
  ) : (
    <div className="flex min-w-0 items-center gap-2 px-3 py-1 text-[13px] text-ink-secondary">
      <span>{label}</span>{control}
    </div>
  );
  // Hiding the picker still leaves the draft details and plain From visible.
  const answers = <div data-email-answers="" inert={changing} aria-busy={changing}>{children}</div>;
  return <>
    {hidden && sender}
    <SettingsChoiceBlocks zoneId="emailApproval" items={{ sender, answers }} />
  </>;
}
