import { useStoreCommands } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { AccountSignIn } from "./settings/AccountSignIn";

/** Claude's sign-in outside a provider's account rows: open Anthropic's
 * page, paste the code it shows, done. The server drives the unmodified CLI.
 * The flow and its look are the provider page's own (#4415). */
export function ClaudeSignIn({ instanceId, base, onSignedIn, label }: {
  instanceId: string;
  /** The start button's words (default "Connect Claude"; "Reconnect
   * Claude" once a sign-in expired, #1533). */
  label?: string;
  /** Another sign-in with the same verbs (start, status, complete, cancel):
   * a person's own subscription on an organization server
   * (`/api/me/engines/<id>/login`). Defaults to the server's own engine. */
  base?: string;
  /** Called after a sign-in succeeds, in place of refreshing the engines. */
  onSignedIn?: () => Promise<unknown> | void;
}) {
  const { refreshInstances, refreshModels } = useStoreCommands();
  const refresh = onSignedIn ?? (async () => {
    await refreshInstances();
    await refreshModels(instanceId);
  });
  return (
    <AccountSignIn data-claude-sign-in="" className="mt-3"
      way={{ base: base ?? `/api/instances/${encodeURIComponent(instanceId)}/auth`, kind: "paste", vendor: "claude" }}
      onSignedIn={refresh} name="Claude" label={label ?? t("engineConnect.connect", { name: "Claude" })} />
  );
}
