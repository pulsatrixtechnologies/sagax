// A record card that did not read: its icon and its one sentence, the
// product named when it is known (moved out of RecordCard.tsx).
import { CircleAlert, Lock, ShieldAlert, WifiOff } from "lucide-react";
import { t } from "@/lib/i18n";
import type { RecordCardMiss } from "../../shared/record-cards";

export const MISS: Record<RecordCardMiss["state"], { icon: typeof Lock; sentence: string }> = {
  sign_in: { icon: Lock, sentence: "recordCard.state.signIn" },
  no_access: { icon: Lock, sentence: "recordCard.state.noAccess" },
  unknown: { icon: CircleAlert, sentence: "recordCard.state.unknown" },
  not_connected: { icon: WifiOff, sentence: "recordCard.state.notConnected" },
  busy: { icon: CircleAlert, sentence: "recordCard.state.busy" },
  down: { icon: WifiOff, sentence: "recordCard.state.down" },
  unavailable: { icon: CircleAlert, sentence: "recordCard.state.unavailable" },
  org_refused: { icon: ShieldAlert, sentence: "recordCard.state.orgRefused" },
};

/** The sentence of a state, with the product named when it is known. */
export function missSentence(miss: RecordCardMiss, product: { name: string } | undefined): string {
  const name = product?.name ?? t("recordCard.productFallback");
  // the vendor refused this read to the person's account: their key works, only this read fails
  if (miss.state === "no_access" && miss.by === "vendor") return t("recordCard.state.vendorRefused", { product: name });
  return t(MISS[miss.state].sentence as Parameters<typeof t>[0], { product: name });
}
