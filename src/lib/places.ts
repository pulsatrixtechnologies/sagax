// The places registry (interface presets, lot D1 of M-20261217-036, #8300):
// each place of the app once, with its icon, its Sagax name, what it opens
// and when it shows. Everything that lists places reads it: a layout's own
// list (Claude's column, lot D3a; the Dots rail and list, lot D5a), the More
// menu under that list, and the account menu's own rows (My profile, Get
// Sagax on mobile, My apps, D-20261207-013). A layout shows each place once:
// in its list, else in its More menu or the account menu. A layout without a
// list of its own (Sagax, Grok Bot) keeps today's places where
// they are, and its account menu is unchanged.
//
// Projects and the library belong to Claude's column alone (#10941): the host
// says whether Projects is on, and the library is My apps' page, with its tabs.
import { AppWindow, Brain, CalendarClock, Clock, GalleryVerticalEnd, LibraryBig, Network, Plug, Plus, Search, Smartphone, Trophy, UserRound, type LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import { AppsGridIcon } from "@/components/AppsGridIcon";
import type { LocaleKey } from "@/locales";
import type { Action, AppState } from "@/state/store";
import type { InterfaceLayout } from "./interface-layout";
import { orderedOf } from "./ui-layout/ordered-of";
import type { ZoneLayout } from "./ui-layout/types";

export const PLACE_IDS = ["new", "search", "projects", "library", "team-map", "pages", "routines", "capabilities", "memory", "achievements", "my-profile", "mobile"] as const;
export type PlaceId = (typeof PLACE_IDS)[number];

export type PlaceIcon = LucideIcon | ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;

/** What is on screen, to light the place that shows it. */
export interface PlaceView {
  activeView: AppState["activeView"];
  ownProfile: boolean;
}

/** Where the app runs, for the places that show only somewhere. */
export interface PlaceContext {
  /** The public link to Sagax on mobile (src/lib/account-menu.ts); none yet. */
  mobileUrl: string | null;
  /** Projects is on (src/lib/project-view.ts); only Claude's column asks. */
  projects?: boolean;
}

/** How a host opens a place: the store, the shell's New and its palette, a link. */
export interface PlaceHandlers {
  dispatch(action: Action): void;
  compose(): void;
  palette(): void;
  link(url: string): void;
  }

export interface Place {
  id: PlaceId;
  label: LocaleKey;
  icon: PlaceIcon;
  /** A store action, the shell's New (write to a bot or a room), its palette (⌘K), or the mobile link. */
  open: Action | "compose" | "palette" | "mobile";
  /** Another name and glyph in one left column (Claude's, #10941). */
  as?: Partial<Record<InterfaceLayout["left"], { label: LocaleKey; icon: PlaceIcon }>>;
  /** Drawn by one left column only, never offered by another layout. */
  only?: InterfaceLayout["left"];
  /** Under another name in this left column: its library is My apps' page. */
  except?: InterfaceLayout["left"];
  active?: (view: PlaceView) => boolean;
  /** The guided tour's anchor on the place's row. */
  tourId?: string;
  shown?: (ctx: PlaceContext) => boolean;
}

const onView = (view: AppState["activeView"]) => (now: PlaceView) => now.activeView === view;

export const PLACES: Readonly<Record<PlaceId, Place>> = {
  new: { id: "new", label: "sidebar.new", icon: Plus, open: "compose" },
  search: { id: "search", label: "sidebar.search", icon: Search, open: "palette" },
  projects: { id: "projects", label: "projects.title", icon: GalleryVerticalEnd, open: { type: "showProjects" }, active: onView("projects"), only: "places", shown: (ctx) => ctx.projects === true },
  library: { id: "library", label: "botPanel.tab.library", icon: LibraryBig, open: { type: "showPublishedPages" }, active: onView("pages"), only: "places" },
  "team-map": { id: "team-map", label: "sidebar.nav.teamMap", icon: Network, open: { type: "showTeamMap" }, active: onView("team-map") },
  pages: { id: "pages", label: "settings.section.pages", icon: AppWindow, open: { type: "showPublishedPages" }, active: onView("pages"), except: "places" },
  routines: { id: "routines", label: "routines.title", icon: CalendarClock, open: { type: "showRoutines" }, active: onView("routines"), as: { places: { label: "sidebar.places.scheduled", icon: Clock } } },
  capabilities: { id: "capabilities", label: "capabilities.panel.title", icon: AppsGridIcon, open: { type: "togglePlugins", open: true }, active: onView("apps"), as: { places: { label: "sidebar.places.plugins", icon: Plug } } },
  memory: { id: "memory", label: "sidebar.nav.memory", icon: Brain, open: { type: "toggleMemoryManager", open: true }, active: onView("memory") },
  achievements: { id: "achievements", label: "achievements.menu", icon: Trophy, open: { type: "showAchievements" }, active: onView("achievements") },
  "my-profile": { id: "my-profile", label: "myProfile.title", icon: UserRound, open: { type: "showProfile" }, active: (now) => now.ownProfile, tourId: "nav-automations" },
  mobile: { id: "mobile", label: "sidebar.account.mobile", icon: Smartphone, open: "mobile", shown: (ctx) => ctx.mobileUrl !== null },
};

/** The account menu's own rows, in its order (D-20261207-013). */
export const ACCOUNT_PLACES = ["my-profile", "mobile", "pages"] as const satisfies readonly PlaceId[];

/** The places each left column lists, in their default order; the Customize
 * zone `places` keeps the person's order and what they hid. */
const LISTS: Readonly<Record<InterfaceLayout["left"], readonly PlaceId[]>> = {
  bots: [],
  places: ["new", "search", "projects", "library", "routines", "capabilities"],
  rail: ["new", "search", "pages", "routines", "capabilities"],
};

/** Every place a list can draw: the components of the `places` zone. */
export const LISTED_PLACE_IDS = PLACE_IDS.filter((id) => Object.values(LISTS).some((list) => list.includes(id)));

export interface PlacesLaidOut {
  list: Place[];
  more: Place[];
  account: Place[];
}

/** Where a layout shows each place: its list (the person's order, less what
 * they hid), the More menu (every other place, the hidden ones included) and
 * the account menu (its own rows the list does not show). */
export function layOutPlaces(left: InterfaceLayout["left"], zone: ZoneLayout, ctx: PlaceContext): PlacesLaidOut {
  const shown = (id: PlaceId) => (PLACES[id].only ?? left) === left && PLACES[id].except !== left && (PLACES[id].shown?.(ctx) ?? true);
  const list = (orderedOf(zone, LISTS[left]) as PlaceId[]).filter(shown);
  const account = ACCOUNT_PLACES.filter((id) => shown(id) && !list.includes(id));
  const more = LISTS[left].length === 0 ? [] : PLACE_IDS.filter((id) => shown(id) && !list.includes(id) && !(account as PlaceId[]).includes(id));
  const places = (ids: readonly PlaceId[]) => ids.map((id) => ({ ...PLACES[id], ...PLACES[id].as?.[left] }));
  return { list: places(list), more: places(more), account: places(account) };
}

export function openPlace(place: Place, handlers: PlaceHandlers, ctx: PlaceContext): void {
  if (place.open === "compose") handlers.compose();
  else if (place.open === "palette") handlers.palette();
  else if (place.open === "mobile") { if (ctx.mobileUrl) handlers.link(ctx.mobileUrl); }
  else handlers.dispatch(place.open);
}
