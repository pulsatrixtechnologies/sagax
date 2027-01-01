import { useEffect, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import { emailSendErrorText } from "./EmailCard";
import { PillSelect } from "./SettingsPrimitives";
import { SettingsChoiceBlocks } from "./settings/SettingsChoiceBlocks";

/** The request id changes with From. Keep the old answer unavailable while
 * the server checks the choice and publishes the replacement card. */
export function EmailApproval({ from, threadId, requestId, botId, children }: {
  from: string;
  threadId: string;
  requestId: string;
  botId?: string;
  children: ReactNode;
}) {
  const path = `/api/threads/${encodeURIComponent(threadId)}/email-drafts`;
  const [addresses, setAddresses] = useState<string[]>([]);
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api<{ addresses: string[] }>(path, {
      method: "POST", body: JSON.stringify({ action: "senderOptions", requestId, botId }),
    }).then(result => {
      if (active) setAddresses(result.addresses);
    }, failure => {
      if (active) setError(emailSendErrorText(failure));
    });
    return () => { active = false; };
  }, [path, requestId, botId]);

  const change = async (next: string) => {
    if (changing || next === from) return;
    setChanging(true);
    setError("");
    try {
      await api(path, {
        method: "POST", body: JSON.stringify({ action: "changeSender", requestId, botId, from: next }),
      });
    } catch (failure) {
      setError(emailSendErrorText(failure));
      setChanging(false);
    }
  };
  const label = t("rich.email.from");
  const sender = (
    <div className="min-w-0 px-4 pt-2 text-[12.5px] text-ink-secondary">
      <div className="flex min-w-0 items-center gap-2">
        <span>{label}</span>
        {addresses.some(address => address !== from) ? (
          <PillSelect value={from} ariaLabel={label} disabled={changing}
            options={addresses.map(address => ({ value: address, label: address }))}
            onChange={next => void change(next)} />
        ) : <span className="min-w-0 break-all text-ink">{from}</span>}
      </div>
      {error && <p role="alert" className="break-words text-danger">{error}</p>}
    </div>
  );
  return <SettingsChoiceBlocks zoneId="emailApproval" items={{
    sender, answers: <div inert={changing} aria-busy={changing}>{children}</div>,
  }} />;
}
