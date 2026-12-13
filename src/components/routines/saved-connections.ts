import { confirmAsync } from "../ConfirmProvider";
import { t } from "@/lib/i18n";
import { openSettings } from "@/lib/settings-link";
import type { Action } from "@/state/store";

/** The editor may close on save. Keep the prompt above both profile and chat. */
export function connectionPrompt(dispatch: (action: Action) => void) {
  return (message: string, mcp = false) => {
    void confirmAsync({
      title: t("routineReadiness.action"), body: message, tone: "neutral",
      confirmLabel: t(mcp ? "connectApps.title" : "listening.openSettings"),
    }).then(open => {
      if (!open) return;
      if (mcp) dispatch({ type: "togglePlugins", open: true, surface: "mcp" });
      else openSettings(dispatch, "providers");
    });
  };
}
