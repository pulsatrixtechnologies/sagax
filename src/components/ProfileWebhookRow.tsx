import { type ReactNode } from "react";
import { Settings2, Webhook } from "lucide-react";

import { t } from "@/lib/i18n";
import { PageMenuItem, RowMenu } from "./content-page";
import { CardRow } from "./profile-card";

export interface WebhookRowExpansion {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ProfileWebhookRow({ id, name, label, status, toggle, details, items, expansion }: {
  id: string;
  name: string;
  label: string;
  status: ReactNode;
  toggle: ReactNode;
  details: ReactNode;
  items: (close: () => void, reveal: () => void) => ReactNode;
  expansion: WebhookRowExpansion;
}) {
  const { open, onOpenChange } = expansion;
  return <li data-trigger-row={id}>
    <CardRow rowId={id} icon={<Webhook />} label={label} state={status} expanded={open} onOpen={() => onOpenChange(!open)}
      action={<div className="flex shrink-0 items-center gap-2">
        {toggle}
        <RowMenu kind="trigger" menu={{ name, items: (close) => <>
          <PageMenuItem icon={Settings2} onClick={() => { close(); onOpenChange(!open); }}>{t("triggers.advanced")}</PageMenuItem>
          {items(close, () => onOpenChange(true))}
        </> }} />
      </div>}>{open && details}</CardRow>
  </li>;
}
