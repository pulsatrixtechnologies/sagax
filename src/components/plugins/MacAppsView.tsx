// Connections > This Mac (the catalog's section, the Mac chip and the manage
// page; [M-20261211-003]): the Apple apps of this person's Mac, one row
// each (Messages, Mail, Calendar, Contacts, Reminders, Notes, Photos, Music). Each row opens
// its setup page. Shown only in the desktop app on macOS (macAppsSectionVisible).
import { BookUser, CalendarDays, Images, ListChecks, Mail, MessageSquare, Music, StickyNote, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { MAC_APP_SETUP_IDS, type MacAppSetupId, type MacAppsSetupStatus } from "../../../shared/mac-apps-setup.ts";
import { SectionHead } from "./ConnectAppsView";
import { CARD_BOX, CARD_GRID, CARD_ICON, pluginActionClass } from "./plugins-style";
import { APP_NAME, APP_SUB, ConnectedPill, ConnectedTag } from "./CatalogParts";

/** Icon and tile color of each app (close to the macOS app icons). */
export const MAC_APP_LOOK: Record<MacAppSetupId, { icon: LucideIcon; tile: string }> = {
  messages: { icon: MessageSquare, tile: "#34C759" },
  mail: { icon: Mail, tile: "#1F8BFF" },
  calendar: { icon: CalendarDays, tile: "#FF3B30" },
  contacts: { icon: BookUser, tile: "#8E8E93" },
  reminders: { icon: ListChecks, tile: "#FF9500" },
  notes: { icon: StickyNote, tile: "#E8B500" },
  photos: { icon: Images, tile: "#FF2D55" },
  music: { icon: Music, tile: "#FA243C" },
};

const MAC_APP_NAME_KEYS = {
  messages: "connectApps.mac.messages.rowTitle",
  mail: "connectApps.mac.mail.rowTitle",
  calendar: "connectApps.mac.calendar.rowTitle",
  contacts: "connectApps.mac.contacts.rowTitle",
  reminders: "connectApps.mac.reminders.rowTitle",
  notes: "connectApps.mac.notes.rowTitle",
  photos: "connectApps.mac.photos.rowTitle",
  music: "connectApps.mac.music.rowTitle",
} as const;

export function macAppName(app: MacAppSetupId): string {
  return t(MAC_APP_NAME_KEYS[app]);
}

const MAC_APP_LINE_KEYS = {
  messages: "connectApps.mac.messages.readTitle",
  mail: "connectApps.mac.mail.readTitle",
  calendar: "connectApps.mac.calendar.readTitle",
  contacts: "connectApps.mac.contacts.readTitle",
  reminders: "connectApps.mac.reminders.readTitle",
  notes: "connectApps.mac.notes.readTitle",
  photos: "connectApps.mac.photos.readTitle",
  music: "connectApps.mac.music.readTitle",
} as const;

/** What the app lets a bot do, in a few words: the row's grey line. */
export function macAppLine(app: MacAppSetupId): string {
  return t(MAC_APP_LINE_KEYS[app]);
}

/** The app's tile: its glyph on its colour (close to the macOS icon). */
export function MacAppTile({ app, className = CARD_ICON }: { app: MacAppSetupId; className?: string }) {
  const look = MAC_APP_LOOK[app];
  const Icon = look.icon;
  return (
    <span className={cn("flex shrink-0 items-center justify-center text-white", className)} style={{ background: look.tile }} aria-hidden="true">
      <Icon size={20} />
    </span>
  );
}

/** This Mac ([M-20261211-003], the reference's section): one row per Apple
 * app with what it does; at the right "✓ Connected" (the catalog) or the
 * green "Connected" (the manage page) when it is on, else "Open settings",
 * which opens its setup page. A row opens that page too. The Mac chip adds
 * the line that leads to the other devices. */
export function MacAppsInstalledSection({
  status,
  onOpen,
  variant = "catalog",
  onDevices,
}: {
  status: MacAppsSetupStatus | null;
  onOpen: (app: MacAppSetupId) => void;
  variant?: "catalog" | "manage";
  /** the Mac chip's footer: "Your other devices are in Settings › Permissions › Manage devices" */
  onDevices?: () => void;
}) {
  return (
    <section className="mt-9 first:mt-0" data-plugins-mac={variant}>
      <SectionHead title={t("connectApps.mac.section")} />
      <ul className={CARD_GRID}>
        {MAC_APP_SETUP_IDS.map((app) => {
          const enabled = status?.apps.find((row) => row.id === app)?.enabled === true;
          const name = macAppName(app);
          return (
            <li key={app} className={CARD_BOX} data-item-row="" data-mac-app-row={app}>
              <button
                type="button"
                data-mac-app={app}
                data-mac-app-enabled={enabled ? "true" : "false"}
                onClick={() => onOpen(app)}
                aria-label={t("connectApps.openAria", { name })}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left"
              >
                <MacAppTile app={app} />
                <span className="min-w-0 flex-1">
                  <span className={APP_NAME}>{name}</span>
                  <span className={APP_SUB}>{macAppLine(app)}</span>
                </span>
              </button>
              {enabled ? (variant === "manage" ? <ConnectedPill /> : <ConnectedTag />) : (
                <button type="button" data-mac-app-settings={app} onClick={() => onOpen(app)} className={pluginActionClass()}>
                  {t("connectApps.mac.openSettings")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {onDevices && (
        <p className="mt-6 text-[13px] leading-5 text-ink-secondary" data-mac-other-devices="">
          {t("connectApps.mac.otherDevices")}{" "}
          <button type="button" onClick={onDevices} className="text-ink-secondary underline-offset-2 hover:text-ink hover:underline" data-mac-manage-devices="">
            {t("connectApps.mac.manageDevices")}
          </button>
        </p>
      )}
    </section>
  );
}
