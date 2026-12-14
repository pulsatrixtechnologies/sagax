import { t } from "@/lib/i18n";
import { useState, type FormEvent } from "react";
import { ExternalLink, KeyRound, Loader2, LockKeyhole, RefreshCw, X } from "lucide-react";

import { CUSTOM_SECRET_TARGET, PRODUCT_KEY_TARGET, credentialConfigPatch, credentialResumeOutcome, desktopCredentialSlot, isCredentialTargetId, type CredentialTargetId } from "../../shared/credential-request";
import { VAULT_LOGIN_TARGET } from "../../shared/credential-vault";
import { safeHttpUrl } from "@/lib/app-links";
import { cn } from "@/lib/cn";
import { api, type ConfigStatus, type Message } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { ASK_FIELD, ASK_PRIMARY_BUTTON, ASK_QUIET_BUTTON, AskCard, AskSettledLine, returnFocusToComposer } from "./AskCard";
import { VaultRequestCard } from "./VaultRequestCard";
import { ProductKeyCard } from "./ProductKeyCard";
import { readableError } from "@/lib/plain-error";

// The key a bot asked for. It waits in the shared ask card with a masked
// field, and once saved folds into one line that names the key and never
// its value: the value goes straight to the host's settings, not the chat.
// A login request from the credential vault (target vaultLogin) is its own
// card: the person allows a saved login instead of typing a key.
// A custom secret (target customSecret) is kept behind the card as a one-use
// ref or a private file, never in Settings. A Perspicax product's key
// (target perspicaxProduct) is its own card too (ProductKeyCard.tsx).

export function SecretRequestCard(props: { botId: string; threadId: string; message: Message }) {
  if (props.message.secret?.target === VAULT_LOGIN_TARGET) return <VaultRequestCard {...props} />;
  // #4185: the person's own key of one Perspicax product, drawn from its form
  if (props.message.secret?.target === PRODUCT_KEY_TARGET && props.message.secret.product) return <ProductKeyCard {...props} />;
  return <ApiKeyRequestCard {...props} />;
}

