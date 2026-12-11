// Settings > Account > Connected accounts > What serves what (#5180): one place that shows
// which credential form serves each aspect, in the order Sagax tries them,
// with the live state. Reads GET /api/me/credential-serves (resolver
// verdicts only; never a second probe, never a secret).
// #5987 (the owner, 2026-11-30: "Hide this"): no page draws it for now;
// the component and its route stay.
import { useCallback, useEffect, useState } from "react";

import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { api } from "@/state/store";
import type { LocaleKey } from "@/locales";
import {
  CREDENTIAL_SERVE_ASPECTS,
  type CredentialServeAspect,
  type CredentialServeFormRow,
  type CredentialServeState,
  type CredentialServesView,
} from "../../../shared/credential-serves";
import type { CredentialForm } from "../../../shared/credential-resolver";
import { HelpTip, SettingsGroup, SettingsNotice } from "../SettingsPrimitives";

const ASPECT_LABEL: Record<CredentialServeAspect, LocaleKey> = {
  text: "providers.serves.aspect.text",
  image: "providers.serves.aspect.image",
  realtime: "providers.serves.aspect.realtime",
  speech: "providers.serves.aspect.speech",
  phone: "providers.serves.aspect.phone",
  connector: "providers.serves.aspect.connector",
};

const FORM_LABEL: Record<CredentialForm, LocaleKey> = {
  "personal-account": "providers.serves.form.personalAccount",
  "personal-key": "providers.serves.form.personalKey",
  "org-account": "providers.serves.form.orgAccount",
  "org-key": "providers.serves.form.orgKey",
};

const STATE_LABEL: Record<CredentialServeState, LocaleKey> = {
  active: "providers.serves.state.active",
  out_of_credits: "providers.serves.state.outOfCredits",
  refused: "providers.serves.state.refused",
  absent: "providers.serves.state.absent",
  held: "providers.serves.state.held",
};

const STATE_MARK: Record<CredentialServeState, string> = {
  active: "●",
  out_of_credits: "▲",
  refused: "✕",
  absent: "○",
  held: "◌",
};

const STATE_TONE: Record<CredentialServeState, string> = {
  active: "text-success",
  out_of_credits: "text-warning",
  refused: "text-danger",
  absent: "text-ink-tertiary",
  held: "text-ink-secondary",
};

export async function loadCredentialServes(signal?: AbortSignal): Promise<CredentialServesView> {
  return api("/api/me/credential-serves", { signal }) as Promise<CredentialServesView>;
}

function FormRow({ row }: { row: CredentialServeFormRow }) {
  const heldHint = row.state === "held" ? ` (${t("providers.serves.state.heldHint")})` : "";
  return (
    <li
      data-serves-form={row.form}
      data-serves-state={row.state}
      data-serves-rank={row.rank}
      className="flex min-w-0 items-baseline gap-2 px-3 py-1.5 text-[13px] leading-[18px]"
    >
      <span className="w-4 shrink-0 tabular-nums text-ink-tertiary" aria-hidden="true">{row.rank}</span>
      <span className="min-w-0 flex-1 text-ink">{t(FORM_LABEL[row.form])}</span>
      <span className={`inline-flex shrink-0 items-baseline gap-1.5 ${STATE_TONE[row.state]}`}>
        <span aria-hidden="true">{STATE_MARK[row.state]}</span>
        <span>{t(STATE_LABEL[row.state])}{heldHint}</span>
      </span>
    </li>
  );
}

function AspectBlock({ aspect, forms }: { aspect: CredentialServeAspect; forms: CredentialServeFormRow[] }) {
  return (
    <div data-serves-aspect={aspect} className="min-w-0">
      <div className="px-3 pb-0.5 pt-2 text-[12px] font-medium uppercase tracking-wide text-ink-secondary">
        {t(ASPECT_LABEL[aspect])}
      </div>
      <ol className="m-0 list-none p-0">
        {forms.map((row) => <FormRow key={`${aspect}-${row.form}`} row={row} />)}
      </ol>
    </div>
  );
}

const LEGEND: CredentialServeState[] = ["active", "out_of_credits", "refused", "absent"];

/** Settings > Account > Connected accounts card: which form serves which aspect, live. */
export function WhatServesWhat() {
  const [view, setView] = useState<CredentialServesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      setView(await loadCredentialServes(signal));
      setError(null);
    } catch (failure) {
      if (signal?.aborted) return;
      setError(readableError(failure));
    }
  }, []);
  useEffect(() => {
    const control = new AbortController();
    void refresh(control.signal);
    return () => control.abort();
  }, [refresh]);

  return (
    <div data-settings-card="providers.serves" data-what-serves-what="">
      <SettingsGroup
        title={t("providers.serves.title")}
        groupId="providers-serves"
        accessory={<HelpTip label={t("settings.moreAbout", { title: t("providers.serves.title") })}>{t("providers.serves.help")}</HelpTip>}
      >
        {error && <SettingsNotice tone="danger">{error}</SettingsNotice>}
        {!view && !error && (
          <p role="status" className="px-3 py-2 text-[13px] leading-[18px] text-ink-secondary">{t("providers.serves.loading")}</p>
        )}
        {view && (
          <div className="flex min-w-0 flex-col gap-1 pb-2" data-serves-aspects="">
            {CREDENTIAL_SERVE_ASPECTS.map((aspect) => {
              const row = view.aspects.find((entry) => entry.aspect === aspect);
              if (!row || row.forms.length === 0) return null;
              return <AspectBlock key={aspect} aspect={aspect} forms={row.forms} />;
            })}
            <p data-serves-legend="" className="flex flex-wrap gap-x-3 gap-y-1 px-3 pt-2 text-[12px] leading-[16px] text-ink-secondary">
              {LEGEND.map((state) => (
                <span key={state} className="inline-flex items-baseline gap-1">
                  <span aria-hidden="true" className={STATE_TONE[state]}>{STATE_MARK[state]}</span>
                  <span>{t(STATE_LABEL[state])}</span>
                </span>
              ))}
            </p>
          </div>
        )}
      </SettingsGroup>
    </div>
  );
}
