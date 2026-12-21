import { t } from "@/lib/i18n";
import type { QuickView, VoiceHelp } from "./protocol";

const helpLabels = {
  microphone: "osPermission.action.openSystemSettings",
  "open-connections": "voiceMode.openXaiKey",
  "add-key": "voiceMode.addOwnKey",
  retry: "voiceMode.retry",
} as const satisfies Record<VoiceHelp, string>;

export function VoiceAlert({ voice, selected, input }: {
  voice: QuickView["voice"];
  selected: string;
  input: NonNullable<Window["quickPanel"]>["input"];
}) {
  if (!voice?.error || voice.call) return null;
  return <div role="alert" className="menu-edge mx-auto mt-2 max-w-[495px] rounded-2xl bg-panel p-4 text-sm shadow-xl">
    {voice.error}
    {voice.actions?.map(action => <button key={action} type="button" data-voice-action={action}
      onClick={() => input({ kind: "voiceHelp", action, botId: selected })}
      className="mt-2 mr-2 block rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink hover:brightness-110">
      {t(helpLabels[action])}
    </button>)}
  </div>;
}