function ApiKeyRequestCard({
  botId,
  threadId,
  message,
}: {
  botId: string;
  threadId: string;
  message: Message;
}) {
  const dispatch = useStoreDispatch();
  const secret = message.secret!;
  const custom = secret.target === CUSTOM_SECRET_TARGET;
  const helpUrl = safeHttpUrl(secret.helpUrl);
  const target = secret.target as CredentialTargetId;
  // A page reached through a desktop paired to another computer: a key that computer keeps in its own encrypted store can
  // only be typed there. A custom secret the server keeps is typed here like on any page.
  const onlyOnHost = window.ogb?.remoteClient?.active === true
    && secret.target !== CUSTOM_SECRET_TARGET
    && isCredentialTargetId(secret.target)
    && desktopCredentialSlot(secret.target) !== null;
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedLocally, setSavedLocally] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const endpoint = `/api/bots/${encodeURIComponent(botId)}/secret-cards/${encodeURIComponent(message.id)}`;
  const error = localError ?? secret.error;
  const outcome = credentialResumeOutcome(secret);
  const provided = outcome === "provided";
  const declined = outcome === "dismissed";
  const superseded = secret.superseded === true;
  // Stop ended the turn this card paused: nothing resumes, whatever is
  // saved afterwards (the key is kept, as it says).
  const stopped = secret.stopped === true;
  const description = superseded
    ? "This request was replaced by a newer one for the same key. Use the newest card to provide it."
    : provided
    ? stopped
      ? "Saved securely."
      : secret.resumed
      ? "Saved securely. Your bot is continuing the task."
      : "Saved securely. Your bot will continue when its current turn settles."
    : declined
      ? "You chose not to provide this credential. Sagax could not resume the bot yet."
      : custom && secret.reason ? secret.reason : secret.description;
  const footerLabel = stopped
    ? "Stopped"
    : declined
    ? "Continuing without this credential failed"
    : secret.resumed
      ? custom && secret.delivery === "file" ? t("secretCard.resumed") : "Bot resumed without seeing the key"
      : error
        ? "The key is safe; resuming failed"
        : "Waiting to resume safely";

  // A successful decline has no durable card to show. If its continuation
  // failed, bring the card back with the same retry affordance as a saved key.
  if (declined && (secret.resumed || !error)) return null;

  const notifyProvided = async () => {
    await api(`${endpoint}/provided`, {
      method: "POST",
      body: JSON.stringify({ threadId }),
    });
  };

  const retryResume = async () => {
    if (saving) return;
    setSaving(true);
    setLocalError(null);
    try {
      await api(`${endpoint}/resume`, {
        method: "POST",
        body: JSON.stringify({ threadId }),
      });
    } catch (error) {
      setLocalError(readableError(error));
    } finally {
      setSaving(false);
    }
  };

  // Kept behind the card on the server, never in Settings; saving it resumes the bot.
  const saveCustom = async () => {
    if (saving || !value.trim()) return;
    setSaving(true);
    setLocalError(null);
    try {
      await api(`${endpoint}/save`, { method: "POST", body: JSON.stringify({ threadId, value: value.trim() }) });
      setValue("");
      returnFocusToComposer();
    } catch (error) {
      setLocalError(readableError(error));
    } finally {
      setSaving(false);
    }
  };

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (custom) return saveCustom();
    if (saving || (!value.trim() && !savedLocally)) return;
    setSaving(true);
    setLocalError(null);
    try {
      if (!savedLocally) {
        const next = value.trim();
        const status: ConfigStatus = window.ogb?.setCredential
          ? await window.ogb.setCredential(target, next)
          : await api("/api/config", {
              method: "PUT",
              body: JSON.stringify(credentialConfigPatch(target, next)),
            });
        dispatch({ type: "configStatus", config: status });
        setValue("");
        setSavedLocally(true);
      }
      await notifyProvided();
      returnFocusToComposer();
    } catch (error) {
      setLocalError(readableError(error));
    } finally {
      setSaving(false);
    }
  };

  const dismiss = () => {
    void api(`${endpoint}/dismiss`, {
      method: "POST",
      body: JSON.stringify({ threadId }),
    }).catch(() => {});
  };

  if (superseded) {
    return (
      <AskSettledLine icon={<X size={13} />} ariaLabel={secret.label}>
        <span className="text-ink-secondary" title={description}>{secret.label}</span>
        <span> · Superseded by a newer request</span>
      </AskSettledLine>
    );
  }

  if (stopped && !provided) {
    return (
      <AskSettledLine icon={<X size={13} />} ariaLabel={secret.label}>
        <span className="text-ink-secondary" title={secret.description}>{secret.label}</span>
        <span> · Stopped</span>
      </AskSettledLine>
    );
  }

  if (provided || declined) {
    const retry = !secret.resumed && !stopped && error ? (
      <button type="button" onClick={() => void retryResume()} disabled={saving} className={cn(ASK_QUIET_BUTTON, "text-accent-text")}>
        {saving ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
        {t("secretRequest.tryAgain")}
      </button>
    ) : undefined;
    return (
      <AskSettledLine
        ariaLabel={secret.label}
        icon={secret.resumed || stopped
          ? undefined
          : declined
            ? <X size={13} className="text-danger" />
            : error
              ? <KeyRound size={13} />
              : <Loader2 size={13} className="animate-spin" />}
        action={retry}
        detail={error && <p role="alert" className="ms-[19px] mt-1 text-[12px] text-danger">{error}</p>}
      >
        <span className="text-ink-secondary" title={description}>{provided ? `${secret.label} saved securely` : secret.label}</span>
        <span className={declined ? "text-danger" : undefined}> · {footerLabel}</span>
      </AskSettledLine>
    );
  }

  return (
    <AskCard
      ariaLabel={secret.label}
      icon={<KeyRound size={15} />}
      title={secret.label}
      explanation={description}
      onDismiss={dismiss}
      dismissLabel="Not now"
    >
      {onlyOnHost ? (
        <div className="text-[12.5px] leading-relaxed text-ink-secondary">
          {t("secretRequest.hostOnly")}
        </div>
      ) : (
        <form onSubmit={(event) => void save(event)}>
          <div className="flex flex-wrap gap-2">
            <input
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              dir="ltr"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={secret.placeholder}
              disabled={saving || savedLocally}
              aria-label={secret.label}
              className={cn(ASK_FIELD, "min-w-[10rem] flex-1")}
            />
            <button type="submit" disabled={saving || (!value.trim() && !savedLocally)} className={ASK_PRIMARY_BUTTON}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : <LockKeyhole size={14} />}
              {savedLocally ? "Continue task" : "Save securely"}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-tertiary">
            <span className="flex items-center gap-1">
              <LockKeyhole size={11} />{" "}
              {!custom
                ? "Stored securely by Sagax and never added to chat."
                : secret.delivery === "file" ? t("secretCard.file") : t("secretCard.ref")}
            </span>
            {helpUrl ? (
              <a
                href={helpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-accent-text hover:underline"
              >
                Where to get this key <ExternalLink size={11} />
              </a>
            ) : null}
          </div>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-[12px] text-danger">{error}</p>}
    </AskCard>
  );
}
