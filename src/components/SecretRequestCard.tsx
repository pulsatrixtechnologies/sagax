import { t } from "@/lib/i18n";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ExternalLink, KeyRound, Loader2, LockKeyhole, RefreshCw, X } from "lucide-react";

import { CUSTOM_SECRET_TARGET, PRODUCT_KEY_TARGET, credentialConfigPatch, credentialResumeOutcome, desktopCredentialSlot, isCredentialTargetId, type CredentialTargetId } from "../../shared/credential-request";
import { VAULT_LOGIN_TARGET } from "../../shared/credential-vault";
import { safeHttpUrl } from "@/lib/app-links";
import { cn } from "@/lib/cn";
import { loadCredentials, type VaultItemListing } from "@/lib/credential-vault";
import { api, type ConfigStatus, type Message } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { ASK_FIELD, ASK_PRIMARY_BUTTON, ASK_QUIET_BUTTON, AskCard, AskSettledLine, returnFocusToComposer } from "./AskCard";
import { VaultRequestCard } from "./VaultRequestCard";
import { ProductKeyCard } from "./ProductKeyCard";
import { readableError } from "@/lib/plain-error";
import { secretCardWords } from "@/lib/secret-card-words";

// The key a bot asked for. It waits in the shared ask card with a masked
// field, and once saved folds into one line that names the key and never
// its value: the value goes straight to the host's settings, not the chat.
// A login request from the credential vault (target vaultLogin) is its own
// card: the person allows a saved login instead of typing a key.
// A custom secret (target customSecret) is kept behind the card as a one-use
// ref or a private file, never in Settings. A Perspicax product's key
// (target perspicaxProduct) is its own card too (ProductKeyCard.tsx).
// #8306: a pending custom card also offers "Use a saved one": the person's
// own saved API keys already granted to this bot, by name only; saving a
// picked one posts its item id and the server copies the value from the vault.

/** #8306, #8620: the saved API keys a custom card may offer: local apiKey
 * items that hold a value, or apiKey items linked to a password manager,
 * each with a grant this bot still holds here (always, or once in this
 * conversation). A linked item never carries a local apiKey value (the
 * value is read at the hand), so it is offered without hasApiKey; a
 * file-delivery card refuses a password-manager pick, so it never offers one.
 * Pure, for tests. */
export function usableSavedKeys(items: readonly VaultItemListing[], botId: string, threadId: string, now: number, delivery?: string): VaultItemListing[] {
  return items.filter((item) =>
    item.kind === "apiKey"
    && (item.source === "local" ? item.hasApiKey : item.source === "1password" && delivery !== "file")
    && item.grants.some((grant) => grant.botId === botId
      && (grant.mode === "always" || (grant.threadId === threadId && (grant.expiresAt === undefined || grant.expiresAt > now)))));
}

/** A saved-key pick succeeds only for the turn's person (`savedFor`).
 * Absent: one local vault, so the answering person can pick. Empty: no
 * known turn person, and a pick is refused. */
