# Composer modes: Auto, Fast, Expert, Heavy, Custom, Effort (#4900, #5088, #5408)

## The chat bar of the desktop app (owner 2026-11-25, #5372)

M-20261125-070 to M-20261125-076, M-20261125-084. The iPad desktop shell
takes the same chat bar mode menu (#5529). The iPhone and the console's
chat keep the menu described further down until their own lots.

Build stopped everywhere (owner 2026-11-26, D-20261126-005, #5398): it is no
mode of Sagax. The server never picks it (Auto included), answers no `build`
in `modes`, and stores it nowhere; the iPhone and iPad menus no longer offer
it. A bot or a conversation still stored on Build loads as Auto (the mode is
dropped, the model kept), and an app that still sends `mode: "build"` gets
Auto without an error (`RETIRED_MODEL_MODE`, `shared/model-mode.ts`).

```
( + )  Message <bot>            [ * Expert · High ^ ]  ( o )  ( mic v )
```

- The message box holds the +, the field, the model chip and one voice
  button, the chip just before the voice button (owner 2026-11-26,
  M-20261126-104, #5408; `Composer.tsx-parts/ComposerActionBar.tsx`). The
  context's ring and the plan's (below) sit after the chip.
- The chip reads the icon of the mode, the mode, then the effort ("Expert ·
  High"), or the model the person picked by hand (Custom's icon). Its menu,
  280 px wide (M-20261126-104, M-20261126-103): Auto, Fast, Expert,
  Heavy, Custom, then Effort; no "All models" row, no footer. See "The mode
  menu" below. A star on a model adds or removes a favorite
  (`src/lib/model-favorites.ts`).
- Build is no row of the chat bar, and no mode at all (D-20261126-005, above).
  `shared/mode-menu.ts` is unchanged and still names it (the console's copy is
  byte-identical); Sagax's own list is `MODEL_MODES` (`shared/model-mode.ts`),
  which the desktop draws as `CHAT_BAR_MODES` (`src/lib/model-mode.ts`).
- The context and the plan's limits (`src/components/ComposerMeter.tsx`, its
  pieces in `src/components/composer-meter/`; rules `src/lib/composer-meter.ts`;
  #10385, M-20261223-023, M-20261223-082) are two elements of the bar, in place
  of the usage pill (#5406) and of the limit dot before it. The layout says how
  they are drawn (`composer.meter`, `src/lib/interface-layout.ts`):
  - `two` (Inspired by Claude): the context's ring under the box beside the
    model, the plan's ring in a square at the start of the box, each with its
    panel ("Context", "Plan usage limits"). Red from 90%.
  - `one` (the others): one ring and one panel, "This conversation" then the
    plan, while the two stand side by side. The ring shows the conversation,
    or the plan once it presses more, and says so in words from 75% where the
    box has room ("Conversation almost full", "Weekly 91%", "Back Sat 9 PM").
    Moved apart, each has its own ring and panel.
  The figure, the ring and the bar share one tone: quiet, amber from 75%, red
  once full or refused. A panel opens over the message box, never on it.
- The context's panel: the share, the tokens, one bar cut into parts, each
  estimated from the sizes the server measured ("≈", to the unit), the free
  space, the MCP servers of the last turn, when the conversation was last
  compacted (the person's receipt, or `lastAutoCompactedAt`, the later), the
  bot's auto-compact point (`compactAt`; "Auto" follows the server, and says
  where it folds from `usage.context.compactAt`) and Compact now. What the
  server does not send is absent: no part without sizes, no date, no figure
  for "Auto".
- The plan's list is every account that can serve the bot, in one list
  [M-20261130-015]: the provider, the plan, the account, its star, its session
  and its week each with its reset, its state (serves this conversation,
  available, limit reached with its return, no limit), and "2 of 3 accounts
  available" over them. An account whose figures are not there is listed all
  the same, with the reason (being read, not read, none given) and no figure
  in their place (`reading` of `UsageAccount`, `accountWords`,
  `src/lib/usage-pill.ts`). An empty list says which of three things it is:
  the limits are being read, they could not be read (with "Try again"), or
  this engine reports none. When only who else can serve could not be read, the
  list says that. The ring stands for the account that serves the
  conversation, never a mean of several nor another account; while that one
  refuses work and another is free, the plan's ring is full and amber (one ring
  keeps showing the conversation, which nothing stops), and its tip and the
  panel say who takes over. Which one is the server's pick (the person's account
  strategy, the bot's backups, the organization's default), sent as `takeover`
  (below): that account is named ("... takes over"). With no `takeover`, or
  one that names the serving account or one that refuses work, they say
  "Another account takes over", without a name: nothing is guessed. Who can serve is
  the usage-limit takeover's pool (`serves` of GET `/api/bots/<id>/auto-model`,
  `limitServingPool` in `server/usage/limit-failover.ts`; with
  `SAGAX_LIMIT_FAILOVER=0` a model chosen by hand is served by its own engine
  alone, and a sign-in refusal on it shows the reconnect line instead of moving
  to another account (D-20261206-037); Auto keeps its pool), whether an account
  refuses work is the limit report's `blocked` (GET `/api/limit-resets`: a full
  window that Claude's Extra Usage still serves is not blocked, a refusal's
  hold is), and the windows come from the plan report; an older server names no
  pool and the serving provider's accounts answer. The pool is read when the
  chat bar mounts and again when a panel opens, the last answer kept on screen
  meanwhile and when a read fails (`useAutoModelStatus`'s `open`); until a
  first answer, nothing is called blocked. With no plan window for the engine
  the plan draws from the engine's own limit once it is near, with its line.
  The figures are read when a panel opens and every minute while it is open.
- The actions: "Try again now" while the serving engine is held; "Resume
  automatically", "Switch engine" once every account is blocked; "See all"
  opens Settings > Usage. They are in reach in every layout, whichever of the
  two is hidden or off: with no plan ring, the plan comes back in the panel of
  the context's ring while it stops the work, and that ring shows the stop
  (`planStops`, `MeterScope`). Both hidden in the Customize mode, as a hidden
  pill, stay hidden.
- Where they stand (`src/lib/composer-meter-seats.ts`): "context" and "usage"
  (the plan) are two ids of the message bar's zone, moved and hidden by the
  Customize mode and by Settings > Appearance > Message bar buttons. Each
  layout seats them when it draws the saved order, which stays as it was:
  `editMessageBar` is the one way both places (and the appearance presets)
  change it. What the person sees of a ring they did not touch does not change,
  in any layout: another button moved or hidden is saved alone, and no place
  is written for the two. One order serves the layouts with one ring and the
  one with two, so where the new order would read differently, the zone notes
  what was seen beside it (`ringPins`): the plan at the start of the box
  (`planStart`), the context with the model (`contextUnder`), the two drawn as
  one ring (`joined`). Until the person moves or hides it, the context has a
  seat of its own in each kind of layout, before the plan with one ring and
  beside the model with two: when a move of the plan must keep the first, it is
  written in the order and `contextByModel` notes that the second still holds.
  A note goes once the order says it again, with a reset, or with a move of
  that ring. Moving one of the two writes where they then stand and leaves the
  other where each layout showed it. Only in a layout with one ring, where the
  two share a place, can the gesture reach the other: it may part them or join
  them into one ring, the other keeping its seat; and with the plan above or
  under the box, the context goes there with it while they are one ring, and
  comes back once they are not. A bench holds this on the real message box,
  sequence after sequence (`src/components/ComposerMeter.places.dom.test.ts`;
  `METER_DRAW=1/1` runs its long draw). An app from before the context had a
  place drops it from the bar as it saves: the bar it kept is marked
  (`contextKept`), so the merge puts it back (`shared/ui-layout.ts`). A layout
  saved for the pill, which held both, keeps its meaning: hidden, both are; moved, the ring is where the pill was;
  above or under the box, it stays there. Settings > Appearance > Conversation
  keeps its two switches (`src/lib/usage-pill-preferences.ts`): the plan's
  limits (`sagax.usagePillInBar.v1`, on) and the context
  (`sagax.contextIndicator.v1`, on). With the plan off it still comes back
  while the serving engine is held or every account is at its limit; with the
  context off the plan's panel keeps Compact now, and its ring comes back
  at 80%.
- The sum of every account (`src/lib/usage-pill.ts`, `usagePill`,
  `accountsUsage`) stays what a place that names no bot says: the account
  menu's Usage row ("wk 44%") and the menu bar. Each window's sum is the mean of
  the accounts that have it; a blocked account counts as full; an account with
  no 5-hour limit (Codex) is out of that window's sum; an engine with no window
  is in no sum; the plan's size is not weighed. The account menu's Usage opens
  the dense table of D-20261208-033 (`src/components/UsageAccountsDetail.tsx`):
  one row per account, one column per session duration, then Week, then Other.
  The panel's list and that table share the accounts, their order and their
  words (`usageDetailLayout`, `accountWords`); only the drawing differs.
  The conversation's header shows no token figure any more.
- Captures of the app in every layout and state:
  `docs/screenshots/composer-meter-10385/README.md`.
- The voice button (`src/components/ComposerVoiceButton.tsx`,
  `src/lib/composer-voice.ts`): the mic for dictation or the waves for the
  voice conversation; a click does the mode the person used last
  (D-20261126-006, #5399): a dictation (the mic, a hold, its shortcut) or a
  voice conversation they start in a bot's chat is the next click's mode
  (`noteVoiceModeUsed`). Its arrow opens a menu that reaches the other one,
  then the microphone with its live level and the dictation's language. The
  mode and the language are the person's preferences
  (`sagax.composerVoiceMode.v1`, `sagax.dictationLanguage.v1`), so they follow
  the person. Dictation is the mode before any use (an agent's choice), and a
  dictation in a group, where no conversation can start, changes nothing kept.
- Settings > Providers > Models > Modes (`settings/ModesSettings.tsx`): the
  person chooses the model and the reasoning of Fast and Expert, and Heavy's
  experts; favorites first; one button puts the defaults back. Per person, no
  admin (`modeModels` of GET/PUT `/api/me/models`, `shared/mode-models.ts`).
  `pickModeModel` reads it: the chosen model leads and what the mode resolves
  by itself follows in the chain; a choice that cannot run now leaves the
  mode on what it resolves by itself; Heavy keeps its leader and seats the
  chosen experts. With nothing set every mode runs as before. Auto has no
  setting.

Tests: `src/components/ComposerMeter.dom.test.ts`, `src/lib/composer-meter.test.ts`,
`src/lib/composer-meter-seats.test.ts`,
`src/lib/usage-pill.test.ts`, `src/lib/usage-pill-preferences.test.ts`,
`src/components/ComposerVoiceButton.dom.test.ts`, `src/lib/composer-voice.test.ts`,
`src/components/settings/ModesSettings.dom.test.ts`,
`server/models/model-mode.person.test.ts`, `server/routes/model-switches.test.ts`,
`src/components/SidebarProfileMenu.usage-rows.dom.test.ts`,
`src/components/Composer.tsx-parts/ComposerUnderRow.dom.test.ts`.

## The mode menu

The chat bar's model button opens the mode menu. On the desktop (owner
2026-11-26, M-20261126-104, M-20261126-103, #5408) it is 280 px wide (the
mockup says "about 240 px"; 280 is an agent's choice so a model's name reads
whole on Custom's row):

```
Auto / Fast / Expert / Heavy
Custom           <model>  ›   (favorites, providers › account › model, Manage models)
──────────
Effort           <level>  ›   (the levels of the model in use)
```

The modes and their order are one definition shared with the Perspicax
console, `shared/mode-menu.ts`, which imports nothing; the console keeps a
byte-identical copy (`console/src/lib/mode-menu.ts`) pinned by its hash, and
each side runs the same cases. The file is unchanged: the console keeps its rows (Reasoning, All models)
until its own lot; Custom and Effort are the desktop's, the iPad's and the
iPhone's (`src/components/ModeMenu.tsx`, `ios/App/Desktop/DesktopModelMenu.swift`,
`ios/App/Features/Chat/ModelMenuSheet.swift`, #5610).

The button reads the mode's name ("Expert ⌄"), or the model the person picked
by hand. A hovered or focused mode opens a small tooltip beside the
menu: what the mode does, then which model backs it ("Quick responses · Grok
4.7", "Thinks hard · Grok 4.7", "Team of Experts · GPT-6 Astra, Claude Opus
5.5"). Auto never names a model: it reads each request.

Sagax maps every mode, on every turn, to the best models the person can use:
their connected providers and accounts, and their local models.

**Custom** and **Effort** open cascading submenus (owner 2026-11-25,
M-20261125-035, D-20261125-011, D-20261125-012, #5338): the menu stays on
screen and each level opens beside the row that opened it, so the whole path
reads at once (menu, list, accounts, models). Nothing replaces the menu
and there is no back row. A click, a rest of the pointer or the right arrow
opens a level; Escape or the left arrow closes the deepest one and the focus
returns to the row that opened it. The first level picks the side for the
whole path (the left when the right cannot hold it and the left has more
room) and the next levels keep going that way; in a window too narrow for
the path a level stops at the window's margin, over a part of the one before
it. One shell draws a level (`src/components/ModeMenuLevel.tsx`), placed by
the menu family's submenu positioner (`submenuPlace`). On iPhone and iPad the
path is the system's nested menus (see `ios/App/Features/Chat`).

**Effort** is the one name everywhere: it replaces "Reasoning" in the menu, in
the model panel's other places and in the short menu a working bot opens
elsewhere. Its row shows the level in use and opens, beside the menu, one
explaining sentence and the levels the model in use takes
(`modelEffortLevels`, so they follow the model), "Recommended" beside the
model's own level, an info mark on Max (and on Ultracode). Under a mode that
sets its own level (Fast, Expert, Heavy) the row is greyed and shows the level
the mode imposes. A model that takes no level has no row. The row never reads
"Auto".

Under Auto, the person's choice always holds (owner, D-20261126-017). Any
Effort level she clicks, even the "Recommended" one, is sent and the selection
keeps it. The server runs each of her own turns under Auto at that level,
whatever model and engine Auto takes for the turn (a continuation, and the
lead of a turn Auto hands to Heavy, included), wherever that engine takes the
level (`server/index-leaves/autoPickForTurn.ts`). Work handed out (a routine
or another automation, a peer bot's question or hop, a goal run's step, a room
hand-off) does not keep it: such work takes the level only when it runs on the
bot's own engine (`server/models/model-auto.ts`).
Heavy's experts do not keep it either: they run at their own level
(`server/index-leaves/runHeavyTeam.ts`). Until she clicks one, the Effort
row shows no value and no level is checked: Auto decides turn by turn.
Clicking the checked level again hands it back to Auto. The levels listed are
the model's alone: no "Auto" and no "Default" row (the shared rule keeps
"Auto" for the console).

Off the modes (a model picked by hand, Custom), with no level chosen the row
shows the model's own level, and picking that level sends none. Fast, Expert
and Heavy set their own level every turn. While the bot works the chat bar still opens this menu, its modes
and models locked and its Effort row open: a level chosen mid-turn applies
from the next turn. There is no Effort window of its own in the chat bar.

**Custom** is the person's own model. Its row names the model picked by hand
(the one the selection keeps under a mode too), is checked while that model
runs, and opens the model list. No name is cut short: the model's name takes
all the room "Custom" leaves, the check and the chevron after it; a name
longer than that is cut in its middle, its start and its end kept, the whole
name in the tooltip. The list is as wide as the menu, each option with an
icon before it: a thread's "Use <bot>'s model" row first (its sentence whole,
the model it means on a line under it), the starred favorites under
"Favorites" (an outline star; one click picks an available model; a favorite
that names its account says it on a line of its own under its name), then
"All models", a cascade of three levels, each beside the one before: the
provider (its mark), then the account, then the model. A provider with a
single account goes straight to its models. A listed model, including a
favorite, is dimmed when its account cannot respond. An account or provider
dims when every model in that branch is unavailable. The tooltip gives the
reason, and the branch can still open. Models turned off stay out of the
list. A hold opens the menu when the person tries to send. "Local" is a
provider: the models of this computer and of
the local servers, each server (or the person who shares it) where an account
would be. A model two accounts offer is listed under each, and the copy under
an account the menu does not lead with forces that account (as the Account
line does). The star of a model still adds or removes a favorite, synced
across the person's devices. "Manage models" (a gear) is the foot of this
list. The menu has no footer: the lines that exist only for a model picked by
hand (Account, Runs with, Fast, Context size) sit over Manage models, in the
same list (one component, `src/components/ModelPanel.tsx` with `modes`).
Auto's "Optimize for" is no row of the mode menu (owner, D-20261124-002); it
is set where it already was, under Auto in the Manage models window and in a
bot's Model cell (Settings, Providers, Models and context size). The menu no
longer counts the models turned off: turning one back on is done in Manage
models. The other places the model menu opens (the bot's Model row, the
wizard, team settings) keep the panel's own short view, footer included.

### The light model menu (M-20261216-012, lot L4b, mockup E5 A, D-20261216-038)

With its personal switch on (`sagax.lightModelMenu.v1`, off by default;
nothing changes while off), the chip opens one level, `LightModelMenu.tsx`:

```
Auto / Fast / Expert / Heavy
──────────
★ <favorite>        <provider>   (five at most, then the model in use)
All models       ›   (the cascade the day's menu opens, unchanged)
──────────
Effort              <default>
[Low] [Medium] [High] [X-High] [Max]
```

Every choice closes the menu: two clicks from the closed chip to a mode, a
favorite or an effort level sent. The effort bar is the one rule of
`src/lib/effort-pick.ts`; a mode that imposes its level draws a line of text,
never greyed buttons; a model with no levels draws no bar. Favorites come
from the one `sections` list, "Local" a provider like the others
(M-20261130-015, guard in `src/components/LightModelMenu.dom.test.ts`).
The tests: `src/components/LightModelMenu.dom.test.ts`.

## The rules (server/models/model-mode.ts)

The ranking is Auto's (`TIER_TABLE` per family, the catalogue's facts,
`ENGINE_ORDER`); a mode adds the best model of each provider and a ranking of
providers against each other.

- A provider is a vendor. Two sign-ins of one vendor are one provider; an engine
  that serves several vendors (pi, OpenCode) counts once per vendor.
- Providers are ranked by what the catalogue says their best model costs, then
  how new it is, then the engine order. Everything the catalogue ranks comes
  before a local or server row, which ranks by its own size (read from its name:
  `122B-A10B` is 122 billion parameters, 10 active).
- **Fast**: the person's own fast model when they set one, else the quickest good
  model (the cheapest of the fast tier). Effort low.
- **Expert**: the strongest model of the strongest provider. Effort high.
- **Heavy**: Expert's model leads. The team's seats are each account's best
  model, strongest first, then each one's second (at most eight,
  `HEAVY_MAX_EXPERTS`); with fewer seats than experts they share them.
- A mode with no usable model is not shown. A mode with nothing to run falls back
  on Auto.

## Where it lives

- `ModelSelection.mode` (`fast | expert | heavy`) rides `auto: true`, so
  routines, hand-offs, recovery and call turns keep treating it as Auto.
  Absent means plain Auto; a pinned model has none. `checkedModelSelection`
  validates it; the bot or the thread stores it like a model choice
  (`switchTaskModel`), so it survives a restart. A stored value that is no
  mode is dropped on load: the bot keeps its model and Auto.
- A mode's pick goes through the person's account strategy (#5031): among
  their accounts of the picked provider, the strategy says which one runs it.
- `autoPickForTurn` picks for a typed turn and a call turn alike. A call turn
  keeps the rule of #4888: a bot pinned to a model runs on it; a person who chose
  a mode or Auto has asked Sagax to choose among their engines. Work a bot hands
  out (a peer hop, a routine) stays Auto's.
- `GET /api/bots/:id/auto-model` also answers `modes`: what each mode runs for this
  person now (the menu's tooltips).
- `sameModelSelection` now compares Auto and the mode: a thread pinned to the
  model an Auto bot falls back on is its own pin, not the bot's selection.
- Google's "-pro" ids are no longer taken for variants (Pro is Google's strongest
  model; Auto had no top model for Google whenever Flash was listed).

Tests: `server/models/model-mode.test.ts` (one provider, several, only local, the
Heavy team), `server/models/model-mode-persistence.test.ts` (a new `Store` reads the
mode back), `server/index-leaves/autoPickForTurn.mode.test.ts`,
`server/model-mode.e2e.test.ts`, `server/models/model-mode-load.test.ts`,
`src/components/ModeMenu.dom.test.ts`, `src/components/ModelPanel.modes.test.ts`,
`src/components/ModelPicker.interaction.test.ts`. Captures:
`scripts/capture/mode-menu.mjs`.

On iPhone and iPad, `ModelMenuSheet.swift` and `DesktopModelMenu.swift` use
the same `ComposerModes` selection, reasoning and navigation rules: modes,
then Custom (favorites, providers, Manage models) and Effort as nested menus
(#5610 / #5580). The server preview is scoped to the open thread. Custom
preserves the bot model and favorites above the runnable providers; its
Manage models opens the Models page (`DesktopBotModelsPage`) on both, and
is offered by the chat's own menu alone, as on the desktop: the sheet opened
from the Models table or a bot's profile leaves it out (`manages`). The
Effort row's value and its hand-back rule are `ComposerModes.Reasoning`'s
`trailing` and `picking`, read by both menus; a forced mode's disabled
Effort says why (`model.mode.effort.imposed`). The iPhone draws no chip: as
the desktop at phone width, its + sheet ends with a Model row that names the
mode or the model and opens the sheet (`PlusActions.swift`, D-20261202-012).
That row, the iPad chip and the Custom row name the choice by one rule,
`ComposerModes.composerLabel`: a mode's name and effort, or the model picked
by hand, an engine's default model included.
`ComposerModesTests` covers a selection still on Build reading as Auto, mode
availability and the cascade (#5245, #5398).
The Heavy row (`HeavyTeamRowView.swift`, the state
`HeavyTeamLine.swift`) draws the server's Heavy run (#5089) with the orbit
of #5090 (the desktop's row now divides the bot's mascot instead, see "The
division" below); the engine stays on the server. Tests:
`ComposerModesTests.swift`; capture: `-mascotGallery heavy` in the
simulator (`HeavyTeamGallery.swift`).

## A model at its limit is never a mode's pick (#5403)

Owner's request M-20261126-101. One list feeds the turn's pick and the
menu's preview (`autoPickForTurn`, so `GET /api/bots/:id/auto-model` and its
`modes` say what the turn would run). An account is out of that list while it
cannot serve the person: signed out, no key, engine off or not responding
(`autoEnginesFor`), a refusal Sagax saw, and an account whose 5-hour or weekly
window the person's usage report shows used up with no extra usage left
(`limitFailover.autoExcluded(payer, engines, "report")`, the verdict of
`spentPlanUntil` that the quick pick already read; no second one).

- Each account on its own: a model several accounts serve stays while one of
  them has room, and the person's account strategy picks among those.
- Auto, Fast and Expert take the next available model. Heavy seats only
  available models: with fewer left the team is smaller.
- A provider the organization hid (`orgEngineHidden`, D-20261126-018) is
  never a mode's new choice, even when `autoEnginesFor` still keeps it as
  the bot's own engine for plain Auto. Fast, Expert, Heavy and Auto's own
  Heavy hand-off pick only on engines that are offered now
  (`modeEngines` in `autoPickForTurn`); `ORG_ENGINE_HIDDEN` stays for an
  explicit pick by the person (#5417 / #5351 gap, M-20261129-006).
- Heavy reads that same offer again when one of its seats falls mid-run
  (`createHeavySeatsOpen` in `server/index-leaves/runHeavyTeam.ts`,
  M-20261129-006): a team works for minutes, and the pick's seat list is that
  old. An expert is replaced only by a model this person can be served by now,
  never by an engine the organization hid since, one at its usage limit, one
  off or not answering, or a model the engine stopped listing. It only leaves
  the team, and the refusal only shows on the row, when no seat is left to sit
  on (the row already tells who refused and why, once: never a second copy of
  the error).
- A model the person set for a mode (Settings > Modes) is skipped the same
  way for the turn; the setting is kept and runs again once the limit resets.
- With every account at its limit the turn's pick keeps its list, as before:
  the turn's refusal says when the limit resets. The menu's preview then names
  no model (`modesAtLimit`: every mode's `pick` is null, with
  `limited: { until }`, the first account expected back,
  `limitFailover.limitedUntil`). The modes stay in the menu and each tooltip
  reads "No model you can use right now · resets 3:40 PM", from the texts the
  app already had (`model.cascade.none`, `limits.resets`).
  The preview's own `pick` and its sentence are empty then too
  (`server/routes/bots-mutate-small.ts`), so Auto's chip names no model either.
  The route takes that verdict from the turn's answer (`modes.auto.limited`,
  never a second test): its `chain` is empty and each account is in
  `excluded` with `limit`. Settings > Models, "What Auto would choose now",
  shows no order of choice, only the tooltip's line read from
  `modes.auto.limited` (`limitedLine`), and lists each account under "Left out".
- A report at 100 % is read again by the server, with no app asking: while a
  payer has a live entry from the report (`spentPlans`), that payer's limit
  clock (`LimitResetClock`, the timer that already reads usage every 5 minutes
  while a refusal holds an engine) reads usage too, and the reading is noted
  by the same `notePlanLimits` as an app's (`server/usage/plan-report-watch.ts`).
  An early reset or extra usage bought since brings the account back within
  about 5 minutes on an iPhone alone, in a routine or an unattended bot;
  before, only a desktop app asking for the report did (every 10 minutes).
- Every turn Sagax starts takes its model here, so all of this holds for a
  routine's run (role `worker`, `routineReadinessBot` and the routine's
  `startTurn`), a bot talking to another bot and every started turn
  (`server/turns/start-turn-prepare-validate.ts`), a group room
  (`server/turns/group-member-turn-prepare.ts`) and workers. A continued
  conversation leaves its earlier pick while that account is flagged.
- The desktop reads the preview again each time the menu opens
  (`useAutoModelStatus`, `open`), the last answer staying on screen meanwhile.

Tests: `server/index-leaves/autoPickForTurn.limit.test.ts`,
`server/usage/limit-failover-host.test.ts`, `server/routes/bots-mutate.test.ts`,
`src/lib/auto-model-preview.dom.test.ts`, `server/usage/plan-report-watch.test.ts`,
`src/lib/model-mode.chatbar.test.ts`, `src/components/settings/AutoModelSettings.test.ts`.

## Heavy: a team of read-only experts (#5089)

Owner's request M-20261119-077, answers D-20261119-084 and D-20261119-085:
Heavy works the Grok way. One engine, in the Sagax server, for every client
(`server/index-leaves/runHeavyTeam.ts`, the pure half `server/heavy-team.ts`),
called from `startTurn` before the leader's prompt is built.

- **The team.** The bot is the leader (the turn itself, on Expert's pick). A
  short hidden ask lets it choose how many experts the task needs, 2 to 8
  (D-20261126-023, `HEAVY_MAX_EXPERTS`): the fewest that suffice, 2 for a
  simple question, more only for a big, risky or many-part request; and a
  persona for each (a skeptic, security, cost, the user's advocate, or what
  the task calls for). Its count is held between 2 and 8 (9 reads as 8, 1 as
  2 with a default persona beside it); a reply that does not read gives three
  default personas. The seats, the person's Heavy experts in Settings > Modes
  and a solo server's stored modes keep up to 8 too. The experts of a round
  speak at once: a round lasts as long as its slowest expert (4 minutes at
  most), whatever the team's size; a team of 8 makes 8 calls per round and
  each critique reads the 7 others.
- **Seats.** `heavySeats` (server/models/model-mode.ts) lists the person's own
  accounts, each one's strongest model, then each one's second strongest;
  `assignSeats` gives the experts different accounts first, then different
  models of the same provider. An account at its usage limit is already out
  (#5031, #5403); only this person's accounts are offered. A seat that refuses
  hands its expert to the next one that can still serve them, read at that
  moment (`SeatBench` with `seatsOpen`, M-20261129-006): a model already in the
  team is only taken when no other model is free, so the team keeps its
  distinct models while another one answers, and stays whole when a shared seat
  is all that is left (M-20261123-040).
- **Read-only, held by the server.** Each expert is a hidden thread of the same
  bot, confined before its first turn (`store.confineHeavyExpert`): the
  conversation's tool scope of #4993 keeps only reviewed reads of Sagax's own
  tools and of Perspicax (`expertToolScope`), its turns withhold every host
  tool (no shell, no file write, no fetch: each driver's tested organization
  mode) at the Ask level, and the server refuses each permission request it
  opens, with no card (`createHeavyExpertFence`). Never a prompt hint alone.
- **Rounds.** Round 1: every expert proposes, in parallel. Then cross
  critiques: each one reads the others' latest words, critiques, revises and
  ends with `VERDICT: AGREE` or `VERDICT: DISAGREE: <points>`. The leader stops
  at the first round where every expert still answering agrees, and after
  `HEAVY_MAX_ROUNDS` (5) at most; without agreement it decides and shows the
  points still in dispute beside its plan.
- **Execution.** The leader's prompt carries the team's notes; the bot carries
  the plan out ONCE, in the same turn, with its usual writes and approval
  cards. Nothing is done twice.
- **Auto** (D-20261119-086) takes Heavy on its own for a big or risky request
  (`heavyWorthy`: a long or many-part request, or one about deleting,
  migrating, production, security, money or contracts); the team's row says
  so in one line. The bot's own choice stays Auto.
- **Cost.** No banner. What the experts and the plan spent is carried onto the
  leader's turn (`heavyUsage`), so Heavy's cost reads in that turn's usage;
  the month's ledger holds each expert's own turns.
- **The row.** One activity row of the conversation (`shared/heavy-team.ts`)
  keeps the whole run: the experts, their personas and seats, every round,
  who speaks, each verdict, the outcome and the disagreements.
- **The division** (owner 2026-11-26, M-20261126-116, M-20261126-119 to
  M-20261126-122; `src/components/HeavyDivision.tsx`, the motion
  `src/lib/heavy-division.ts`, drawn by `HeavyTeamRow.tsx`). Desktop only.
  The row's small avatars (22 px) are the run itself: while the leader picks
  its team the row shows the bot's own mascot; when the team is known the
  mascot divides in place into one cell per expert. A cell loses its eyes;
  the bot's own silhouette elongates, pinches in the middle and lets go
  (one membrane until it breaks: a blur then a threshold on its alpha, on
  the silhouette itself, in SVG); each daughter gets its eyes back, and the
  experts close up into the pile, each cut out of its neighbour by a ring of
  the page's colour. Any number the run announces is drawn; several cells
  divide at once when many are needed (1, 2, 4, 8). One speed, the
  mock-up's (`DIVISION_SPEED`). The drawing is as wide as its cells, so the
  header stays against the pile.
  - Every expert is the conversation's bot, duplicated (owner 2026-11-27,
    M-20261127-178, M-20261126-119, #5487): the same character, shape, skin,
    colours or picture as the chat's header, drawn by the same component
    (`ExpertAvatar` in `HeavyTeamRow.tsx`: `BotAvatar` with the bot
    unchanged; on the phone `ExpertAvatarView` in `HeavyTeamRowView.swift`:
    `ChatAvatarView` with the conversation unchanged), once per expert, in
    the row's pile and in the Thoughts panel. Never a colour per expert, an
    owl or a generic shape. The chat gives the bot to every row of the
    conversation (the earlier topics' too) and to the panel
    (`HeavyLeaderContext` on the desktop; the row's `chat` on the phone); a
    room gives the bot that ran the run.
  - The cell is the bot's own shape for the whole division: its
    open-bot-avatar body (the baked still every other avatar of the bot
    draws, or its own drawing read once per content), its colour, its eyes
    where the bot has them; every cell keeps that shape and that colour.
    The look's rules are written once (`shape-look.ts`), and ShapeMascot
    reads them there too (#5426, held together by `shape-look.test.ts`).
  - A Fluffy or Glass bot wears its material in its cells: the bot's one
    still, painted once per look by the engine on the WebGL2 context the
    material already shares across the page (`shape-material-still.ts`), so
    no context is added per row. While the cells divide the membrane is flat
    in the bot's colour with the mock-up's simple volume, and where the page
    cannot paint the material (no WebGL2) the cells stay flat with that
    volume. A Flat bot's cells are flat, as its avatars are. A skin's layers
    (gold, neon...) are not carried into the dividing cells; the pile after
    them is the bot's own avatar, skin included.
  - An expert that fails mid-run stays marked: its cell (or its avatar in
    the pile) is dimmed, as the orbit dimmed it, and its line in the preview
    reads "Did not finish · ..." in the tertiary ink.
  - While its leader picks the team the row shows the bot itself, then its
    mascot divides (its own shape, or a round in its colour for a character
    such as the owl or Shiba, or its own picture, D-20261126-037), and once
    the pile has closed up each cell becomes the bot's own avatar again,
    stacked as the pile is, the division fading out over them. The pile is
    alive while the run goes (the one speaking at work, as the orbit drew
    them) and still after; a run read back from history is that pile at
    once.
  - A run that is over, or read back from history, is drawn finished and
    never replayed; so is a row that first shows once the experts are past
    their first round or the leader writes; a division shown to its end is
    not played again when its row comes back. Under reduced motion (the
    device's, the app's, the mascot's own Motion setting, followed while the
    run goes) every step lands at once.
  - The clock stops when the row leaves the screen, when the window is
    hidden and once nothing moves (a finished row asks for no frame and has
    no filter). While the cells divide they breathe at 30 frames a second;
    once the pile has closed up the division leaves the row (after its 600 ms
    fade) and the pile is the bot's own small avatars, which live as that
    avatar does. Measured by `scripts/capture/heavy-division.mjs --measure`
    (the division, then the pile).
  - It replaces the orbit of #5090 on the desktop (D-20261126-022): the
    phone keeps its own until its lot. Who speaks still reads in the live
    line per expert, and the round's kind in the header.
  Beside it: "Experts proposing · round 1 of 5 · 6s" or "Experts critiquing
  · round 2 of 5 · 9s" ("Experts thinking" between two rounds) and a live
  line per expert ("Expert 1 · Skeptic"). After: "Thought for 8s · agreed in
  round 2" (or "no agreement after 5 rounds, the leader decided"), which
  opens the Thoughts panel (#4924): the leader's steps, the disputed points,
  each expert's persona, seat and one message per round. Auto's choice of
  Heavy reads in one line above.
  Tests: `src/lib/heavy-division.test.ts`,
  `src/components/HeavyDivision.dom.test.ts`,
  `src/components/HeavyDivision.material.dom.test.ts`,
  `src/components/shape-look.test.ts`,
  `src/components/HeavyTeamRow.dom.test.ts`,
  `src/components/HeavyExperts.mascot.dom.test.ts` (every expert is the
  header's own avatar, row and panel; no expert colour, no owl); captures:
  `scripts/capture/heavy-division.mjs` (frame by frame, beside the mock-up
  with `--mockup`; `--look` for an own drawing, a material, a failure, a
  character, a picture; `--shape owl`), `scripts/capture/heavy-team.mjs`
  (`--look` for a character or a picture too).

Tests: `server/heavy-team.test.ts` (an expert's write is refused by the server;
the leader stops at 5 rounds at most; agreement stops early; the plan, the
seats, the verdicts, the notes, the usage), `server/heavy-team.e2e.test.ts`
(the real server and the fake Claude CLI: read-only expert launches, 5 rounds,
one row, the leader's reply), `server/models/model-mode.test.ts` (seats),
`server/index-leaves/runHeavyTeam.available.test.ts` (a fallen expert takes a
seat that can still serve this person; no seat left reads the error once),
`server/index-leaves/autoPickForTurn.mode.test.ts` (Auto takes Heavy).

Perspicax: the console's own mode menu (#4936, Perspicax #2206) stays where it
is; it should call this engine (one implementation) rather than its own team
(`crates/px-chat/src/turn/heavy.rs`).

## Server fields for the context and plan panels (#10414)

The message bar's context and plan panels (#10385) show only what the app
receives. Three figures the server did not send are now in the answers the
client already reads; a field a server does not send keeps today's display.

- `usage.context.compactAt` (`{ tokens, percent, source }`, on the settled
  turn's reading, `server/context/context-budget.ts`
  `effectiveCompactPoint`): where this conversation folds, the "Auto"
  setting's value: the bot's `compactAt`, then the server's, then the
  engine's default, else Sagax's 80% floor, as tokens and as a share of the
  window (0-100).
- `WireTask.lastAutoCompactedAt` (epoch ms, derived in `toWireTask`): when
  the conversation was last compacted without a chat row: Sagax's own fold
  (the newest `contextSummaries` entry) or the engine's own auto-compaction
  (the `PreCompact` hook, `server/index-leaves/ingestEngineHook.ts`), the
  later of the two. Absent when neither happened yet.
- `takeover` beside `serves` in `GET /api/bots/<id>/auto-model`
  (`server/routes/bots-mutate-small.ts`): while the serving account is at
  its limit, the engine the takeover would pick now (the same pick a
  refused turn makes, `limitFailover.backupFor`), so a list can mark it.
  Absent while every serving account is free, or when no engine can take
  over.

Two figures of the issue stay absent because the engines and providers
report nothing to send: an exact per-part token breakdown (the parts remain
byte-size estimates, `usage.context.buckets`) and a temporary limit
multiplier or bonus on a plan. A field stays absent until the engine that
would report it exists; nothing is guessed in its place.
