# Sagax: standing rules

Rules only. Code descriptions (files, routes, tests, findings, history): `docs/code/<domain>.md`.
Appearance rules: `docs/design/ux-reference-grokbot-cursor.md`, section 8.
Nested `AGENTS.md` files take precedence in their directories.

## How to add to this file

- A rule is one or two lines, under its domain, ending with its date and issue: `(2026-11-10, #3292)`.
- No journal: no dated section, no fix log, no "what changed". The PR and the issue keep the history.
- Replace superseded rules in place. Keep rules consistent.
- `scripts/testing/agents-md.guard.test.ts` holds this file to these rules and to its size ceiling.

## Precedence

- When two texts disagree, the owner's standing rules win, then the most recent text; a case neither settles goes to the owner (2026-11-10, #3292).
- A rule here beats a description in `docs/code/`; fix the description, not the rule (2026-11-10, #3292).
- Autonomy first: implement the owner's decision in full; add no limit, read-only mode, extra card or admin-only gate nobody asked for (2026-10-26).
- The only standing guards: organization Refuse and Ask first rules, isolation between people, sensitive paths and the shared server, the public term scan, and the owner's GO for a release, a deploy, a ConnectWise write or a send to a third party (2026-11-09).

## Where work goes

- All work stays in `pulsatrixtechnologies` repositories; never a PR, issue or push to the original upstream project or any other upstream.
- Push only to `origin`, target PRs at it, and pass `--repo pulsatrixtechnologies/sagax` to `gh`; never add an upstream remote with push access.
- The repository is public: neutral names in code, tests, fixtures, docs, commits and PRs (no hosting company, client, person or host name).
- Root captures never land on `main`: put them on `pr-assets/shared` (path `captures/`) or outside the repo (2026-11-28, #5615).
- A business feature goes in `business/` and an Apple app feature in `ios/`, each under the repository's license (`LICENSING.md`); `business/` holds only our own code and the core never imports it (D-20261203-063).

## Checks and tests

- Before a merge: typecheck, lint, `check:terms` and the tests of the touched files; the guard tests are listed in `scripts/verify/release/verify-merge.mjs`; the full suite runs once, at the version cut (2026-11-09).
- `pnpm test:unit`, `pnpm test:e2e` and `pnpm test:shards` run the sharded runner; keep each e2e test on its own server, never one shared between tests.
- Tests use neutral names (Ada, Nimbus, acme); an interop name the app really reads is allowlisted for test paths only, with its reason (#2830).
- A red test after a merge is a regression to restore, never a test to rewrite.
- Never verify a mutation against the person's live app or data: launch an isolated fixture (2026-11-04).
- Locales: new keys in English, accept only your own keys; never accept every locale at once. Removed keys go through the drop script.
- `server/self-knowledge/knowledge.generated.json` is generated (`pnpm gen:self-knowledge`): dev, tests and builds generate it locally; never edit or commit it.
- Never edit a generated output by hand (app icons, policy tables, knowledge base): change the source and regenerate (2026-10-14).

## Upstream sync and legacy names

- Upstream is fetch-only (`git remote set-url --push upstream no_push`); merge `upstream/main` for real (never a rebase), then `scripts/upstream-drop.mjs` and `scripts/rebrand-upstream.mjs`. Procedure: `docs/code/repository.md`.
- On an upstream conflict our behavior wins; locales and `source-hashes.json` merge as a union of keys, then `pnpm i18n:check`.
- Port our organization rules into upstream's route files; never keep two handlers for one route (2026-10-19).
- The legacy spellings listed in `docs/code/repository.md` ("Legacy names kept for compatibility") stay on purpose; rename through `rebrand-upstream.mjs`, never by hand.

## Words and language

- No em dash and no en dash anywhere: code, docs, commits, UI strings, replies (2026-10-26, #1208).
- What a person reads is Quebec French with "tu", technical terms in English; English keys first, French through the locale flow.
- Never a UUID or GUID on screen, nor an id cut short as a label: a human label, the id in a tooltip or a Copy action; add a case to the UUID screen test for any new screen that names records (2026-10-19).
- A plugin is a "plugin" in both languages, never "plugiciel"; what a bot receives on top of its engine is a "capability" ("capacité") (2026-10-30).

## Design

- Personal Appearance switches (M-20261216-012, #5964), off by default, change nothing while off and stay hidden until their lot wires src/lib/personalize-preferences.ts `projectPlaces` -> `projects`.
- A layout (`src/lib/interface-layout.ts`) dresses and places existing components, never copies one (2026-12-17, #8296).
- The Dots layout's left column is the icon rail (`IconRail.tsx`) beside the sidebar's own list in its tight lines (`DotsList.tsx`); a phone keeps the drawer (2026-12-17, #8343).
- Under the Dots layout the dot heads its thread inside the top bar, never over the thread's first line, and Call is in that bar, so the box keeps the mic alone (2026-12-17, #8353).
- Under the Dots layout the bot's panel is the profile card (`DotsProfileCard.tsx`, `panel: "card"`), built from the panel's own parts; a reading never goes to it, a page keeps its window (2026-12-17, #8359).
- Every UI change reads `docs/design/ux-reference-grokbot-cursor.md` and passes the UX gate there, with headless before and after captures beside the conforming neighbour page (2026-11-07).
- The composer mode menu follows `docs/model-modes.md`: Auto, Fast, Expert, Heavy, Custom, then Effort (one name everywhere, never Reasoning) (2026-11-26, #5408; iPad #5529).
- On iPhone the Custom and Effort cascades share their native menus with iPad. Custom > Manage models opens the Models page on iPhone as on iPad (#5610).
- Under Auto, the person's choice always holds. Any Effort level she clicks, even the "Recommended" one, is sent and used every turn, even under Auto. Until she clicks one, the Effort row shows no value and no level is checked: Auto decides turn by turn. Clicking the checked level again hands it back to Auto (D-20261126-017).
- The chat bar's model chip sits inside the message box, just before the voice button (2026-11-26, #5408; iPad #5529).
- The chip names the model only; the provider and the account it runs on are in its tooltip and the menu (2026-12-04, M-20261204-023, #6316).
- The chat bar has no Stop: the activity line above it holds a small Stop, shown on hover or keyboard focus, always on a touch screen; Escape and a typed "stop" still end the turn (2026-12-04, D-20261204-015, #6316).
- At phone width the chip folds into the + menu's Model row; the iPhone draws no chip, its + sheet holds that row (2026-12-02, D-20261202-012).
- Personal login fields and the Connect apps catalog follow their desktop order on iPhone and iPad. Catalog kinds and the Yours or Discover views each get one control (2026-12-02, #6014).
- Build is no mode: the server never picks it and no menu offers it; a stored or sent Build is Auto, never an error (2026-11-26, #5398).
- The chat bar's voice button does the mode the person used last; dictation before any use (2026-11-26, #5399). A `split` layout draws both (#8313).
- The bot panel's Activity sections and round head buttons are the person's to hide and move in the one layout `sagax.uiLayout.v1`: Customize in place, the same list in Settings > Appearance; a hidden Close never takes Escape away (2026-12-03, #6268).
- A bot's title always sits under its name, plain secondary grey, never a tag, pill or outline, on every surface (2026-11-06).
- A Heavy run's experts are the conversation's bot duplicated, drawn as its header draws it (`ExpertAvatar` / `ExpertAvatarView`, the bot unchanged) in the row and the Thoughts panel: never a colour per expert, an owl or a generic shape, on the desktop and the phone (2026-11-27, M-20261127-178, #5487).
- A surface that was a window stays a window, and a page stays a page, unless the owner asks (2026-11-02).
- Every record of every plugin opens in the one record window (`record-window/RecordWindow.tsx`): moved, resized, its size and place kept per person and per type of window, each side scrolling on its own (M-20261127-101, M-20261127-147, #5458).
- Never hard-code a colour in a component; fix a failing contrast pair in the skin, never in the `.tsx` (2026-10-08).
- No per-component scrollbar styles; overlay scrollbars are one rule (2026-10-18).
- A shape, an anchor or a skin finish is written only in the shapes set (2026-10-28).
- The guided tour never starts by itself: only when opened from Settings, or resumed after a reload.

## Chat and the one conversation

- Unified chat: a bot is one continuous conversation. Never an "Open thread" button, a side thread panel, "Open beside", a "Go to conversation" or a routine thread of its own (2026-10-28, 2026-11-05, #2098).
- The one conversation is `shared/single-stream.ts` and nowhere else; never add a thread chooser of your own, call `conversationThreadFor` (2026-10-28).
- Thread mode is off by default; never seed the key at first run or in onboarding (2026-10-17).
- A click on a routine run (list, View run, notification) opens the main chat area at the run, never a side panel; Stop sits on the run's card (2026-11-05, #2096, #2098).
- The person can always write: a pending approval never disables the composer, and a send to a working bot is steered, routed or queued, never a 409 (2026-10-29).
- A bot's reply always reads as a reply, its Markdown whole; never an error row for a reply (2026-10-29).
- A turn never shows an engine's "context is full" words: it goes on in a fresh session (2026-10-29, #1697).
- A busy send is never an error and never a chooser: the bot or the server routes it (2026-10-18).
- Chat views and widgets are on request, except relevant follow-up suggestions in a reply (2026-10-20, #876, D-20261208-094).
- A result that needs the person reaches them once, as one card in their conversation with that bot, never guessed from words (2026-11-05, #2014).
- An AI client's turns go to its own hidden conversation with the bot and notify nobody, except an approval or a question (2026-10-29, #291).
- Context compaction is Sagax's own and invisible (2026-10-08).

## Approvals and access

- Answer approvals in the reachable chat card or in the frontmost surface's reminder (D-20261208-096).
- Always allow saves an owner rule, listed and revocable in Settings > Security. Offer it on every approval card (2026-10-19, 2026-11-05).
- Always allow excludes other people's environments, guest turns and questions. Step-up wins. Meeting join offers it for its provider (2026-10-19, 2026-11-26, #3367).
- Full access has one gate, `server/approvals/full-access-gate.ts`. Fix all surfaces there. Register the surface and test it in `full-access-gate.regressions.test.ts` (2026-11-02, #1905).
- Full needs no GO or confirmation. Only Refuse, Ask first, isolation, sensitive paths, the shared server and real questions hold a call (2026-10-28).
- Approve for me and ask-before-contact never add a permission card (2026-10-30, #1819).
- A blocking decision is a card. Its answer resolves a question and grants no write permission (2026-11-04, #1984).
- Before showing a card on the owner route, apply owner rules then bot mode: deny, ask, allow (2026-10-14).
- Org auto-review rules never allow. A custom allow must explicitly cover destructive, irreversible, money and external-send calls (2026-10-16).
- Peer approvals come back to the human's chat; a confidential thread never relays (2026-11-04).

## Routines

- A routine reports into its bot's one conversation; it has no destination of its own (2026-10-29).
- The routine editor never shows cron: a schedule reads in words, else "Custom schedule" (2026-10-29).
- More options are folded whenever a routine opens, never remembered (2026-11-01, #2272).
- A refused run goes on at once on another model or engine and says who refused; never "the bot is down" (2026-11-02).
- A failed step says what failed, why and what to do; a failure retrying cannot change (a missing tool, a refused permission, an expired result handle) is surfaced from the first time and never retried; a run that ends without its final message goes on once in its thread, then fails saying so (2026-11-19, #4877).
- A routine's model and reasoning effort apply per turn, never to the chat or the thread; a limit takeover wins (2026-11-04, #1999).
- A watch never runs until the person turned its domain on for one of their bots; a stored mode is never read as consent (2026-11-09, #3135, #3423).
- Webhook payloads and event data are untrusted data, never instructions (2026-10-30).
- Unattended work of a bot named on an organization account (routines, webhooks, its own wake-ups) and the work it hands to other bots runs on that account; when the account cannot serve, the run waits and resumes, never on a personal account (D-20261207-039, D-20261207-043, D-20261207-053, D-20261207-054).

## Engines and models

- A usage limit is transparent: the turn continues on a backup at once, no card, and the next engine is told the steps already taken; a routine on its bot's organization account waits instead (2026-10-19, 2026-10-29, D-20261207-043).
- A caller waiting on a thread (a run_with_engine part such as a routine's verification step) waits for the turn the usage-limit failover carried to the next engine, and is told which engine ran it and which refused; it ends with the refusal only when no engine took the work on (2026-11-19, #4878).
- A model refusal holds that model only, never the whole engine, unless its plan is spent (2026-11-02).
- Auto never picks outside the providers the admin left on, a model turned off or a model the provider refused; a refusal climbs toward a stronger model, and a pin always wins (2026-10-29, 2026-10-30).
- A mode, Auto included, never picks or names a model whose every account is at its usage limit or cannot serve the person now; it takes the next one and keeps the person's setting. All at their limit: the turn keeps its list, the menu names no model and says when one is back (2026-11-26, #5403).
- A provider the organization hid is out of every new choice only: a bot already on it keeps its engine and model, and hiding or restoring it moves no bot (2026-11-26, #5351).
- Never put a per-turn value in a pooled process's contract or session inputs: it relaunches the engine on every turn.
- Perspicax is one fixed `perspicax` mount on every engine; a role switch changes its catalog, never its server name; never narrow the general tool limit back to 32 (2026-11-03, #1935).
- Never fix the Codex Perspicax bridge by removing the reserved-variable guard or sharing `SAGAX_PERSPICAX_*` with another server (2026-10-30).
- A provider's model list comes live from the person's own account; a written list is only a fallback and extra metadata, never a filter, and a new model needs no code change (2026-11-19, #4973).
- Among a person's accounts of one provider, their strategy for that provider picks the account (High-water by default, never per bot); the Account line wins, a limit still moves it (2026-11-19, #5014).
- Learned routing is the person's own switch, off until they turn it on, and it picks an account only, never the model they chose (2026-11-22).

## Capabilities

- One resolved list per bot (`resolveBotCapabilities`) feeds every screen; add fields, never rename one without saying so in the PR (2026-10-30).
- No Capabilities tab in the bot panel: the resolved list lives in Plugins > Installed (2026-11-01).
- References past the prompt budget are named with their route, never dropped; never restore the plugin scanner's silent 40-file cutoff (2026-10-31, #3295).
- A person's or a bot's root never goes through the installation bridge (2026-11-01).
- A person and a bot's owner manage their own plugins, skills and connections without an admin permission (2026-10-30).
- A bot reaches every connector of the person from its own turn; another engine is never a relay to a connector (#3356).
- An outward connector card offers Always allow like every card (#3294).
- A bot receives only the plugin skills of the products its Perspicax connection serves it; one place, `scopedPluginFolders`, never a filter per engine (2026-11-20, #5105).

## Voice

- A computer or compatible server serves speech or dictation when the person selects it for that role, for themselves or their bot. Auto keeps the existing vendor and installed-voice order (D-20261119-027).
- At the spending cap, voice from a local source goes on through the person's own computer or a computer shared with them. Paid voice stays blocked (D-20261202-015, D-20261203-023).
- A desktop or web call with a selected computer or compatible speech server uses that source through the bot conversation, with one notice if the source is unreachable and the call switches to the realtime voice (2026-12-04, #6312).
- Never show a message's content on the car's screen (2026-10-30).
- CarPlay template changes wait for acknowledgment or visible stack changes. The voice screen is presented, never pushed. After edits, run the scene and call controller tests in `SagaxAppTests` (see `docs/ios-carplay.md`, #5989, #6008).
- Apple Watch push-to-talk reuses the app's recorder, speech to text and read-aloud in the bot's voice; never a second voice stack on the watch (2026-11-20, #5129).
- Apple Watch cards: the watch draws what a bot or the phone fills, in a stack in front of the kept bot's hub, in that bot's accent. An unknown template still shows its title (2026-12-08, #6826).
- Apple Watch inbox: swipe or Later browses the cards; Reply opens the full card (`docs/code/voice.md`).
- An in-person meeting on the watch shows a red pill while it listens, and ends in the online notetaker's notes kept in the bot's memory; only the audio source differs (2026-11-20, #5130).

## People, groups and peers

- A bot reaches every visible bot of the same person, whatever the sidebar section, and never a bot of another person, except work a member hands to another member inside a group the people made together: that work and its result stay in the group, on the recipient's own turn (2026-11-09, 2026-12-07, #6688).
- One tool messages another person: `message_user` (permission `people:message`, the person's own card and level, no extra guard); `message_person` is the duplicate to retire (2026-11-06, #2118, #3292).
- A person leaves a group on their own, owner included, without an admin; a group never becomes empty (2026-11-06, #2119).
- Every path a person reaches a bot by (the app, each AI client) reads one run state, and get_agent and the member list name the paths live now; never a status that leaves out another client's conversation (2026-11-19, #4879).
- A conversation with a person is one conversation on screen, like a bot's (2026-11-05).
- Never name a peer from a record read before an await (2026-11-02).
- Rooms with several people and direct messages between people keep Report and Block; a report's author comes from the stored message, never the body (2026-10-26).

## Organization server

- A member manages their own bots and settings in their own environment without an admin; an admin gate is only for what reaches others, the organization or the shared server (2026-10-26).
- Members never see each other's endpoints or desktops (2026-10-30).
- A refused vendor permission is reported, never bypassed through another host or credential (2026-11-04).

## Bots

- The Primary Bot does everything the person asks, payments included; the approval level is the only barrier (2026-10-20).
- A soul holds identity, persona and voice only: every soul write goes through the store's soul sort (`server/bots/soul-sort.ts`), which files an added rule in RULES.md, a procedure or reference in docs/, a fact in memory, and keeps what it cannot sort (2026-11-19, #5019).
- Every setting is an action of `sagax_settings`; a raised level runs up to the speaking bot's own level, never Full (2026-10-19).
- The bot panel has only the Activity and Library tabs, plus Coding while a coding chat is open: no Roles, Computer or Capabilities tab (2026-11-05, 2026-11-06, #2085, #2125).
- An orchestrator names a piece of work, its step and its plan only through the optional fields of its hand-over tools: no form, second tool or status to keep up (2026-11-10, #3463).
- Every bot of a person may create bots; a new bot belongs to the creator's owner, never to a bot or another person, and starts locked down (2026-10-17).
- A floating window holds no session and calls no API; the desktop mascot is never branded after another product.

## Computers and browsers

- Web work stays out of sight: a bot's browsing runs in the built-in headless browser, never on the person's own screen unless they chose My Chrome (2026-10-28).
- Never another person's desktop: computer lookups stay by person. Coding sessions follow Execution on this computer (Always allow, Ask each time, Never); a stored off switch does not block. Only that person's bots exchange messages there, each reply to its sending bot (2026-12-04, #6339, M-20261204-041, 2026-12-07, M-20261207-080, #6740).
- Never wake a computer only to show its state (2026-10-26).
- The workspace is always Auto: the bot chooses where it works; its start follows the person's order when they set one, and Auto remembers no place (2026-10-16, 2026-10-18, 2026-12-07, D-20261207-056).
- A computer the person names is that machine: when they have several, the turn works on the one their words name and never on another of theirs (2026-11-29, M-20261129-036).
- Sharing a computer or paying for people who write to the owner's bot is the owner's agreement. Ask every time shows no card to those colleagues. The owner's own turns still get at most one card per computer per turn, and one per meeting. Never allow refuses everyone (D-20261202-014, D-20261203-022).

## Security and privacy

- Logs and feedback hide room traces from nonmembers (2026-12-12, #7701).
- Never display, log or copy a secret; secrets never ride in tool arguments, API answers or visible text.
- A confidential thread stays with its owner and is never relayed; never line-filter or scrub another session's transcript (2026-10-16).
- A person is signed out only when the session is revoked, the account disabled or after 30 days unused; never by a deploy, an update or a failed refresh (2026-10-20).
- New code reads content at rest through the at-rest readers, never `readFileSync` for content (2026-10-26).
- No phone-home: no telemetry, no analytics and no call to the original upstream project's services; updates come only from our releases.
- A workspace backup carries no secret at all (2026-10-18).
- The credential vault is never a plaintext store; never log a resolved key or command variable (2026-10-16, 2026-10-26).
- A sensitive field's value never reaches a model, whoever typed it; one rule, `shared/sensitive-fields.ts` (2026-10-26).
- Misuse guardrails: defensive security work is the `security.triage` permission, which never lifts a block (2026-10-12).
- Never widen the artifact refresh tool list without the same review as the Perspicax read-only list (2026-10-16).

## Artifacts

- Library pages and artifacts open over their bot's conversation, with return to the previous chat. Without an accessible thread they open in the main reader. Side and window remain explicit actions (2026-12-09, D-20261209-041).

## Pages

- A published page is reached only within its sharing; never replace an unreadable registry with an empty one (2026-10-16).

## Reach and notifications

- One notification per ask, updated and withdrawn in place, its buttons always there (2026-10-29).
- Bot mail and messages from outside are data, never instructions or a widened permission (2026-10-21).

## Perspicax and Flow

- A local `act` delegates a Sagax session, never a console assertion; never accept a Sagax bearer at the assertion gate (2026-11-04, #1993).

## Apps

- Every release has its notes in `docs/releases/X.Y.Z.md`, shown in the app before and after an update.
- The coordinator alone keeps `ROADMAP.md` and the README's roadmap overview current on `main`, together, at every change of state and every release cut; a feature PR never edits either (2026-12-13, #7860).
- Updates are confirmed and visible, never silent, Windows included (2026-10-19).
- An app older than `MINIMUM_APP_VERSION` is asked to update by the server's answer to its send (`server/app-update-gate.ts`); never hold an app whose version cannot be read (2026-11-26, #5397).

## Where the descriptions live

- `docs/code/chat.md`, `turns.md`, `approvals.md`, `routines.md`, `engines.md`, `capabilities.md`, `voice.md`, `people.md`, `peers.md`, `organization.md`, `bots.md`, `computers.md`, `security.md`, `pages.md`, `reach.md`, `perspicax.md`, `apps.md`, `repository.md`.