export function savedKeyOfferFits(savedFor: string | undefined, viewerPrincipal: string | null | undefined): boolean {
  if (savedFor === undefined) return true;
  const turn = savedFor.trim().toLowerCase();
  const viewer = viewerPrincipal?.trim().toLowerCase() ?? "";
  return turn !== "" && viewer === turn;
}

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
  const viewerId = useStoreSelector((state) => state.config?.viewer?.principalId ?? null);
  const savedMenuId = useId();
  const secret = message.secret!;
  const botName = useStoreSelector((state) => message.from?.name ?? state.bots?.find((bot) => bot.id === botId)?.name);
  // the card's own words in the person's language (the bot's reason stays its own)
  const words = secretCardWords(secret, botName);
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
  // #8306: the saved key this card will post by item id (never a value).
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [savedOpen, setSavedOpen] = useState(false);
  const [savedItems, setSavedItems] = useState<VaultItemListing[] | null>(null);
  const [savedLoading, setSavedLoading] = useState(false);
  // A list that failed is not an empty vault: the line says so and offers
  // Réessayer, and a new click loads it again.
  const [savedFailed, setSavedFailed] = useState(false);
  const savedRootRef = useRef<HTMLDivElement | null>(null);
  const savedTriggerRef = useRef<HTMLButtonElement | null>(null);
  const savedMenuRef = useRef<HTMLDivElement | null>(null);
  const pickedRowRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef<HTMLInputElement | null>(null);
  // "Type a new one" removes the focused button; the field takes the focus.
  const focusValue = useRef(false);
  const [saving, setSaving] = useState(false);
  // Close the menu when the card folds into its settled line.
  const cardFolds = secret.superseded === true || secret.provided === true || secret.dismissed === true;
  useEffect(() => {
    if (cardFolds) setSavedOpen(false);
  }, [cardFolds]);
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
    ? t("secretCard.supersededHint")
    : provided
    ? stopped
      ? t("secretCard.saved")
      : secret.resumed
      ? t("secretCard.savedContinuing")
      : t("secretCard.savedWaiting")
    : declined
      ? t("secretCard.declinedHint")
      : words.description;
  const footerLabel = stopped
    ? t("secretCard.stopped")
    : declined
    ? t("secretCard.declineFailed")
    : secret.resumed
      ? custom && secret.delivery === "file" ? t("secretCard.resumed") : t("secretCard.resumedUnseen")
      : error
        ? t("secretCard.resumeFailed")
        : t("secretCard.waiting");

  // #8306: the short menu lists this bot's saved keys, by name only; the
  // listing never carries a key value. It loads when the pending card opens
  // so the link is drawn only when this bot has a key to offer here.
  const loadSavedKeys = async () => {
    if (savedLoading) return;
    setSavedLoading(true);
    try {
      const state = await loadCredentials();
      setSavedItems(usableSavedKeys(state.items ?? [], botId, threadId, Date.now(), secret.delivery));
      setSavedFailed(false);
    } catch {
      setSavedFailed(true);
    } finally {
      setSavedLoading(false);
    }
  };
  const offerSaved = savedKeyOfferFits(secret.savedFor, viewerId);
  const savedLoadedRef = useRef(false);
  useEffect(() => {
    if (!custom || cardFolds || !offerSaved || savedLoadedRef.current) return;
    savedLoadedRef.current = true;
    void loadSavedKeys();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [custom, cardFolds, offerSaved]);

  // Keyboard: opening moves focus into the menu, Escape closes it and hands
  // focus back to the link, and picking a key lands focus on the chosen row.
  const closeSavedMenu = () => {
    setSavedOpen(false);
    savedTriggerRef.current?.focus();
  };
  usePopoverDismiss(savedOpen, savedRootRef, closeSavedMenu);
  useEffect(() => {
    if (!savedOpen) return;
    const first = savedMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
    (first ?? savedMenuRef.current)?.focus();
  }, [savedOpen]);
  useEffect(() => {
    if (picked) pickedRowRef.current?.focus();
  }, [picked]);
  useEffect(() => {
    if (picked || !focusValue.current) return;
    focusValue.current = false;
    valueRef.current?.focus();
  }, [picked]);

  // A successful decline has no durable card to show. If its continuation
  // failed, bring the card back with the same retry affordance as a saved key.
  // Every hook stays above this return: closing the card must not render
  // fewer hooks than the open card did.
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

  // Kept behind the card on the server, never in Settings; saving it resumes
  // the bot. A picked saved key posts its item id: the server copies the
  // value from the vault, the card never holds it.
  const saveCustom = async () => {
    if (saving || (!picked && !value.trim())) return;
    setSaving(true);
    setLocalError(null);
    try {
      await api(`${endpoint}/save`, {
        method: "POST",
        body: JSON.stringify(picked ? { threadId, itemId: picked.id } : { threadId, value: value.trim() }),
      });
      setValue("");
      setPicked(null);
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
      <AskSettledLine icon={<X size={13} />} ariaLabel={words.label}>
        <span className="text-ink-secondary" title={description}>{words.label}</span>
        <span> · {t("secretCard.superseded")}</span>
      </AskSettledLine>
    );
  }

  if (stopped && !provided) {
    return (
      <AskSettledLine icon={<X size={13} />} ariaLabel={words.label}>
        {/* a long name is cut, never what happened to the request */}
        <span className="flex min-w-0">
          <span className="min-w-0 truncate text-ink-secondary" title={words.description}>{words.label}</span>
          <span className="shrink-0 whitespace-pre"> · {t("secretCard.stopped")}</span>
        </span>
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
        ariaLabel={words.label}
        icon={secret.resumed || stopped
          ? undefined
          : declined
            ? <X size={13} className="text-danger" />
            : error
              ? <KeyRound size={13} />
              : <Loader2 size={13} className="animate-spin" />}
        action={retry}
        // #8306: a saved custom card says the secret comes back by name.
        detail={error || (custom && provided) ? (
          <>
            {error && <p role="alert" className="ms-[19px] mt-1 text-[12px] text-danger">{error}</p>}
            {custom && provided && <p className="ms-[19px] mt-1 text-[12px] text-ink-tertiary">{t("secretCard.namedReturn")}</p>}
          </>
        ) : undefined}
      >
        <span className="text-ink-secondary" title={description}>{provided ? t("secretCard.savedNamed", { label: words.label }) : words.label}</span>
        <span className={declined ? "text-danger" : undefined}> · {footerLabel}</span>
      </AskSettledLine>
    );
  }

  return (
    <AskCard
      ariaLabel={words.label}
      icon={<KeyRound size={15} />}
      title={words.label}
      explanation={description}
      onDismiss={dismiss}
      dismissLabel={t("approval.action.notNow")}
    >
      {onlyOnHost ? (
        <div className="text-[12.5px] leading-relaxed text-ink-secondary">
          {t("secretRequest.hostOnly")}
        </div>
      ) : (
        <form onSubmit={(event) => void save(event)}>
          <div className="flex flex-wrap gap-2">
            {custom && picked ? (
              // #8306: the picked saved key, by name and source only; picking
              // from the menu leaves focus on this row.
              <div ref={pickedRowRef} tabIndex={-1} className={cn(ASK_FIELD, "flex min-w-[10rem] flex-1 items-center gap-2")}>
                <KeyRound size={13} className="shrink-0 text-ink-tertiary" />
                <span className="min-w-0 flex-1 truncate" title={picked.name}>{picked.name}</span>
                <span className="shrink-0 text-[11px] text-ink-tertiary">{t("secretCard.savedSource")}</span>
                <button type="button" onClick={() => { focusValue.current = true; setPicked(null); }} className="shrink-0 text-accent-text underline">
                  {t("secretCard.change")}
                </button>
              </div>
            ) : (
              <input
                ref={valueRef}
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                dir="ltr"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder={words.placeholder}
                disabled={saving || savedLocally}
                aria-label={words.label}
                className={cn(ASK_FIELD, "min-w-[10rem] flex-1")}
              />
            )}
            <button type="submit" disabled={saving || (!picked && !value.trim() && !savedLocally)} className={ASK_PRIMARY_BUTTON}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : <LockKeyhole size={14} />}
              {savedLocally ? t("secretCard.continueTask") : t("secretCard.save")}
            </button>
          </div>
          {custom && (
            // #8306: "Use a saved one" opens the short menu of this bot's
            // keys. The link draws only once the list is known and this bot
            // has a key here; the menu overlays the card, so opening it
            // never pushes the rest of the card down.
            <div ref={savedRootRef} className="relative mt-1.5 text-[11.5px]">
              {savedFailed ? (
                <span className="inline-flex flex-wrap items-center gap-x-2 text-danger">
                  {t("secretCard.loadFailed")}
                  <button type="button" onClick={() => void loadSavedKeys()} className="text-accent-text hover:underline">
                    {t("secretRequest.tryAgain")}
                  </button>
                </span>
              ) : offerSaved && (savedItems?.length ?? 0) > 0 ? (
                <>
                  <button
                    ref={savedTriggerRef}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={savedOpen}
                    aria-controls={savedMenuId}
                    onClick={() => (savedOpen ? closeSavedMenu() : setSavedOpen(true))}
                    className="text-accent-text underline"
                  >
                    {t("secretCard.useSaved")}
                  </button>
                  {savedOpen && (
                    <div
                      ref={savedMenuRef}
                      id={savedMenuId}
                      role="menu"
                      aria-label={t("secretCard.savedMenu")}
                      className="absolute z-10 mt-1 flex max-h-40 w-full min-w-[12rem] flex-col gap-0.5 overflow-y-auto rounded-md border border-border bg-elevated p-1 shadow-sm"
                    >
                      {(savedItems ?? []).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          onClick={() => { setPicked({ id: item.id, name: item.name }); setSavedOpen(false); }}
                          className="max-w-full truncate rounded px-1 py-0.5 text-start text-accent-text underline hover:bg-ink/[0.07]"
                        >
                          {item.name}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : null}
              <span aria-live="polite" className="sr-only">
                {savedLoading ? t("secretCard.loadingSaved")
                  : savedFailed ? t("secretCard.loadFailed")
                  : picked ? t("secretCard.pickedSaved", { name: picked.name })
                  : ""}
              </span>
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-tertiary">
            <span className="flex items-center gap-1">
              <LockKeyhole size={11} className="shrink-0" />{" "}
              {!custom
                ? t("secretCard.storedBySagax")
                : secret.delivery === "file" ? t("secretCard.file") : t("secretCard.ref")}
            </span>
            {helpUrl ? (
              <a
                href={helpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-accent-text hover:underline"
              >
                {t("secretCard.whereToGet")} <ExternalLink size={11} />
              </a>
            ) : null}
          </div>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-[12px] text-danger">{error}</p>}
    </AskCard>
  );
}
