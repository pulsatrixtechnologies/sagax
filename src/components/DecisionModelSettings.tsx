// Settings > Models > Fast decisions (was "Decision model"). One master switch, the Jev key (write-only:
// the server reports configured-or-not, never the value), and one switch per
// thing it decides. Saving a key turns it on; there is no confirm step. The
// packaged desktop keeps the key in its OS-encrypted store; elsewhere it goes
// to the server's own 0600 config, like every other workspace key. On a Cloud
// Pro home Jev is included: it works with no key, there is nothing to clear,
// and a key pasted here replaces it.
//
// #8129 (D-20261215-039, D-20261215-050): when a local model server announces
// a decision model, Details gains one Source row with the menu of the voice
// settings: Jev, or each announced model by its announced name. A local
// source needs no key, so the key, Clear and the typesafe.ai link give way to
// a Test beside the menu. With none announced the card is as it was.
import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { api, type ConfigStatus } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { DescribedRow, FoldRow, HelpTip, PILL, PillSelect, SettingsGroup, Switch, type PillOption } from "./SettingsPrimitives";
import { ExternalLinkPill, StatusText } from "./settings/SettingsPatterns";
import { readableError } from "@/lib/plain-error";
import { sameDeciderSource } from "@/state/store/decider-status";

const KEY_URL = "https://typesafe.ai";
/** Product names, the same in every language. */
const JEV = "Jev";
const JEV_VENDOR = "TypeSafe";

type TestResult = { ok: true; latencyMs: number } | { ok: false; reason: string; status?: number };

const FAILURES: Record<string, LocaleKey> = {
  rejected: "decider.error.rejected",
  unreachable: "decider.error.unreachable",
  timeout: "decider.error.timeout",
  rate_limited: "decider.error.rateLimited",
  overloaded: "decider.error.overloaded",
  malformed: "decider.error.malformed",
  no_key: "decider.error.noKey",
  misconfigured: "decider.error.misconfigured",
};

/** A test of Cloud Pro's included decisions has no key to check at
 * typesafe.ai: its relay refuses a subscription that is not active (402) and
 * a month's decisions that are used up (429). */
const INCLUDED_FAILURES: Record<string, LocaleKey> = {
  rejected: "decider.included.error.rejected",
  rate_limited: "decider.included.error.limited",
};

/** A fixed sentence per failure: the vendor's own body never reaches the UI. */
export function deciderFailureText(result: { reason: string; status?: number }, included = false): string {
  if (included && result.reason === "http_error" && result.status === 402) return t("decider.included.error.subscription");
  if (included && INCLUDED_FAILURES[result.reason]) return t(INCLUDED_FAILURES[result.reason]!);
  if (result.reason === "http_error") return t("decider.error.http", { status: String(result.status ?? "?") });
  const key = FAILURES[result.reason];
  return key ? t(key) : t("decider.error.other");
}

/** Jobs that are not built yet: listed so people know what is coming, with
 * no switch, because a switch that does nothing would be a lie. */
const COMING_SOON: LocaleKey[] = ["decider.jobs.browserClicks", "decider.jobs.toolSelection", "decider.jobs.placement"];

