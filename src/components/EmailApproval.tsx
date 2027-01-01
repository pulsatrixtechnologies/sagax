import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { changeEmailSender, useEmailSenderState, type EmailSenderTarget } from "@/lib/email-approval";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { useUiCustomize } from "./ui-customize/UiCustomizeMode";
import { emailSendErrorText } from "./EmailCard";
import { PillSelect } from "./SettingsPrimitives";
import { SettingsChoiceBlocks } from "./settings/SettingsChoiceBlocks";
import type { Pending } from "./pending-approvals";

// A change replaces the card: the focus goes to the menu of the card that
// takes its place, whichever copy of it is on screen.
let focusRequest: string | undefined;
function restoreSenderFocus() {
  if (!focusRequest || document.activeElement !== document.body) return;
  for (const row of document.querySelectorAll<HTMLElement>("[data-email-sender]")) {
    if (row.dataset.emailSender !== focusRequest || row.closest("[inert]")) continue;
    const trigger = row.querySelector<HTMLButtonElement>("button");
    trigger?.focus({ preventScroll: true });
    if (!trigger || document.activeElement !== trigger) continue;
    focusRequest = undefined;
    return;
  }
}

/** The server lists its addresses in lower case; a draft keeps what was typed. */
const sameAddress = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/** The menu of addresses of an email that waits for its yes. `control` is
 * absent when there is nothing to choose (another kind of card, one address,
 * hidden from Customize): the card is then drawn as any other. */
export function useEmailSender(pending: Pending, threadId: string | undefined, bot?: { id: string }): { control?: ReactNode; changing: boolean } {
  const saved = useUiLayout();
  const { active, draft } = useUiCustomize();
  const { card, from: author } = pending.message;
  const email = card?.emailSendRequest;
  const from = email?.connector.kind === "bot" && !card?.answered ? email.draft.from : undefined;
  const hidden = (active ? draft : saved).zones.emailApproval.hidden.includes("sender");
  const target = email && from && threadId && !hidden ? { requestId: email.id, threadId, botId: author?.botId ?? bot?.id, account: email.connector.id } : undefined;
  const { addresses, changing, error } = useEmailSenderState(target);
  const offered = target && from && (error !== undefined || addresses.some((address) => !sameAddress(address, from)));
  return {
    changing,
    control: offered ? <EmailSender key={target.requestId} target={target} from={from} addresses={addresses} changing={changing} error={error} /> : undefined,
  };
}

function EmailSender({ target, from, addresses, changing, error }: {
  target: EmailSenderTarget; from: string; addresses: readonly string[]; changing: boolean; error?: unknown;
}) {
  const field = useRef<HTMLDivElement>(null);
  useEffect(restoreSenderFocus, [addresses, changing]);
  const change = async (next: string) => {
    const keyboard = field.current?.querySelector("button")?.matches(":focus-visible");
    const replacement = await changeEmailSender(target.requestId, next);
    if (!keyboard) return;
    focusRequest = replacement ?? target.requestId;
    restoreSenderFocus();
  };
  return (
    <SettingsChoiceBlocks zoneId="emailApproval" items={{ sender: (
      <div ref={field} data-email-sender={target.requestId} className="inline-block min-w-0 max-w-full align-middle text-[13px]">
        {addresses.some((address) => !sameAddress(address, from)) ? (
          <PillSelect wrapLabel value={addresses.find((address) => sameAddress(address, from)) ?? from} ariaLabel={t("rich.email.from")} disabled={changing}
            options={addresses.map((address) => ({ value: address, label: address }))}
            onChange={(next) => void change(next)} />
        ) : <span className="break-all text-ink">{from}</span>}
        {error !== undefined && <p role="alert" className="break-words text-danger">{emailSendErrorText(error)}</p>}
      </div>
    ) }} />
  );
}

/** The answers of a card. While its address changes they are seen locked, and
 * out of reach of the pointer, the keyboard and assistive tech. */
export function ApprovalAnswers({ pending, threadId, bot, ...row }: { pending: Pending; threadId: string; bot?: { id: string } } & ComponentProps<"div">) {
  const { changing } = useEmailSender(pending, threadId, bot);
  return <div {...row} {...(changing ? { "data-email-answers": "", inert: true, "aria-busy": true, style: { opacity: 0.45 } } : {})} />;
}
