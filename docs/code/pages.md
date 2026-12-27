# Published pages and artifacts

Descriptions of the code: how it works today, its files and its tests.
Moved out of `AGENTS.md` (#3292), which keeps the rules only. When a
description here and a rule in `AGENTS.md` disagree, the rule wins and this
text is fixed. A pointer such as `AGENTS.md, "<section>"` in an older comment
now means the section of that title in one of the files of `docs/code/`.

## Native Claude artifact tools (#1990, 2026-11-04)

Organization Claude turns keep `Artifact`, `ArtifactData` and `ArtifactComments`
in `CLAUDE_ORG_TOOLS`, with no host deny on their parent. The driver opts print
sessions into `CLAUDE_CODE_ARTIFACT` and `CLAUDE_CODE_ARTIFACT_TOOLSET` by default.
Native ToolSearch remains available on compact turns; their Sagax MCP directory
stays compact. Explicit engine settings and Claude account eligibility still
apply. Routine readiness uses the resolved driver and payer access to explain
artifact dependencies on API accounts or another engine before creating a task.
Evidence and configuration matrix: `docs/verification/claude-artifacts.md`.

## Pages shared in a bot's Library (#3128)

A Page is personal by default. Share > "In the bot's Library" switches it to
shared and back (`botShared` on the page, PATCH `{botShared}`; a draft is
published first). Anyone who may use the bot (`bot.use`) reads it in the main stage using its reader (`pageReadable`, `mayUseBot`). The
`library=1` reader can be framed on the app origin for a signed-in reader of
a bot-shared page. The published link keeps its usual frame policy. The
recipient can also ask the bot to refresh it (the
Library row sends the bot a message with the page context; the store lets the
bot propose a new version on a botShared page of the same bot). Its creator and
the bot's owner remove it (DELETE on the page, `mayRemoveShared`). They list
in `GET /api/pages` with `sharedBy` and `canRemove`, and in a "Shared Pages"
section of the Library tab. Tests: `server/pages/published-pages.test.ts`,
`src/components/PageShare.test.ts`.

## The page's readable address (2026-12-05, #6380)

The person can choose a human-readable slug for a published page
(`setSlug`, the Share popover's "Page address" field, `PATCH
/api/pages/:id` `{ slug }`): `/pages/view/<slug>` then opens the same page
as its token link, which stays as the fallback and is always returned as
`tokenPath` in the summary. The slug is the person's choice, checked
(2 to 80 characters, shared/published-pages.ts `parsePageSlug`), stable
across versions and renames, and one slug names one page on the whole
server, whatever the case: the address is the same for every reader, so
another person's page never takes it and never hides the first (the refusal,
`slug_taken`, names nobody). The address is read token first, then as a slug
written the same way (a slug may carry a dot). A slug opens nothing on its own: published, not
expired, and the reader's access (`pageReadable`, the organization's link
switch) are checked exactly as on the token address, so a private or org
page never becomes public because a slug exists. Revoking drops the link:
both addresses 404; publishing again mints a new link and the slug (the
person's choice) keeps pointing at the live page. The frame and the comment
form always carry the token.

## Published apps: the samples gallery (#6381, #6419)

Published pages is a full page of the content frame
(`PublishedPagesPage`, src/components/PublishedPagesPage.tsx; activeView
"pages", store action `showPublishedPages`). The account menu has an entry of
its own for it, just above Help (`profileMenuItems`, key `pages`). The page
has a back arrow and its title, then sections of large cards (a still
preview of the page, its name, one line, a "⋯"):

- "Not published yet": the person's drafts, revoked and expired pages, then
  the samples in the same grid, each marked "Sample";
- "Published": the person's pages that are online, or an empty state.
- "Shared": live pages received through an invitation, collaborator access,
  organization sharing or the Library of a bot the person may use. Each card
  shows who shared the page and when, and opens its existing reading link.
  The section is omitted when empty. A link with no assigned audience is
  reachable by the link and stays out of this list.

My apps requests `GET /api/pages?include=shared`, using the same page
registry and list as the bot Library. The grid reads its cached own apps
and samples on return, then refreshes them in the background. Received pages
wait for that load to confirm access. The Manage window revalidates cached
preview paths.
The grid requests the shown version's image directly, without an API call for
each version. The thumbnail route extends the preview address with
`/thumbnail` and checks access before serving a JPEG or an HTTP 304.
Recipients can see a fixed image of the current published version while
their grant is active. The server caches each version and appearance,
including light or dark theme and skin tokens. It draws a missing image once with the existing
headless widget renderer, the page's sandbox and no network or capability
broker. A missing image shows the preview-unavailable state.

A card of the person's own page shows its bot and day. A press, or Open under
its "⋯", opens the app in place of the list, in the main area (M-20261207-004, D-20261207-004): the
same `PageSurface` and bar as over a conversation (D-20261207-005), drawn
over the list as the page covers a conversation (`data-my-apps-open-app`,
the list `inert` under it, so its scroll is kept). What needs the
conversation it was opened from is not given (`chat`, `footer`, `ask`): no
chat toggle, no docked composer, no ask about a passage. « ⋯ » ends with the
conversation's Open in a window (`PageOpenWindowItem`, one entry for both).
It follows the page's new versions and data as every open page does (see
"An open page updates itself, live" below; `follow="quiet"`), without the own
window's last-refresh line, so the bar stays the conversation's.
The X ("Back to My apps", `closeLabel`) and Escape come back to the list,
the focus on the card; Cmd/Ctrl+[ does nothing there, as over a
conversation (M-20261207-006). Its "⋯" holds Open,
Share, Manage and Delete: the last three show the page's row (`PageRow`,
src/components/PublishedPages.tsx: pin, who sees it, Share, versions, Delete)
under its grid, so every control exists once. Connections > Pages
(`PublishedPagesSettings`) lists nothing any more: one line and a button that
opens this page.

A sample is a page like any other: one HTML document as `propose_page` takes
it, run in the same sandbox. `src/lib/page-app-samples.ts` lists them and
`src/lib/page-samples/` holds one module per sample, each a concept of its
own (density, charts, copy). By default the frame draws it in the application
style: the skin's tokens (light and dark, accent, type, spacing, corners)
and a small base sheet (buttons, fields, tables, cards, titles) come from
the same source as the app, and a theme or accent change shows on the next
draw. The sample's own palette stays in the document under
`html[data-appearance="own"]`. Manage keeps the choice with the app
(`appearance`: `application`, the default, or `own`). A bot is told to use
the variables and the base classes unless the person asks for a design of
their own:

- `service-desk.ts`: about 53,000 tickets of one year for 64 client
  companies and 14 technicians, read against the response and resolution
  targets; a timeline to scrub (pointer, or the range input for the
  keyboard) and to replay.
- `accounting.ts`: about 120,000 ledger entries of five years for 46
  clients, read in plain words (a paragraph written from the totals);
  margins by service and by client; the charges that come back, found in
  the entries by their rhythm (`found()`: the gaps between a supplier's
  charges and how steady the amounts are), with the price rises and the ones
  that stopped; a budget whose marks are range inputs to drag.
- `law25.ts`: Quebec's Law 25. A register of 220,000 records of personal
  information, 148 incidents, 44 assessments and 1,180 requests from people,
  read at a month over three years into a readiness score of six weighted
  parts, each computed from the entries; the actions that would move it
  most, to tick and try. The weights and the retention periods are the
  sample's own choices, and the page says it is not legal advice.
- `people.ts`: ten years of an organization, one canvas dot per person
  (about 7,800 people, 117,000 candidates, 149,000 absences and 51,000
  certifications): headcount, the hiring pipeline, the absences calendar,
  the certifications that expire and turnover, read at the month the slider
  is on.
- `devices.ts`: 240,000 endpoints, each derived from a hash of its number
  and the seed, through a 30-day patch cycle; one cell of the canvas is one
  endpoint (a band per ring, in the order endpoints take the patch), and the
  grid under it lists the same rows, virtualized.

What every sample holds to (`src/lib/page-app-samples.test.ts`): the rows are
made up and generated in the page from one seed (`K.rng`, `K.hash` of
`page-samples/kit.ts`; no `Math.random`, no clock), every figure shown is
computed from those rows and every filter recomputes them all; a visible
"Sample data" mark; no network, no storage, no `window.sagax`, so it declares
no capability and no shared state; its own palette, kept for the `own`
style, is written with `light-dark()` and follows the colour scheme the
frame is given (the app's theme in a preview, the reader's system on a
link); the application style aliases those names onto the app's tokens; a
phone layout;
keyboard access to every control; one animation that carries meaning (the
replay) and `prefers-reduced-motion` honoured (the replay then moves by
whole steps). The scripts are `String.raw` strings: no backtick and no
dollar-brace inside them. The kit (seeded generator, formatters, virtual
list, canvas helper, base CSS) is inlined in each document, so a copy is
self-contained and the person edits all of it.

Nothing is stored as a sample. `GET /api/pages/samples`
(`server/routes/page-app-samples.ts`) answers one card per sample
(`PageAppSampleCard`): its title and summary, the declarations the server
reads in its own content (`pageAppSampleFacts`: `pageCapabilitiesOf`,
`stateRulesOf`), its size and `previewPath`; the document itself stays on
the server. `POST /api/pages/samples/:id/copy` writes one copy into the
person's own pages through the store's `propose` with `author: "person"`: a
draft, private, no reading link, published only by their own Publish. Its
title is the sample's title with " (copy)", then " (copy 2)" while a page of
theirs already carries that name (`sampleCopyTitle`). Its `botId` and
`threadId` name the sample (`sample-<id>`, `sample:<id>`), so the sample is
never one of the person's bot's pages and a second copy is another page. An
unknown sample is a 404.

A sample is previewed through the same wrapper and the same sandboxed frame
as a version of a person's page (`server/pages/page-sample-preview.ts`):
`/pages/preview/sample-<id>/1` frames `/pages/preview-frame/sample-<id>/1`
under the same CSP, frame ticket and desktop guard. It is nobody's page and the same for everyone, so anybody
signed in to the server previews it; nobody signed in gets the same 404 as
for any page.

A sample's card (`useSamples` and `SampleWindow`,
src/components/PageSamplesGallery.tsx) is a card of that grid: a still
thumbnail of that preview, its name in the reader's
language (`pages.sample.<name>.title` and `.summary`; a sample the catalog
does not know reads in the words it ships with) and the "Sample" mark on its
line. A press, or Open under its "⋯", opens the sample on the whole surface,
over the list as an open app covers it and with the same `inert` under it
(M-20261208-107), without a copy: a bar on top holds its close, its name, the
"Sample" mark, what it is, the "Sample data" note and what it declares it uses
(`capabilityLine`). Use as a start (under the "⋯" or in that bar) is the
person's gesture: the copy lands beside the drafts at once, and nothing is
published by it. `POST /api/pages/samples/:id/copy` is in CLIENT_ALLOW
(server/auth/client-allow.ts): a person copies a sample
for themselves. Tests: `server/pages/published-pages.test.ts` ("Published
apps: the samples gallery"), `src/components/PublishedPagesPage.dom.test.ts`,
`src/components/SidebarProfileMenu.test.ts`, `src/lib/page-app-samples.test.ts`.
Headless captures: `src/gallery/page-samples.html` (the gallery's dev server
answers each sample's preview address with its own document).

## The shared drawing of a page (#9672)

Each page may keep one drawing (`PageBoards`, server/pages/page-board.ts) in
`published-pages/<pageId>/board.json`, so it leaves with the page and counts
in its room. `GET` and `POST /api/pages/:id/board` (server/routes/page-board.ts)
are for whoever may edit the page (`pageMayEdit`). A POST carries operations
of `shared/board-operations.ts`, each on one shape at the version its editor
saw: edits of different shapes both stay, an edit of a shape changed or
deleted meanwhile answers `conflict`, a retry `duplicate`. A deleted shape
keeps its place in the file, so nothing late brings it back. An accepted edit
sends `board {}` on `GET /api/pages/:id/live`, which editors of a draft may
open too, and every open editor reads the drawing again. A file that cannot be
read refuses every edit (`board_unreadable`) and is never replaced.

A bot's edits go through `PageBoards.editSelection`: an operation on a shape
the person did not select, a new shape included, answers `outside` and changes
nothing. Even if the selection names a prospective ID, creation conflicts
and cancels the selected batch. The person's route refuses a bot acting for them (`selection_only`).

**Shared board** in the page editor opens `PageBoard` (#9676, #9677).
A board event stream on the same address keeps its editor presence and
pointers separate from the reading link. Ink and text attached to an image
store coordinates relative to the image. The marquee selects routes ahead
of annotations. Click an annotation directly to select it.

The editor sends selected stroke IDs and a request. The reader's bot gets
only their polylines and the request, without tools. The server pairs the
returned lines with the original IDs and versions. Reject discards the
preview locally. Accept submits the reviewed operations with the selection.
A version conflict cancels the whole proposal without discarding other edits.
While the board stays open, a network failure keeps each pending write
in memory. Reopening the stream, coming online or choosing Retry resends
the original operation IDs, versions and selection. The server checks access
again. A refusal or conflict ends that attempt.
Tests live in `server/routes/page-board.test.ts`, `server/pages/page-board.e2e.test.ts`, `server/pages/published-pages.e2e.test.ts`
and beside the editor in `src/components/page-mode-panels`.

## Page view (2026-10-28; lot 5 layout 2026-10-31, stage default after native audit)

A page a bot proposes shows in the conversation as a card with a live,
scaled-down drawing of its top and its icon, title and "Page"
(`PagePublishCard`). A click opens it in the conversation frame
(`PageSurface` in src/components/PageViewer.tsx, src/lib/open-page.ts,
src/lib/page-chat-layout.ts). The header shows the title, Options and Close
(D-20261211-020). Click the title to rename the page and press Enter to save.
The menu scrolls in short windows. Standalone windows keep their title and
Options visible at rest, with the last refresh time in Options. Choose
Customize the bar to show actions, drag rows or press Up or Down on a switch.
Done returns to Options. The order and switches follow the viewer through
`sagax.uiLayout.v1` (`pageBar`). Only available actions that fit appear next
to Options. Each mode shows its pressed icon and a Done check, with names in
tooltips and accessible labels (M-20261212-002, M-20261212-003).
Default surface
for published HTML pages is **stage** (measured reference design 0.78.1 HTML/file
artifacts and Sagax 0.8.23 iOS): the page covers the mounted conversation and
the composer docks on the page (`data-page-stage-chat=docked`). The chat
column stays mounted underneath (`inert` while covered) so closing returns
to the same scroll. The waiting card overlays the page above the dock, as
it does over the conversation. The preview adds its measured height to the
end of the scroll range without resizing the frame. If the card shrinks or
closes while the reader is in that extra space, the preview trims it as the
reader scrolls back up. The Options menu's chat toggle (`data-page-chat-toggle`,
`aria-checked`) switches to beside when the ChatView host is wide enough
(host ResizeObserver, not the window; Sagax richer control / Grok canvas
chat-pane analogue; not drawn on a narrow host, where the page can only
cover, unless the conversation is still beside) and back to stage. A page in
a window of its own has no toggle. Download (`data-page-download-item`) saves
the shown version through the existing export
(`GET /api/pages/:id/versions/:n/export`). It is a row of « ⋯ » on every
width (M-20261207-079), never an icon of the bar, and the row is absent
until a version is shown. The same menu holds Pin or Unpin
(`data-page-pin-bar`), Full screen, Share and other available actions.
Split-view side chats never host the panel. The app's own preview takes `bare=1` (no banner inside the
app), `theme=light|dark` and `y=<n>`: its frame runs a small script that
scrolls to `y` and posts `sagax-page-scroll` with a number to the app, so a
new version the bot proposes is drawn in place at the same place. A reading
link never takes these. Sandbox, CSP and isolation are unchanged.

The open page has a bot chat's edge fades (M-20261207-049, #6671), the same
`ChatEdgeFade` as the chat's header and composer dock, never a second one.
Over its conversation, from My apps and in a browser tab (`usePageBar`,
src/components/artifacts/PageWindowChrome.tsx, `fade`), the floating bar
carries the top fade: its band is the page's ground and its 24 px reach falls
over the app. An app's frame cannot scroll under something outside it, and
an app often has its tabs or its own header at its very top, so the app's
column starts under the bar (`pt-14`): the band never hides the app's first
row, only the fade's short reach is over it. A side panel's first line
starts past that reach (`pt-20`). The page's foot is `ChatBottomEdge`, after
the app in its column: with no composer it is a 0 px edge whose 16 px fade
rises over the app's last row; in stage the docked composer is inside it, in
the column's flow, so the app ends above the composer's ground, as a
transcript ends above the chat's dock. The fades never take a click: the
bar's `[&>…]:pointer-events-auto` leaves `[data-chat-edge-fade]` out. A page
in a window of its own keeps its row with a hairline (M-20261207-027), as a
chat in its own window does: no fade there. Tests:
`PageViewer.edge-fade.dom.test.ts`; captures:
`scripts/capture/page-edge-fade.mjs` (a synthetic app with its tabs at the
top, beside the real chat, light and dark).

Share is one popover (src/components/PageShare.tsx), the only place a page's
sharing is chosen (open page, Settings > Published pages, the Library):
Add people or groups (directory people and teams, `POST /api/pages/:id/invite`
`{ people, teams }`), who has access (Owner, invited), General access
(People you invite = `private`, Anyone in your organization = `org`, Anyone
with the link = `link` only while the organization's `linkSharing` allows it:
hidden otherwise),
expiry, Unpublish, Copy link, Open in browser. A `private` page reads for its
person and the invited people and teams' people (`pageReadable`,
`teamsOf`). A page not shared yet is published by the person's gesture there.
No admin: a member shares their own page within the organization's policy.

While a page is open, the visible empty composer stays Message <botname>
(measured). Message about the page title (`composer.placeholder.page`) is
the stage-chat aria-label only. A message sent then carries
`dataContext.page` `{ pageId, title, version? }` (shared/data-context.ts
`withPageContext`): the app draws it as a chip over the words, and the
server keeps it only for the sender's own page of that bot (`ownPageContext`
in server/index.ts) and gives the model a `<page-context>` envelope with the
page's current source (cut at 96 KB, data never instructions). The bot
revises it with propose_page and page_id, from any topic of the same bot and
person. A message about a selected passage (#4099) also carries
`dataContext.page.selection`, the annotation anchor (`PageQuote`, cut by
`THREAD_LIMITS`, 400 when it points at nothing), kept and dropped with the
page; the envelope then gives `selection` (quote, prefix, suffix, path) and
`PAGE_SELECTION_HINT`. The app's preview frame (never a reading link) runs
`SELECTION_BRIDGE_SOURCE`: it posts `sagax-page-selection` to `window.top`
(the app, past the preview wrapper, like the other preview scripts) with the
anchor and its box in the frame's viewport on a selection, on scroll and on
resize, and a clear when it goes; the app posts the same message to the
inner frame to follow a passage in a new version or to drop it, and the
frame hears only `window.top` (shared/page-selection.ts,
`server/pages/page-selection-bridge.test.ts`, `src/components/PageSelectionAsk.dom.test.ts`, `src/components/PageEditUndo.test.ts`, iOS `PageViewTests`). On the person's own page over its
bot's conversation (`PageSurface`'s `ask`, given by `ChatViewPagePanel`), the
app draws from that box, above the frame and never inside the page
(`src/components/PageSelectionAsk.tsx`): an outline in the skin's accent (4 off
the passage, 1.5 stroke, 8 radius, the accent at 90 and 12 %), a "Selected text"
tag pinned on its top left edge, and the reference's roomy composer 10 under the
passage (over it, growing upward, when there is no room under; 96 kept clear for
the docked composer): 360 wide, 18 radius, the bot's avatar, a field that grows
(Enter sends, Shift+Enter breaks the line), a Cite in message button (#5464) and
a round send button. The frame
reports a keyboard selection (Shift and the arrows, Select all) once the keys rest, and
Escape in the page (`SELECTION_BRIDGE_SOURCE`). Send is the person's ordinary message in the bot's conversation with
the page and `selection` (`withPageContext`); the message shows the page chip
and the passage in the reply's quote strip (`PageSelectionQuote`) at once
(`pageAskSend` gives it a sendId, as the composer does). A bot busy with
something else still takes the ask: it queues like the chat. Once the person
has asked, while the bot works the composer shows the chat's working line in
place; when its new version is
drawn the app asks the frame for the passage again on load, and the outline
follows it or goes. Escape (in the field, in the page, or anywhere in the app)
or a click elsewhere puts it away (the page stays open); annotation mode keeps
the selection for its own notes. The same selection is also parked on the main
composer as a cite strip (`src/lib/page-cite-draft.ts`, `ComposerPageCiteStrip`):
ask-in-place stays for a quick send on the page; cite-then-compose uses the
existing message field (`[data-tour=composer]`) and the next send carries
`dataContext.page.selection` the same way. Cite in message focuses that field
without dismissing the outline. The bot's answer is its new version, drawn in
place as soon as it lands, with one line over the page ("{bot} edited this
passage", Undo; `src/components/PageEditUndo.tsx`): Undo draws the version the
person asked about again, publishing it again when the bot's version was the
published one (the page stays current) or declining it when it is a proposal,
and the newer versions up to that one are not drawn again; the bot's version
stays in Versions. The composer is given only to a person who can write in that
conversation: a page they only read has none. On iPhone and iPad (`ios/App/Features/Pages/PageSelectionAsk.swift`) the
selection's edit menu has "Ask <bot>": the same outline, tag and composer over
the page's web view, the same message with `dataContext.page.selection`, the
same one line and Undo; the web view's isolated script forwards the frame's
`sagax-page-selection` and posts back to it. An older card that a newer version replaced says "Updated below"
(also when the thread already names a newer version than the mounted card)
and opens the latest page. Tests: `shared/data-context.test.ts`,
`server/data-context.test.ts`, `src/components/PageComposerParts.test.ts`,
`src/lib/page-chat-layout.test.ts`, `src/lib/composer-placeholder.test.ts`,
`src/components/ChatView.page-layout.dom.test.ts`,
`src/components/ChatView.page-real.dom.test.ts` (the real ChatView,
Composer, PageSurface and cards: stage cover, docked composer, context
sent, Back to chat with scroll place and focus on the opener, Escape from
the empty docked composer, optional side conversation and its host-width
fallback, split sections, exchange sheet, v1 card refresh),
`src/components/PublishedPages.card-refresh.dom.test.ts`. The composer dock
moves onto the page and back: `useComposerDockPad(ref, pageStage)` must
re-observe it. Captures: `node scripts/capture/page-chat-real.mjs`
(gallery `src/gallery/page-chat-real.html`, real ChatView; `--tree` serves
another checkout for before shots), `docs/screenshots/grok-convergence/real-chatview/`.

Library row activation and the row menu's Open action resolve the item's bot
and thread before opening the chat's page panel. The bot's composer stays
available when the conversation allows writing. Return to chat and Escape
restore the originating conversation, its draft, scroll and focus. Without an
accessible thread, the main stage uses the same page bar and keeps the originating
view underneath. A page shared by a different person uses the reading link in
that stage. The artifact keeps its refresh, pin and version actions and the
explicit side and system window options.

The open page's « ⋯ » > Open in a window uses the artifact window bridge
(`src/lib/page-windows.ts`) with the id `page:<pageId>`. Each page gets its
own system window and keeps its place. A browser gets a new tab. That window draws the same PageSurface (×, title, Share, « ⋯ »)
and follows the page's new versions and data like every open page (below). On desktop it
auto-fits to the page content (#2051: `src/lib/page-window-fit.ts`,
`electron/artifact-window.mjs` + `artifact-window-preload.cjs`) until the
person resizes it; that size is remembered per page id (`personSized`). Tests:
`src/lib/page-windows.test.ts`, `src/lib/page-window-fit.test.ts`,
`electron/artifact-window.test.mjs`, `src/components/bot-settings/LibraryTab.test.ts`.
Tests: `server/pages/published-pages.test.ts` (app's own look),
`src/components/PageViewer.surface.dom.test.ts`, `src/lib/open-page.test.ts`.
Lot 5 evidence: `docs/plans/grok-convergence-interface-evidence.md`.

## The reader's bar of a published page (2026-10-28)

A reading link (`/pages/view/<token>`) shows a bar instead of the yellow
banner: the title, the full notice (published by <bot> for <person>, not a
Sagax screen, never a password) always visible, and the actions the reader
has a right to (shared/page-reader.ts `ReaderBoot`). The bar is a second
Vite page (page-reader.html, src/page-reader/); the server reads the built
tags from SAGAX_STATIC_DIR (`readerAssetsFrom`) and the wrapper's CSP allows
only `script-src 'self'` and `connect-src 'self'`. The page's frame is
unchanged (same sandbox and CSP). Share: the page's own person only, on the
same routes and plan as the app (src/lib/page-share-plan.ts). Download PDF
(every reader): the reading frame posts its height (`sagax-page-size`, by
nonce on Markdown) and the wrapper prints only the frame at that height;
the browser's Save as PDF writes it, a presentation one slide per sheet.
Annotate (anyone signed in who may read the page, its person always, no
admin): `/api/pages/:id/threads` (shared/page-threads.ts), threads anchored
on text or a part of the page, replies, resolved, deleted by their author
or the page's person. The frame's bridge (`ANNOTATE_BRIDGE_SOURCE`) is
dormant until the wrapper turns the mode on and only ever gets anchors
back, never a comment or a name. Live (server/pages/page-live.ts):
`GET /api/pages/:id/live` streams who has the page open and "threads
changed" (never a comment) to the people who may annotate; a comment by
someone else notifies the page's person (`page-comment`, audience the
owner only). The page's bot: a message about the page carries its
annotations in `<page-context>` (`comments`, data never instructions, `new`
since the bot last read them); the `page_comments` tool (list, reply,
resolve) reaches only the calling bot's own page for this conversation's
person (`/api/internal/page-comments`), never in a room or a confidential
thread. The `page_records` tool lists, gets, puts and deletes documents in a
collection that page declares (`/api/internal/page-records`), for this
conversation's person and this bot, at that person's write level, 50
documents at a time. A room or a confidential thread is refused, and nothing
is read. Suggested edits (Markdown and presentation pages, not live
co-editing): an annotation may carry the words that replace its quote;
only the page's person accepts it (`/threads/:tid/accept`: a new version,
published with the same access if the page is) or declines it; words no
longer found once in the source are refused (409). Shared state (#1544,
shared/page-state.ts): an HTML page's script keeps small JSON values for
every reader through `window.sagax.page` (ready, get, entry, all,
canWrite(key?), level, me, set, subscribe); the wrapper reads `GET
/pages/state/<token>` (anyone who may read it) and writes `PUT
/api/pages/:id/state` (signed in) or `PUT /pages/state/<token>` (not signed
in); names, never ids; capped (200 keys, 4 KB a value, 64 KB a page, 60
writes a minute per person); erased on revoke. Who writes a key
(2026-10-29) is the page's own declaration, a `<script
type="application/sagax-state+json">` block the server reads from the
published version (`stateRulesOf`), never from the browser: `anyone`,
`signed_in` (the default for a key named nowhere), `editors` (who may change
the page: its person and the people on `editors`, #1704) or `owner`;
`prefix*` and `*` patterns. The level declared in the published HTML stays
as written (`editors` never becomes `owner`). The person sets the list with
`PATCH /api/pages/:id { editors: [principal ids] }` (at most 50); a listed
editor may save a new version (`POST .../versions`) and write editors-level
state keys (role `editor`), not owner-only keys, locks or clears. Always
within the sharing: `anyone` reaches a reader not signed in only while the
page is shared with anyone with the link (else the same 404). Anonymous
writes: 1 KB a value, 20 writes a minute per browser, 120 per network
address, 100 keys a page; stored as `anon:<hash>` of the browser's own
random id (`x-sagax-reader`), shown as Anonyme. The page's person clears it
(`DELETE /api/pages/:id/state`) or makes a key read-only (`PUT
/api/pages/:id/state/lock`) from Page state in the reader's bar
(`src/page-reader/ReaderState.tsx`). Captures:
`scripts/capture/page-reader.ts`.

## A page and a widget follow the whole theme (#9949)

The tokens a frame receives are generated from the app's stylesheet
(`pnpm gen:widget-tokens`, src/lib/widget-tokens.generated.ts), by family:
color, typography, radius, spacing, shadow, motion, identity, background.
Both frame stylesheets expose the sanitized tokens under their original
names as well as the kit aliases. The active scheme comes from the app root.
The sibling probe wears the same theme id over the opposite skin, with
shared geometry, type and explicit palette and motion overrides. Mounted
frames refresh after root edits and after a custom tint sheet loads.
The kit draws with them: `--radius-card` and `--radius-pill` (0 for a skin
with square corners), `--space-unit` under every padding, margin and gap of
4px or more, the skin's shadows, and `--chart-2` to `--chart-5` from the
identity palette. The Sagax design system of a canvas reads the same names.

`s=` (`encodeSkinTokens`, src/lib/page-theme.ts) stays under
`SKIN_PARAM_MAX` whatever the theme: it names the revision of the theme the
server keeps, plus the few values that fit. Web and phone previews reserve
512 characters for the origin, path, ticket and options. A separate page
window syncs its look too, so it can use the revision on its own. The server
(server/pages/page-themes.ts) keeps the last 8 revisions of a person's theme
beside their look, and draws an unknown revision from the address alone over
the fallback skins. A page's own unlayered styles still win
(`PAGE_THEME_LAYER`), and print stays the light fallback. A font is named,
not embedded: a frame shows it when the device has it, except Geist.

## The reader's bar in its person's look (2026-10-29)

A reading link's bar wears the Sagax theme of the page's person, never a
generic grey. The page under it wears the reader's own look when this server
keeps one for them, else the look of the page's person, else the fallback
skins (#9949). Their app sends its look
(`PUT /api/pages/look`, src/lib/page-look-sync.ts `usePageLookSync`, at start
and on each skin or bot-accent change, only when it changed): the tokens of
the skin worn, read from a hidden probe wearing its light and its dark
sibling with the person's variant (one scheme only for a skin without a
sibling, worn in both), and the "Use bot color as accent" choice. The server
keeps known tokens with safe values only (src/lib/page-look.ts
`sanitizePageLook`, the #1551 rule) per person in
`published-pages-looks.json`, and draws: the bar's `--sb-*` variables, light
and dark by the reader's system (`readerBarThemeCss`, the bot's color as the
accent when chosen, held to 3:1 and 4.5:1 on the panel,
src/lib/bot-accent-colors.ts), and the frame's theme (`pageThemeCss
schemes`). The bar: title semibold; byline with the publishing bot's mascot
(a dot in its color, then src/page-reader/ReaderMascot.tsx in its own chunk,
without the app's i18n) and its name in semibold; the warning "not a Sagax
screen, never a password" as a quiet line with a shield, always visible
(a themed bar looks more like the app, which is why it stays); PDF, Annotate,
and Share in the accent; icons only on a phone. Popover and comments panel
read the same variables. Sandbox and CSPs unchanged; the app's preview never
takes it. No iOS change: the phone has no reader bar. Tests:
`server/pages/published-pages.test.ts` ("in its person's look"),
`src/lib/page-look.test.ts`, `shared/page-reader.test.ts`. Captures:
`node --experimental-strip-types scripts/capture/page-bar-theme.ts`,
docs/screenshots/page-bar-theme.

## Published pages (2026-10-16, the reference design canvases)

The page index and looks registry fail explicitly (503) when a saved file
cannot be read or validated (#1731). Only ENOENT means no saved data. Never
replace an unreadable registry with an empty one; the next request retries
the read so repairing the file restores access without a restart. Log the
file name once per failure, never its contents.

A bot proposes a page (HTML, Markdown or a small one-file static app) with
the agents tool `propose_page`; the person publishes it from its card
(`shared/published-pages.ts`, store `server/pages/published-pages.ts`, renderer
`server/pages/published-pages-render.ts`, routes `server/routes/published-pages.ts`,
UI `src/components/PublishedPages.tsx`: the chat card and Settings > Pages
publiées). On iPhone and iPad, My Apps > Open frames that version's
preview wrapper (`ios/Sources/CompanionCore/PagePreview.swift`): the
same `/pages/preview/<id>/<n>` path the desktop frames. The native wrapper
authenticates with the paired session's bearer. Its sandboxed iframe uses
the existing five-minute preview ticket scoped to that page, version and
session. The frame checks that the session and page access are still valid.
The app also supports a separately configured frame origin. Only the
preview's exact subframe path can use it, as pinned by the wrapper's CSP.
`sagax://page/<id>` opens the same native surface as the libraries and My Apps.
A bot-library share opens the live published version for members who can
use the bot. Proposed versions stay with the page owner.
Keep these rules, covered by `server/pages/published-pages.test.ts`,
`server/pages/published-pages.e2e.test.ts`, `server/pages/published-pages-prelude.test.ts`,
`src/components/PublishedPages.test.ts` and `electron/page-frame-guard.node-test.mjs`
(two security reviews of #646 folded in):

- Publishing is an outward action and only the person does it. The tool
  goes through the internal card route (`createAgentCard`, tool
  `propose_page`) and stores a `proposed` version plus a bot row with
  `pagePublish`; whatever the bot sends (access, publish flags) is ignored.
  `POST /api/pages/:id/publish` needs an explicit `access`. Not available in
  rooms. Choosing "Toute personne ayant le lien" asks a second press.
- A passage changed in place (#4099): `propose_page` takes `replace: { quote,
  with }` instead of `content` or `path`, with `page_id`, for a Markdown or
  presentation page of the calling bot. The route
  (`server/routes/internal-memory.ts`) reads the latest version, replaces the
  words found once (`applySuggestion`, the code that accepts a suggested
  edit) and saves a new proposed version; words not found, or found more
  than once, answer 400 and tell the bot to send the whole page. An HTML or
  design page is revised whole. `PAGE_SELECTION_HINT` names it.
- Source from a file (#3488): `propose_page` takes `content` or `path`,
  exactly one. `path` names a UTF-8 file of the calling bot's own workspace,
  or `plugins/<name>/<file>` of one of its installed plugins (#3612),
  resolved by `readWorkspaceSourceFile` through `resolveOwnReadable`, the
  resolver `workspace_read` uses, with the plugin folders of the turn's
  person (`scopedPluginFolders`): no traversal, no link, no hidden file, no
  absolute path (the sandbox mount alias included), never another bot's
  workspace or plugins. A file that is not there is refused; the tool tells
  the bot that retyping cannot replace it. It is
  read byte for byte under the same 512 KB limit and secret masking as
  inline content. The answer and a source read carry `bytes` and `sha256`
  of the stored source, computed in one place (`pageSourceDigest`) and
  written on the version when it is stored; when a step changed the source
  before storage (secret masking, a design system applied) the answer also
  gives what the bot sent (`given`) and why (`changedBy`). The version
  listing (`PageVersionSummary`) shows the recorded hash only: a version
  stored before it gets it on its first source read (`recordDigest`), read
  from its file, never through the cache that serves published pages. A save
  of that hash that fails never fails the read (#3584): the read answers the
  hash, and the next read tries to save it again.
  `GET /api/pages/:id/versions/:n/source?offset=&limit=` and the bot's
  `page_comments` action `source` read one slice by UTF-8 byte offset
  (`shared/utf8-slice.ts`, also behind `workspace_read`; follow
  `nextOffset`). There is no write of a source into the workspace: paging
  plus the size and hash cover a comparison with a file.
- Whose page it is: the conversation's person (`pageOwnerFor` =
  `threadOwner` of `server/threads/thread-privacy.ts`: the thread's recorded owner,
  else the bot owner), never simply the bot's owner. A member's private
  conversation with someone else's team bot gives the member the page; the
  bot owner gets 404. Who manages pages: on an organization server the
  page's person only (a session with that principal); on a one-person server
  the computer's owner only (`computerOwner`), never another paired session;
  never a bot's shell on a shared server. Another person's page reads as 404.
- Who reads it: `private` (its person; on a one-person server the computer's
  owner), `org` (any human, enabled person signed in to this server, never a
  guest; on a one-person server any paired session), `link` (anyone holding
  the link). Expiry: never, or a time within a year. Revoke drops the link
  id at once (and every frame ticket with it); publishing again mints a new
  link. A bad signature, a revoked or expired page and a reader who may not
  see it all get the same 404 page. Nothing of a person disabled or deleted
  in the organization is served (`ownerActive`). Organization admins see
  every published page and can Revoke one (`GET /api/admin/pages`,
  `POST /api/admin/pages/:id/revoke`, admin activity row `page.revoke`,
  category security); they cannot publish, change access or read content.
  A page its person has not published (a draft, a page they took back) is
  theirs alone: it is not in that list and its id answers 404 to Revoke, so
  its title, its versions and its conversation reach no admin.
- Isolation. The reader never lands on the page itself. `GET
  /pages/view/<id>.<hmac>` (before the auth gate and the cookie re-issue: no
  Set-Cookie) is a Sagax wrapper with a permanent banner, "Page publiée par
  <bot> pour <personne> : ceci n'est pas un écran Sagax, n'y entrez jamais
  de mot de passe" (English for other readers), no script and nothing to
  dismiss, that embeds the page in an iframe sandboxed to `allow-scripts`
  only (Markdown: empty sandbox). The wrapper's CSP has `script-src 'none'`,
  `frame-ancestors 'none'` and `frame-src`/`child-src` set to this page's
  frame path (a host-source with the path), so the page cannot navigate its
  frame anywhere else, cannot navigate the top window (no
  allow-top-navigation), open a window (no allow-popups), show prompt() (no
  allow-modals) or submit a form (no allow-forms, `form-action 'none'`).
  `GET /pages/frame/<token>?t=<ticket>` serves the page only with the
  wrapper's five-minute HMAC ticket (bound to the page and to the reader the
  wrapper served) and only when `Sec-Fetch-Dest`, if sent, is `iframe`; the
  frame checks the reader again: the live session on the app's origin, or
  the ticket's reader, still an active person, on the separate origin. Its CSP is `sandbox` without allow-same-origin (opaque
  origin: no Sagax cookie, storage or API), `default-src 'none'`,
  `connect-src 'none'`, `frame-src 'none'`, data:/blob: images only, and
  `frame-ancestors` the wrapper's origin. No allow-modals or allow-forms
  anywhere. Not everything is a CSP request (Chromium fetches a
  `<link rel=prerender>` whatever the CSP says): the server neuters every
  HTML version as it serves it (`neuterPageHtml`: every `<link`, `<iframe`,
  `<frame`, `<frameset`, `<object`, `<embed`, `<portal`, `<fencedframe`
  becomes an inert `<sagax-removed-...>` element wherever the text appears,
  and `speculationrules` loses its meaning), and the page starts with
  `x-dns-prefetch-control: off` and `FRAME_PRELUDE`, a synchronous script
  that makes the WebRTC constructors undefined and patches every way a
  script inserts or changes an element (appendChild and kin, append and
  kin, insertAdjacent*, innerHTML and outerHTML, document.write,
  createContextualFragment, DOMParser, setAttribute and kin, Attr values,
  link rel, relList, script type, iframe srcdoc and src, createElement of a
  frame) so a resource hint or a speculation-rules script is neutered
  before it is in the document and no nested frame (a fresh realm) can be
  made. Every patched descriptor is non-configurable and non-writable. Markdown is rendered by our own escaper: no raw HTML, links
  written as text with their address. Title and content lose secret-shaped
  text before storage.
- Separate origin: `SAGAX_PAGES_ORIGIN=https://pages.example.com` (an
  origin, no path; read once at start) serves the frames there. That host
  never serves the app: `handlePagesOriginRequest` runs first in
  `handleRequest` and answers only frame paths, or nothing at all (404)
  while the separation is off. The separation is on only when the app's own
  public origin is known (organization public origin or custom domain,
  checked on each request) and differs; the frames' `frame-ancestors` is
  then that app origin, and the app origin no longer serves frames. The
  wrappers stay on the app origin (they check the reader's session).
- Common domain (#6380): `SAGAX_PAGES_PUBLIC_LINKS=1` with the separate
  origin makes it the public address of pages shared with anyone who has the
  link: their `url` is `<pages origin>/pages/view/<slug or token>`, and that
  host also answers their wrapper, shared state, comments, live follow and
  the reader bar's `/assets/` files, always as a reader who is not signed in
  (org and private pages: 404, and they keep the app address). The app
  address keeps answering, and it is where a signed-in reader has Share and
  Annotate. Off by default (server/pages/page-common-domain.ts, test
  page-common-domain.test.ts).
- The app's preview is the reader's path, never a srcdoc: `GET
  /api/pages/:id/versions/:n` answers `previewPath`
  (`/pages/preview/<id>/<n>`, any version for the owner, or the live published
  version for a bot-library recipient),
  the same no-script wrapper with a preview banner ("Aperçu d'une page
  proposée par ... : ceci n'est pas un écran Sagax ..."), framed by the app
  (`frame-ancestors 'self'`), which frames `/pages/preview-frame/<id>/<n>`
  with a preview ticket under the same sandbox and CSP, `frame-src` pinned
  to that path. In the desktop app `will-frame-navigate` also blocks any
  navigation of a page frame other than its own exact address
  (`electron/page-frame-guard.mjs`).
- Storage and caps: the index `published-pages.json` (0600, no content) is
  read again only when its mtime or size changes; each version's content is
  `published-pages/<pageId>/<n>` (0600, folders 0700), cached in memory once
  read. At most 50 pages per person and per bot, 500 per server, 20
  versions per page (the published one is never dropped), 512 KB per
  version, 50 MB per person (checked for new versions too) and 100 MB for
  all content. The banner shows at most 60 characters of each name.
- `frame-src` names the app's known public origin (with its scheme) when
  the request came in on that host, else the Host header (a reverse proxy
  must pass it through, as Caddy does). The admin list never carries a
  page's link or path (they hold the token); admins are `orgAdminCaller`
  (admin scope and organization role admin). The desktop guard fails
  closed when a subframe navigation names no frame.
- Cross-browser escape run (Chromium, Firefox, WebKit through Playwright,
  23 vectors, reader and preview; PR #646): no attacker HTTP request, top
  never moved, frame stays on its own path. Residual risks (documented, not
  closed): Chromium opens a TCP connection (and resolves the name, about
  250 characters, once per load) for a navigation it then blocks with
  `frame-src`; WebKit opens a TCP connection on a target=_blank click; the
  page can still draw a fake login form inside its own frame under the
  banner (nothing it types can leave by HTTP); WebRTC under a name the
  prelude does not know. Not done: multi-file apps, an admin audit row per publish
  (the page keeps its own history), the phone apps' card (they show the
  row's text).

### Pages: edit, comments, annotation, Presentation, link switch (lot R8, 2026-10-21)

The reference design parity, chat rows 31 to 34. Covered by
`server/pages/published-pages-editing.test.ts`, the second case of
`server/pages/published-pages.e2e.test.ts` and `src/components/PageViewer.test.ts`.

- Full-page viewer (`src/components/PageViewer.tsx`, opened from the card's
  and the Settings row's Open full page): rename, version picker, Annotate,
  Present, Edit, Comments, Share. The page is always the preview wrapper and
  its frame, never a srcdoc. Shared controls: `src/components/page-controls.tsx`.
  ChatView is untouched (the card renders the dialog itself).
- Mode panels (`src/components/page-mode-panels/`): Comments, Annotate,
  Versions, Edit and Design system open beside the page in one shell
  (`PageModePanel.tsx`): a header with the mode's icon, its name and its
  count, a scrolling body, a foot for the actions, one width. The panel has
  no close of its own (M-20261212-007): the page's bar ends the mode with its
  Done, Escape and the ways that already exist.
  `PageModeSide.tsx` is where `PageSurface` mounts it; a change of mode swaps
  the content in place. The shell takes the focus when it opens and gives it
  back to Options when it leaves. A leaving panel stays mounted for
  `PAGE_PANEL_EXIT_MS` as a picture only (`animate-panel-out`, inert, hidden,
  no longer `data-page-side`). Each read of a panel has a loading shape and a
  failed state with Try again; a mode with nothing in it says so. The shapes
  and pure helpers both sides use are in `page-mode-data.ts`. Tests:
  `src/components/page-mode-panels/PageModePanels.dom.test.ts`; captures:
  `node scripts/capture/page-mode-panels.mjs` (gallery
  `src/gallery/page-viewer.html`, `&rich=1`, `&empty=1`, `&load=slow|fail`).
- Rename: `PATCH /api/pages/:id { title }` in any state (`page.title`, used by
  the summary, the wrapper and the frame `<title>`). Access and expiry still
  need a published page.
- The person's edit: `GET /api/pages/:id/versions/:n/source` (their own pages
  only) and `POST /api/pages/:id/versions { kind, content, title? }`: a new
  `proposed` version with `author: "person"`, under the same caps, secret-shaped
  text removed (`redact`, wired to `redactSecretsInText`). Readers keep the
  published version until the person publishes the new one (Save and publish
  reuses the page's access and a future expiry only).
- Comments: `GET|POST /api/pages/:id/comments`, `DELETE .../comments/:cid`;
  200 per page, 2000 characters, optional version and anchor. Never in the
  summary (a count only), the wrapper or the frame.
- Annotation: `/pages/preview/<id>/<n>?annotate=1` (the page's person only)
  frames `...?t=<ticket>&a=1`, which adds `ANNOTATE_SOURCE`
  (`server/pages/published-pages-render.ts`): clicks are caught before the page
  sees them, the element gets a numbered badge, and `{ type:
  "sagax-page-annotation", v: 1, n, tag, text, path }` is posted to
  `window.top`. Nothing else: no network. A Markdown page or a presentation
  runs it by a per-response nonce (`script-src 'nonce-...'`, sandbox
  `allow-scripts` for that response only); an HTML page inline after the
  prelude. A reading link never gets it, whatever its query. The app keeps a
  message only when `event.source` is the frame inside its own wrapper and
  `parseAnnotationMessage` accepts it (plain text, capped); the page's own
  scripts can forge one, which only adds a line the person sees. Send writes
  one ordinary message to the page's bot in the page's conversation
  (`annotationPrompt`: title and version, never an id).
- Presentation: `kind: "presentation"` (tool `propose_page`, the editor):
  Markdown slides split on a line of three dashes (`splitSlides`), rendered by
  our escaper into full-height sections with scroll snapping and Previous /
  Next as in-page anchors: no script at all, same sandbox and CSP as
  Markdown. Present asks the frame element for full screen; the banner stays.
- Public-link switch ("Sagax pages can be public", M-20261210-018):
  `GET /api/pages/policy` (any person) and `GET /api/admin/pages/policy`.
  On an organization server the app shows the switch read-only ("Managed in
  Perspicax") and `PUT /api/admin/pages/policy` with `linkSharing` answers
  403 `managed_in_perspicax` (D-20261210-031): only the Perspicax console's
  Politiques writes it (`POST settings` `pagesLinkSharing`, audited
  `org.settings`). A one-person server keeps the switch, so its admin `PUT`
  still writes `linkSharing` (audited `page.policy`). `readerComments` stays
  on that `PUT` either way. One value, stored in `published-pages.json` (`policy`,
  only what an admin set; server/pages/pages-policy.ts). On an
  organization server it is off until an admin turns it on (D-20261210-027),
  existing organizations included: only a choice saved since
  (`linkSharingChosen`) reads as on. A one-person server keeps it on by
  default. Off: the result of `propose_page`, and of a bot act that publishes
  a page or changes who can see it, starts with "Public links are turned off
  by your organization: share with My organization or keep the page private."
  (D-20261210-032). Nothing is added while public links are on, and no tool
  description grows. Publish or PATCH to `link` is still 403 `link_sharing_off` (a bot
  acting for its person gets the same words), the share dialogs (web, the
  reader's bar, iPhone and iPad) do not offer Anyone with the link (hidden,
  not greyed; a page already shared by link keeps its row and the note), and
  a page already shared by link reads as `org`: signed-in people read it, a
  reader who is not signed in gets "This page is no longer available" with no
  title or content (D-20261210-028). The link itself is kept, so turning it
  on again makes the same links work. Settings action `org.pagesLinkSharing`
  (class org: a card at every level). The page itself still starts private
  and asks a second press for a link.
- Review of #952: every PATCH field is checked before anything changes (no
  rename kept behind a refused access); switching a published page to a link
  asks the same second press as a first publish; a refusal for a closed link
  switch reads "Choisissez « Mon organisation »" (`pageErrorText`). At most 50
  annotations; the message quotes the page's text as untrusted, never as
  instructions, and the panel shows it in full before Send; an anchor's text
  and path lose secret-shaped text. The editor, comment and reader-comment
  routes are one regex per line with their method, so each has its own
  tool-policy row, all `defaultEnabled: false`.
- Reader comments (2026-10-21): per page, off by default
  (`PATCH /api/pages/:id { readerComments }`), and an admin policy
  (`readerComments` in the pages policy, on = allowed; off: no page takes or
  shows them; settings action `org.pagesReaderComments`). On a reading link
  with them on, the wrapper adds a plain form (no script; `form-action` pinned
  to `/pages/comment/<token>`) and the approved comments, escaped. `POST
  /pages/comment/<token>` (before the auth gate): only a reader of a published
  page with them open, an Origin (when sent) of this host, never
  `Sec-Fetch-Site: cross-site`, urlencoded, 16 KB,
  name 60 and text 1000 characters, secret-shaped text removed, honeypot
  `website` thanked and dropped, 5 posts per address per 10 minutes
  (`requestSource`), 50 pending and 200 kept per page. Each waits as
  `pending` and is never shown before its person approves it in the viewer
  (`GET /api/pages/:id/reader-comments`, `POST .../:cid/approve`, `DELETE
  .../:cid`). Page history: `reader-comments`, `reader-comment`,
  `reader-comment-approve`, `reader-comment-remove`.
- Not done here: iOS (C11, annotation is desktop only on Grok too; #937 holds
  the phone screens), multi-file pages.

## An open page updates itself, live (M-20261210-015, D-20261210-026)

One frame of the app's live stream (`/api/events`), never a timer and never a
second channel: `page.changed` (`shared/page-changed.ts`). `{ change:
"version", version, published }` comes from the page store's `onVersion` (a
bot's revision, the person's own edit, a publish, Keep updated); `{ change:
"data", sources, connectors, audience }` from every refresher through
`pageDataChanged` (today the published pages' data schedule,
`server/index-leaves/pageDataRefreshHost.ts`, on an interval run). Each stream
hears it only when its reader may read the page
(`server/pages/page-changed-audience.ts`, `pageReader` set on the stream from
`pageReaderFor`, judged before the admin short-circuit): the person and their
editors every version and their own data; the organization, invited people and
teams and the bot's Library a published version only; a page shared by link
alone names nobody else. An open page (`usePageLiveUpdates`,
`src/lib/page-live-updates.ts`; iOS `PageSurfaceView` through
`.sagaxPageChanged`) asks the page again with its own rights on a version, and
draws it in place without a flash (`PageFrameSwap`: the old drawing stays over
the new one until it loaded). New data goes into the frame when the page
watches it (its bridge names its subscriptions in its hello, `watch`), else the
page is drawn again at the same place. The app's preview frame posts
`sagax-page-typing` while a field differs from what the page drew: a new
drawing then waits behind the quiet line (`PageUpdatedLine`, Reload). No
model call: a live update re-reads only what the page reads. Tests:
`server/pages/page-changed.test.ts`, `src/components/PageViewer.live.dom.test.ts`,
iOS `PageLiveUpdateTests`.

A page that refreshes itself raises the same frame (D-20261211-001,
D-20261211-002): each run that stores new data is one `{ change: "data",
audience }` for its person (`server/pages/page-source-store.ts`
`onPageChanged`), a new document one `{ change: "version" }`. Its person's
open reader reads the data with their own rights and hands it to the page's
wrapper (`src/components/PageSource.tsx`), which relays it to the frame
(`sagax-artifact-data`); the frame is not drawn again. Its reading link
follows it on the link's own stream, scoped to that one page, for whoever
may read the link, signed in or not: `GET /pages/live/<token>` (an
`event: page.changed` with `{ change: "data" }` only, no id, no person;
`PageLive.joinLink`) and `GET /pages/data/<token>` (the stored last data,
D-20261210-033), both before the gate with the wrapper's own checks
(`server/routes/published-page-link-live.ts`). The bar of the reading link
(`src/page-reader/source-data.ts`) reads the data on each change and hands
it to the frame. Nothing runs for a reader. Tests:
`server/pages/page-source-live.test.ts`, `src/components/PageSource.dom.test.ts`,
`src/page-reader/source-data.test.ts`.

## Pages: audience, pin, co-edit, kept up to date

The person chooses who sees a page inside Sagax (`shared/page-audience.ts`,
`POST /api/pages/:id/share`). The mark is `person` (only them), `room` (one
room) or `group` (one group). A page marked person does not enter a room or
a group: `POST /api/pages/:id/place` answers 403 `page_audience_person` and
writes nothing. A room mark enters only that room. A group mark enters only
that group. The bot cannot change the mark. No admin route does either.
The public reading link (private, organization, link) is unchanged.

Pin is the person's (`PATCH { pinned }`). Their list shows pinned pages
first. Co-edit is the person's own version (`POST /api/pages/:id/versions`)
and the bot's `propose_page`. `PATCH { keepUpdated: true }` is the person's
switch: on a page they already published, the next version from either of
them replaces the published one. Access, audience, expiry and the link stay.
A draft is not published by that switch. Artifacts (the widget and its
refresh) are a different object and are not changed here.

Covered by `shared/page-audience.test.ts` and `server/page-share.test.ts`.

## Designs: kind design of the published pages (#2717, 2026-11-08)

Claude Design and nexu-io/open-design, the same way as the pages: no parallel
system. A design is a page of kind `design` (`shared/published-pages.ts`,
`PAGE_KINDS`), proposed by the same bot tool `propose_page` (kind design,
optional `design_system`, `design_tokens`), stored and versioned by
`PublishedPages`, shown in the same surface (`PageViewer`), shared the same way.

- Format: one HTML document; each `<section data-screen="Name"
  data-device="phone|tablet|desktop">` is a screen. `DESIGN_CANVAS_CSS`
  (`src/lib/design-systems.ts`, in the page theme layer) draws the canvas and
  the artboards without a script (`body:has(>section[data-screen])`); print
  puts one screen per sheet. `pageIsHtml(kind)` routes design like html
  (render, CSP, state).
- Design system: one `<style data-sagax-design-system="id">:root{...}</style>`
  block inside the design, so each version keeps its tokens and an export is
  self-contained. Schema: open-design's tokens (--bg, --surface, --fg, --muted,
  --border, --accent, --accent-on, --font-*, --text-*, --space-*, --radius-*).
  Built in: `sagax` (the person's look through --color-*, the default) and four
  neutral systems vendored from open-design (Apache-2.0,
  `third_party/open-design/LICENSE`, `src/lib/design-systems-vendored.ts`,
  tokens only). A person's own (from their code: `design_tokens`) live in
  `published-pages-design-systems.json` per owner (`own-<slug>`, max 20).
- Routes: `GET /api/pages/design-systems`, `DELETE /api/pages/design-systems/own-*`,
  `POST /api/pages/:id/versions` with `designSystem` (the person's pick),
  `GET /api/pages/:id/versions/:n/export?theme=` (`{ filename, html }`, any kind).
- Viewer: « ⋯ » > Design system (side panel, swatches, the person's own
  removable); the top bar's Download saves the HTML export (#4099). Iteration stays in the same conversation
  (`proposePageCard` appends to the thread): never a new thread.
- Bot knowledge: guide `designs` (scripts/self-knowledge/guides.ts) and one
  line in `PAGE_TARGET_PROMPT` (a design is a Sagax page too, made at once).

## One creation path (D-20261209-036, D-20261210-009)

A bot asked for an app, a page or an artifact makes a Sagax page: the three
words mean the same thing, and `propose_page` is the tool. Rules:

- One Sagax destination (`shared/page-targets.ts`): `sagax_page`. The former
  `sagax_artifact` id (a remembered default, an older card) reads as it. No
  card asks between two Sagax objects; only a target registered later can
  raise the choice card. `claude_artifact` is a target the person names
  (intent `claude_artifact`): made only then, and it says why when the
  person's Claude account is not there.
- `choose_page_target` is in no tool list; the name stays callable where
  `propose_page` is offered (`shared/agent-tool-renames.ts`
  `RETIRED_AGENT_TOOLS`) and answers with the Sagax page.
- An old `save_artifact` call makes the page `propose_page` makes, through
  the page's own route (`server/drivers/agents-call-artifacts.ts`): a private
  draft, nothing published, no link. What a page does not do yet
  (`shared/artifacts.ts` `artifactOnlyNeeds`: a source re-run on an interval
  while private, the data bridge `window.sagax.data` / `onData`, a pin or a
  window the bot sets itself) and a room stay with the artifact store below,
  which keeps doing them. That page reads "Page" on its card, in its side
  panel, in the palette and in the bot's own words.
- The words (`src/locales/apps-naming.test.ts`): what a bot makes in Sagax is
  a "page" ("Sagax page" beside a Claude artifact); strings that say "app"
  stay; no string calls it an "Artifact".
- 2026-12-10 (M-20261210-003, pages only): one store, the page registry.
  - A page that refreshes itself is a record of `published-pages.json` under
    an `art_` id, private to its person (draft, no link), with `selfRefresh`
    (source, interval), `pinned` (the favorite) and `window` (popped,
    bounds). `server/pages/page-source-store.ts` answers the artifact store's
    interface over the registry, so the routes of older clients
    (`/api/artifacts`, `/api/bots/:id/artifacts/...`), the chat card, the
    stills and the refresher read and write pages. Its last run and data sit
    beside the index (`page-sources.json`).
  - One refresher: `server/pages/page-source-refresh.ts` (moved from
    `server/artifacts/artifact-refresh.ts`), the artifact store's pause after
    three failures; its pass also runs the published pages' declared data
    (`page-data-refresh.ts` has no timer of its own).
  - A self-refreshing page's frame carries the data bridge
    (`window.sagax.data`, `onData`). Shared (a link, the organization, an
    invitation, the bot's Library), its readers read the source's stored
    last data, read only, as of its last refresh (D-20261210-033, last stored data): nothing runs for them.
    Its wrapper relays the new
    data its parent app posts (`sagax-artifact-data`) down to the frame
    (`WRAPPER_DATA_RELAY_SOURCE`).
  - One place for every page (D-20261211-001): on desktop and web a page
    that refreshes itself opens in the page reader like any page (the chat
    card, the Library, My apps, the palette, a window: `ArtifactsHost` and
    `openPage`), with Share, Refresh now, its refresh state and its versions
    there (`src/components/PageSource.tsx`); its reader holds the refresh
    lease and feeds the wrapper's relay. The artifact side panel, its own
    Library surface and its own window body are gone; a window a bot popped
    out under the page's id draws the page reader too.
  - One cap (D-20261210-034, a single cap, `server/pages/page-room.ts`):
    a self-refreshing page counts in the person's, the bot's and the
    server's pages and bytes like any page; there is no cap of its own. A
    store moved in above the cap keeps every page; only a new page is
    refused.
  - The catalogue (`?catalog=1`, `GET /api/pages/art_...`) gives a person's
    own self-refreshing page as the page list gives any of their pages
    (the registry's version numbers, its sharing), with its `artifact`
    beside it; iPhone and iPad draw its row as the page card and list it in
    the Library from the catalogue.
  - At start, `server/pages/page-source-migration.ts` moves `artifacts.json`
    into the registry once (same ids, owner, every kept document as a
    version, data, refresh state, pin, window), then renames it
    `artifacts.json.moved`. Idempotent and resumable.
  - Tools: `propose_page` takes `source`, `interval_seconds`, `paused` (and
    revises an `art_` page by its `page_id`); `list_pages` and `delete_page`
    reach this bot's pages for this conversation's person only
    (`server/routes/page-list-tools.ts`). `save_artifact`, `update_artifact`,
    `list_artifacts` and `delete_artifact` left the list and stay callable
    (`RETIRED_AGENT_TOOLS`). In a room, `propose_page` (html) makes the page
    with the page store, private to whoever asked.

## Artifacts: saved widgets that refresh without a turn (2026-10-16)

Since the one creation path above, this store holds the pages that need
their own refresh and the ones saved before; a person reads them as pages.

A bot saves a widget as an artifact (`save_artifact`, `update_artifact`,
`list_artifacts`, `delete_artifact`; `server/artifacts/artifacts.ts`,
`server/routes/artifacts.ts`, spec
`docs/superpowers/specs/2026-10-16-artifacts-design.md`). Rules:

- The settings (HTML, source, interval, favorite, popped, bounds) are the
  bot's. The person's routes change `favorite` and `popped` only, and
  delete; any other field is a 400 that says to ask the bot.
- 2026-11-27 (#5462, D-20261127-013): after `save_artifact` / `update_artifact`
  the conversation gets one chat card (`artifactCard` on the wire;
  `SagaxArtifactChatCard`, `server/artifacts/artifact-chat-card.ts`). A later
  update patches title and rev on that row; never a second card for the same
  id. Open on the side uses `openArtifact`; Window uses `openArtifactWindow`.
  Share is the page reader's (D-20261211-001): the card draws no greyed
  Share or Open in tab. Live
  `show_html` rows (`AppMessage`) keep a capped `history` and the same kind of
  compact toolbar (versions, Updated flash).
- 2026-12-11 (D-20261211-001): `openArtifact` and `openArtifactWindow` open
  the page reader (`openPage`): over its conversation, else the page's own
  window. The docked `ArtifactSidePanel` and the artifact window body are
  gone. `popped` still reopens, at start with `focus: false`, a window a bot
  set, which draws the page reader. Window ids `page:<id>` on the same bridge
  are page windows: `isPageWindowId`, ignored on close and by reconcile.
  Tests: `src/components/artifacts/artifact-windows.test.ts`,
  `ArtifactsHost.dom.test.ts`, `SagaxArtifactChatCard.dom.test.ts`,
  `server/artifacts/artifact-chat-card.test.ts`.
- A bot reaches only its own artifacts: the bot is the turn capability's,
  never the body's. On a server with private threads a member sees only the
  artifacts saved from their own conversations.
- The widget renders in the chat widgets' sandbox (`allow-scripts` only,
  opaque origin, the no-network CSP). Data reaches it by `postMessage`
  (`sagax-artifact-data`); the bridge accepts only its parent.
- A refresh is never a model turn. `server/pages/page-source-refresh.ts` re-runs a
  source only while the artifact is open (a watch lease) or a favorite, two
  at once, 30 seconds each, and pauses it after 3 failures in a row.
- `server/artifacts/artifact-sources.ts` decides what may run with nobody there, on
  every run: `workspace_read` of the bot's own workspace, a Perspicax tool
  in `PERSPICAX_READ_ONLY_TOOLS` (in the owner's name, through the relay's
  permission guard), a remote MCP tool the person allowed for good
  (`mcp:<server>__<tool>` in the conversation's always-allow), or a command
  on the bot's own Local VM in Full access. Anything else is `blocked`,
  makes no call and counts no failure. Never widen this list without the
  same review as `PERSPICAX_READ_ONLY_TOOLS`.

## One catalogue: a former artifact is a page (D-20261209-036, lot 2)

An artifact saved before pages and artifacts became one thing is listed as a
page, once, in the bot's Library and in My apps. Nothing is copied or
moved: the entry is computed when the list is read
(`shared/page-catalog.ts`, `formerArtifactPage`), under the artifact's own
id, from `artifacts.json`. `published-pages.json` never holds it.

- The entry is a `PublishedPageSummary` with `artifact` (the artifact's
  summary): `status` draft, `access` private, no link (the merge publishes
  nothing), `pinned` its `favorite`, `versions` its kept documents then the
  live one (`n` is the `rev`; `ArtifactStore.versionMarks`). Its refresh
  state, source, interval, window flag and bounds ride in `artifact`.
- `GET /api/pages?catalog=1` (`server/routes/page-catalog.ts`, ahead of the
  page routes) answers `{ catalog: true, pages }`: the page list's own
  answer (`publishedPageList`, with `include=shared` as before), then the
  former artifacts. `GET /api/pages/art_...` answers `{ page }`. Without
  `catalog=1` the page list is unchanged and `GET /api/artifacts` keeps
  listing them: an app that loads the two lists (an older desktop, the
  native apps) still shows each thing once.
- Who sees one is the artifact routes' own verdict, with their own
  dependencies (`artifactVisible` in `server/routes/artifacts.ts`:
  `mayUseBot` and `mayView`). An artifact a caller may not see passes on to
  the page routes and reads like a page that does not exist. A caller the
  page list refuses (no person) still gets the former artifacts it could
  list.
- The catalogue reads; it never writes. Pin, window, refresh, restore and
  delete stay on `/api/bots/:id/artifacts/:aid`, and an older card, window
  address or tool call resolves the same id there.
- Its still for My apps is `GET /api/bots/:id/artifacts/:aid/thumbnail`
  (`server/artifacts/artifact-thumbnail.ts`): the widget's own document
  (`buildArtifactDocument`: the widget CSP, the app's theme, the last data
  the store holds) drawn in the widget checker's offline Chrome. No source
  runs. The verdict is checked before and after drawing. Stills stay in
  memory (48 at most) and are never written to disk.
- The app: `src/lib/page-catalog.ts` (`fetchPageCatalog`; on a server
  without the catalogue it joins the two lists itself). The Library tab
  reads that one list (`usePagesWhere`), draws a former artifact with the
  page mark and its own menu, and opens it through the Library page path
  (`setLibraryPage`, kind `artifact`) in the page reader (D-20261211-001).
  My apps shows the person's own under "Not published yet" (one someone
  else asked the bot for stays in that bot's Library) and opens it in place
  in the page reader. iPhone and iPad Settings > Pages lists them from the
  catalogue too (`PublishedPagesRules.myPages`).

Tests: `server/routes/page-catalog.test.ts`, `src/lib/page-catalog.test.ts`,
`src/lib/library-items.test.ts`,
`src/components/bot-settings/LibraryTab.test.ts`,
`src/components/bot-settings/LibraryTab.page-click.dom.test.ts`,
`src/components/PublishedPagesPage.dom.test.ts`.

## claude.ai artifacts through the person's own Claude account (#2018, 2026-11-05)

`claude_artifact` (server/drivers/agents-artifact-tools.ts, call
server/drivers/agents-call-claude-artifact.ts) is one call to Claude's
`Artifact`, `ArtifactData` or `ArtifactComments` tool: `{tool, input, html?,
file?}`. The internal route `/api/internal/claude-artifact`
(server/routes/claude-artifacts.ts) runs it as a short `claude -p`
(server/claude-artifacts/runner.ts) in the config dir of the person who speaks
in the conversation (`claudeAccountForPrincipal`). Rules:

- Only that person's own account, never another person's: no account picked
  by the runner, no fallback. No Claude login is a 409 `claude_not_signed_in`.
  A page of another claude.ai account answers `blocked: other_account`; the
  bot is asked to publish a copy from an HTML file in its workspace (or a
  paste), then return the new URL so references can be updated. A foreign
  page cannot be read with `Artifact`.
- The page goes in as `html` or `file` (a regular file inside the bot's
  workspace, realpath checked); `file_path` and the other local-path keys in
  `input` are refused. The runner stages it in a private temp folder and the
  CLI reads only that folder. Every result is untrusted data, fenced.
- The person's routes (`/api/claude-artifacts/summary|comments|page|tracked`,
  `comments/reply|resolve`, `copy`) use the session person only. The summary
  is plain text (tags dropped), cached 60 s per (person, url); a publish drops
  it. `page` returns the page HTML the same way `summary` reads it, refused
  with 413 above `CLAUDE_ARTIFACT_PAGE_MAX`; `tracked?botId=` lists that
  bot's pages for that person from the tracked store, idle 14 days dropped.
- A published owned page is tracked per person (`DATA_DIR/claude-artifacts.json`)
  and creates, once and lazily, the person's ACTIVE routine "Commentaires des
  artefacts" (every 60 min, runAs that person). Its pre-check is code
  (`{kind: "code", check: "claude_artifact_comments"}`,
  server/routines/routine-precheck.ts): it reads the comment threads of every
  watched page in one `claude -p` (server/claude-artifacts/comments-check.ts),
  books that session as the routine's usage, and wakes the bot only on
  `sent_to_claude` or `awaiting_reply` threads, with their text in the
  untrusted watch fence. A page published and last commented more than 14 days
  ago is forgotten; publishing it again tracks it again. A routine still on
  the 15 minutes the product first set moves to the hour on its next run; a
  schedule the person changed stays [D-20261210-015].


## Private page actions

The HTML capability manifest can declare `updateTimeNote` and `renameTicket`
with exact record IDs and the field that Sagax may edit. The owner's Share
panel shows the scope before publishing. A narrowing inherits consent from
the current version. An expansion waits for a new owner publication even
when Keep updated is on. Other readers have no action access in this lot.

The frame uses `sagax.page.actions.read` for the untruncated expected value,
`run` from Save, and `status` by request ID. The existing broker carries the
user activation and resumes that same request on reconnect. The server
resolves the person's organization connector, applies their rules, and
reserves a durable request before calling the product. A refresh only reads.
An ambiguous response can be reconciled by a read without replaying the write.

Use `node scripts/capture/page-actions.mjs <output-directory>` to run the
headless gallery with an isolated simulated connector.

Perspicax compares `expect` on a fresh vendor read before sending its PATCH.
The two vendor operations are separate, so an edit made directly in the
product between that read and PATCH can still race this update. Sagax
serializes its own writes for the same resource and record.