export function DecisionModelSettings() {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const decider = state.config?.decider;
  const configured = decider?.configured ?? false;
  // Cloud Pro's decisions, with no key saved: nothing to clear or replace.
  const included = configured && decider?.included === true;
  const ownKey = configured && !included;
  const enabled = decider?.enabled ?? false;
  const roomRouting = decider?.jobs.roomRouting ?? true;
  // #8129: off until switched on [D-20261216-002]. Not reported (an older
  // server, or Cloud Pro's included decisions alone, whose relay does not
  // take this job [D-20261216-003]): no row, a switch that does nothing
  // would be a lie.
  const taskClass = decider?.jobs.taskClass;
  // #8129: the announced local decision models, and the chosen one, which
  // stays in the menu by its name while it is no longer announced.
  const local = decider?.provider === "local";
  const chosen = local ? decider?.source : undefined;
  const announced = decider?.sources ?? [];
  const listed = chosen && !announced.some((source) => sameDeciderSource(source, chosen)) ? [...announced, { ...chosen, server: "" }] : announced;
  const current = chosen ? listed.find((source) => sameDeciderSource(source, chosen)) : undefined;
  const showSource = local || announced.length > 0;
  const gone = local && !configured;
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verdict, setVerdict] = useState<{ ok: boolean; text: string } | null>(null);
  const draft = value.trim();
  const clearing = !draft && ownKey;

  const applied = (config: ConfigStatus) => dispatch({ type: "configStatus", config });

  const patch = async (decision: Record<string, unknown>) => {
    if (switching) return;
    setSwitching(true);
    setError(null);
    try {
      applied(await api<ConfigStatus>("/api/config", { method: "PUT", body: JSON.stringify({ decider: decision }) }));
    } catch (cause) {
      // The server's refusal of a source nobody announces now, in the person's language.
      const gone = (cause as { body?: { code?: unknown } } | null)?.body?.code === "decider_source_gone";
      setError(gone ? t("decider.source.notAnnounced") : readableError(cause));
    } finally {
      setSwitching(false);
    }
  };

  const save = async () => {
    if (saving || (!draft && !ownKey)) return;
    setSaving(true);
    setError(null);
    setVerdict(null);
    try {
      const status = window.ogb?.setCredential
        ? await window.ogb.setCredential("jevApiKey", draft)
        : await api<ConfigStatus>("/api/config", { method: "PUT", body: JSON.stringify({ decider: { key: draft } }) });
      applied(status);
      setValue("");
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    if (testing || saving || (!draft && !configured)) return;
    setTesting(true);
    setVerdict(null);
    setError(null);
    // With no draft, the server tests what is in use: Cloud Pro's included
    // decisions go through the Admin's relay, never to Jev directly.
    const testingIncluded = !draft && included;
    const model = local ? chosen?.model ?? "" : null;
    try {
      const result = await api<TestResult>("/api/decider/test", { method: "POST", body: JSON.stringify(draft && !local ? { key: draft } : {}) });
      if (model !== null) {
        setVerdict(result.ok
          ? { ok: true, text: t("decider.source.testOk", { model, ms: String(result.latencyMs) }) }
          : { ok: false, text: t("decider.source.testFailed", { model }) });
        return;
      }
      setVerdict(result.ok
        ? { ok: true, text: t("decider.test.ok", { ms: String(result.latencyMs) }) }
        : { ok: false, text: deciderFailureText(result, testingIncluded) });
    } catch (cause) {
      setVerdict({ ok: false, text: readableError(cause) });
    } finally {
      setTesting(false);
    }
  };

  // #2080 (L1): "Jev" becomes "Fast decisions": one switch with its state
  // in grey, the key, the test and what it decides in a Details fold that
  // opens by itself while no key is saved (the switch needs one).
  const state_ = included ? t("keys.includedWithCloudPro") : configured ? t("decider.status.connected")
    : gone ? t("decider.source.gone", { model: chosen?.model ?? "" }) : t("decider.masterNeedsKey");
  const sourceOptions: Array<PillOption<string>> = [
    { value: "jev", label: JEV, hint: JEV_VENDOR },
    ...listed.map((source, index) => ({ value: `local:${index}`, label: source.model, ...(sameDeciderSource(source, chosen) && gone ? {} : { hint: source.server || t("providers.payer.computer") }) })),
  ];
  const chooseSource = (value: string) => {
    const source = value === "jev" ? undefined : listed[Number(value.slice("local:".length))];
    if (value !== "jev" && !source) return;
    setVerdict(null);
    void patch(source ? { provider: "local", source: { id: source.id, model: source.model, ...(source.endpoint ? { endpoint: source.endpoint } : {}) } } : { provider: "jev" });
  };
  const testPill = (
    <button
      type="button"
      data-testid="decider-test"
      onClick={() => void test()}
      disabled={testing || saving || (local ? gone : !draft && !configured)}
      className={cn(PILL, "shrink-0 cursor-pointer disabled:cursor-not-allowed")}
    >
      {testing ? t("keys.testing") : t("keys.test")}
    </button>
  );
  const notes = (
    <>
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      {verdict && <p role="status" className={cn("text-[12px]", verdict.ok ? "text-success" : "text-danger")}>{verdict.text}</p>}
    </>
  );
  return (
    <div data-settings-card="engines.decisionModel">
      <SettingsGroup
        title={t("settings.section.decisionModel")}
        groupId="decisionModel"
        accessory={<HelpTip label={t("settings.moreAbout", { title: t("settings.section.decisionModel") })}>{t("decider.intro")}</HelpTip>}
      >
        {/* #8178: the heading above the card names it; this row names the switch,
        whose aria-label keeps the name for screen readers. */}
        <DescribedRow
          label={t("decider.masterRow")}
          description={<span role="status"><StatusText tone={configured ? "success" : "neutral"}>{state_}</StatusText></span>}
          rowId="deciderMaster"
        >
          <Switch
            data-testid="decider-master"
            aria-label={t("decider.master")}
            checked={enabled}
            disabled={!configured || switching || !state.config}
            onClick={() => void patch({ enabled: !enabled })}
            className="cursor-pointer"
          />
        </DescribedRow>
        <FoldRow cardId="engines.decisionModel.details" defaultOpen={!configured} label={t("decider.details")} description={t("decider.detailsHelp")}>
          <div className="flex flex-col gap-1.5" data-decider-details="">
            {showSource && (
              <div className="-mx-3.5 -mt-1.5 mb-1 flex flex-col">
                <DescribedRow
                  label={t("decider.source.label")}
                  description={local && current && !gone ? t("decider.source.announcedBy", { server: current.server || t("providers.payer.computer") }) : undefined}
                  rowId="deciderSource"
                >
                  <span data-decider-source={local ? "local" : "jev"} className="inline-flex min-w-0">
                    <PillSelect<string>
                      value={local && current ? `local:${listed.indexOf(current)}` : "jev"}
                      ariaLabel={t("decider.source.label")}
                      disabled={switching || !state.config}
                      options={sourceOptions}
                      onChange={chooseSource}
                    />
                  </span>
                  {local && testPill}
                </DescribedRow>
              </div>
            )}
            {local ? notes : (
              <>
                <span className="text-[12px] font-medium text-ink-secondary">{t("decider.key.label")}</span>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={value}
                    onChange={(event) => { setVerdict(null); setError(null); setValue(event.target.value); }}
                    onKeyDown={(event) => event.key === "Enter" && void save()}
                    disabled={saving}
                    placeholder={ownKey ? t("keys.replace") : t("decider.key.placeholder")}
                    aria-label={t("decider.key.label")}
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full min-w-0 rounded-lg border border-hairline/40 bg-inset px-3 py-1.5 text-[13px] text-ink placeholder:text-ink-secondary focus:outline-none"
                  />
                  <button
                    type="button"
                    data-testid="decider-save"
                    onClick={() => void save()}
                    disabled={saving || (!draft && !ownKey)}
                    title={clearing ? t("keys.removeKey") : t("common.save")}
                    className={cn(PILL, "shrink-0 cursor-pointer disabled:cursor-not-allowed", clearing && "text-danger")}
                  >
                    {saving ? <Loader2 size={13} className="animate-spin" /> : clearing ? t("keys.clear") : <><Check size={13} />{t("common.save")}</>}
                  </button>
                  {testPill}
                </div>
                {notes}
                <ExternalLinkPill href={KEY_URL} className="w-fit">{t("decider.key.getKey")}</ExternalLinkPill>
              </>
            )}
            <div className={cn("-mx-3.5 flex flex-col", !local && "mt-2")}>
              <DescribedRow label={t("decider.jobs.roomRouting")} help={t("decider.jobs.roomRoutingDetail")} rowId="roomRouting">
                <Switch
                  data-testid="decider-job-roomRouting"
                  aria-label={t("decider.jobs.roomRouting")}
                  checked={enabled && roomRouting}
                  disabled={!enabled || switching}
                  onClick={() => void patch({ jobs: { roomRouting: !roomRouting } })}
                  className="cursor-pointer"
                />
              </DescribedRow>
              {taskClass !== undefined && (
                <DescribedRow label={t("decider.jobs.taskClass")} help={t("decider.jobs.taskClassDetail")} rowId="taskClass">
                  <Switch
                    data-testid="decider-job-taskClass"
                    aria-label={t("decider.jobs.taskClass")}
                    checked={enabled && taskClass}
                    disabled={!enabled || switching}
                    onClick={() => void patch({ jobs: { taskClass: !taskClass } })}
                    className="cursor-pointer"
                  />
                </DescribedRow>
              )}
              {/* #8178: rows of the card like the job switches beside them, so the
              rules CSS lines them up and the spacing matches. */}
              {COMING_SOON.map((label) => (
                <DescribedRow key={label} label={t(label)} labelClassName="opacity-60">
                  <span data-testid="decider-coming-soon" aria-disabled="true" className="text-[12px] text-ink-secondary opacity-60">{t("decider.jobs.comingSoon")}</span>
                </DescribedRow>
              ))}
            </div>
          </div>
        </FoldRow>
      </SettingsGroup>
    </div>
  );
}
