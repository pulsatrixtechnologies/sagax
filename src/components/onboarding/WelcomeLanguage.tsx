import { PillSelect } from "@/components/SettingsPrimitives";
import { effectiveLanguage, setLanguageChoice, useLanguageChoice } from "@/lib/language-preference";
import { t } from "@/lib/i18n";
import { localeChoices } from "@/locales";
import { useStore } from "@/state/store";

/** The device language, on the first screen a person sees. The same choice Settings keeps. */
export function WelcomeLanguage() {
  const { state } = useStore();
  const current = effectiveLanguage(useLanguageChoice(), state.config?.language);
  return (
    <div className="mt-4 flex w-full items-center justify-between gap-3">
      <span className="text-[13px] text-ink-secondary">{t("settings.language.title")}</span>
      <PillSelect
        value={current}
        ariaLabel={t("settings.language.aria")}
        onChange={setLanguageChoice}
        options={[{ value: "", label: t("settings.language.system") }, ...localeChoices.map(({ code, label }) => ({ value: code, label }))]}
      />
    </div>
  );
}
