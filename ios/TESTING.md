# Testing the Mobile app locally

The automated stages have been run on a Mac and simulator, and the network
stages on an iPhone. Keep this as the runbook for the next machine and release.

Stages, cheapest signal first. Each one is worth completing before starting the
next — a Swift compile error found in stage 1 costs a minute, the same error
found while chasing a Bonjour problem on a phone costs an hour. Stage 5 is the
way out when the network itself is the problem.

## What you need

| Stage | Needs |
|---|---|
| 1 — core tests | a Mac with Xcode command line tools (`xcode-select --install`) |
| 2 — desktop half | + Node 24+, pnpm, and one agent CLI (`claude`, `codex`, or `grok`) signed in |
| 3 — simulator | + full Xcode and XcodeGen |
| 4 — end to end | + an iPhone on the same Wi-Fi as the Mac |
| 5 — off this network | + Tailscale on both, same account |

Stages 1 and 2 are worth doing even if you never get to a phone: stage 1 is
where the Swift errors are, and stage 2 exercises the Mobile app sidecar listener the
desktop app now ships.

---

## Stage 0 — get the code

Use current `main` after the Mobile app lands. While reviewing the feature PR,
GitHub CLI can create the correct local branch:

```sh
git clone https://github.com/pulsatrixtechnologies/sagax
cd sagax
gh pr checkout 161        # omit after the PR is merged
```

Sanity check — `ios/` and the Mobile app sidecar should be present:

```sh
ls ios/Sources/CompanionCore companion/src/devices.ts companion/src/mdns.ts
```

---

## Stage 1 — the core compiles and its tests pass

No full Xcode, simulator, or phone is required. This is the cheapest place to
catch wire-model, parser, and state-fold regressions.

```sh
cd ios
swift build
swift test
```

`Sources/` is the only product `swift test` builds; `App/` is compiled in
stage 3.

A trailing `Test run with 0 tests in 0 suites passed` is expected and not a
problem: that is swift-testing finding none of its own tests, because these are
XCTest.

**What passing means.** The decoding tests read
`Tests/CompanionCoreTests/Fixtures/*.json`, which were captured from a real
running harness. Green means the client agrees with what the server actually
sends — not with anyone's memory of it.

If a decoding test fails while the others pass, suspect the fixture is stale
before suspecting the model: re-capture with
`node scripts/capture/companion-fixtures.mjs` from the repo root and read the
diff.

### Native chat latency (#6102)

Launch the app with `-measure-chat-latency` and filter the local unified log to category `chat-latency`. Capture one send at a time. Each `send` starts a sample. Times on the client are monotonic milliseconds since entry to Send. The first acknowledgement is a display refresh with the busy composer or the outgoing bubble in view. First received is the first assistant text containing a non-whitespace character. First visible is the first display refresh at which the live or settled answer view intersects the window and its clipping ancestors. This is a view-level measurement. A missing milestone means it was not observed.

Use the same provider, model, bot, initial transcript and prompt on iPhone, iPad and Desktop. Restore the initial conversation before each comparison. Record separate samples for a new topic, the next turn, and a long history. Keep loaded row counts and pagination comparable. Collect both explicit `engine=cold` and `engine=warm` from the server's existing turn timing. Missing engine state stays unknown. Server queue, engine startup, first response, first word and total times keep their server origins.

Repeat with streaming replies on and off, then across a resumed connection and a forced hydration. The first received source identifies live SSE, replay through the hello cursor, a fleet snapshot, or a history fetch. The native chat does not periodically poll. A buffered reply can arrive whole from live SSE. Keep these samples separate when comparing #5922 and #6033. Only the diagnostic category contains the measurement records. It emits stage names, counts, fixed labels and milliseconds.

**The main thread's stack when a chat opens (#3108, #4767, #5159, #5169).** 0.8.71,
0.8.153 and 0.8.167 crashed the instant a chat opened: "Thread stack size
exceeded due to excessive recursion" on the main thread, whose stack is 1 MB
on a phone. Our own frames were a few percent of it; the rest was SwiftUI's
layout recursion, as deep as the layouts nested above the transcript. Every
modifier whose body branches (`@ViewBuilder` with `if #available`, `if` or
`switch` around `content` or `self`) nests one more stack, and the chat screen
chained `.onValueChange` 32 times above the transcript, branched. It is one
`onChange` on every OS now. Those 32 calls, and the three `onValueChangePair`
beside them, sit on a clear sibling of the screen (`observeBeside` in
`ChatView.swift`), so they are not layout levels above a row. A bot's widget
tree is drawn within `ChatWidgetNode.maxDepth` so a card's shape stops adding
levels too. The nine tenths budget below is unchanged until a new measure
of `rowBodyDepthBytes` says the margin grew. #5169 asked for that measure on
2026-11-27: it came, the margin is about 165 KB of a phone's 1 MB, half of the
stack sits below what one row's body already costs, and what came down is the
row body's own budget, held in `ChatOpenStackUITests.rowBodyBudget`. Three
checks hold it:

- every PR: `scripts/testing/ios-modifier-chain.guard.test.ts` (a guard test,
  no Xcode): `onValueChange` stays one modifier type on every OS, a new
  conditional modifier helper is refused unless listed with its reason, a file
  applies those helpers three times at most, and one file chains
  `onValueChange` forty times at most (the chat file holds 35 today, 32 of them
  in a row above the transcript; the measure below is the real budget, this
  only catches a runaway chain early);
- before every TestFlight archive: the measure itself, headless (no window,
  a throwaway simulator), optimized like a Release:

  ```sh
  scripts/check-ios-chat-stack.sh
  ```

  `ChatOpenStackUITests` opens a long conversation of rich rows (every store
  preview card, nested callouts, a bot card nested 40 deep) and 2000 plain rows,
  and fails when the deepest point the main stack reached
  (`MainStackProbe`, `-stack-probe`) passes nine tenths of a phone's 1 MB
  (943 713 bytes). Measured on 2026-11-27 on the current `main`: **886 408
  bytes for the 2000 plain rows** and **852 152 for the 600 rich ones**, against
  the 1008 KB a phone crashed at, so a phone has about **162 168 bytes of its
  1 MB left** and 57 305 bytes under the budget. Two runs of one tree differ by
  a few thousand bytes, so read the number as plus or minus 5 KB. A single
  transcript row's body draws **664 089 bytes** deep (a rich one 629 833), and
  that number now carries a budget of its own, two thirds of the stack:
  everything a message shows stacks on top of it.
  The measure builds with `STACK_MEASURE` (see the script above), which
  compiles out the `#if DEBUG` layout probes of the transcript: a metrics probe
  above the list, one parity probe on every row, the call-debug panel. A phone
  runs Release, where those levels were never in the tree, and the test refuses
  a number from a build that carried them. That is honesty rather than margin:
  the same build with the probes in read 883 320 and 853 288, so the 2000
  parity probes of the measured conversation cost nothing that shows. They are
  compiled out so the number cannot drift when a probe grows, not because today
  they weigh anything.
  **Half of the 1 MB is not a reachable target, and the same run says why.** At
  the deepest point a row's body sat under 697 frames, and 2 of them are ours:
  `MainStackProbe.noteRow` and `MessageRow.body`. The other 695 are AttributeGraph
  and SwiftUICore, walking the layout down from the window through 85 nested
  attribute updates of about 7 813 bytes each; 63 of those frames are the
  preference machinery that every background, overlay and presentation above a
  row feeds. So each level the screen nests above the transcript costs about
  7 800 bytes, and it is Apple's frames, not ours, that hold the stack: 664 KB
  is what one row costs before its content is drawn, more than the 524 288 bytes
  half of the stack would leave. The goal here and in `docs/releasing.md` stays a
  goal, the applied budget stays nine tenths, and the row body's own budget took
  the only number that could come down (#5169).
  What is left to take, in the order it is worth: the nine presentation
  modifiers every message row carries (`MessageRow.swift`: a context menu, six
  sheets, an alert and a confirmation dialog), then the four `AnyView` the chat
  screen erases its body with. Each presentation is one more attribute update in
  the chain, so about 7 800 bytes: the nine of a row are worth in the order of
  20 to 30 KB of stack per row laid out, read off the frames above rather than
  measured. The applied budget, nine tenths, has 57 305 bytes of room over the
  measure of 2026-11-27, and that is the margin those two jobs can grow. Both
  change how the screen presents, so they wait for a human decision
  [D-20261119-030], not for an agent.
  **Measured again on 2026-12-24 (#10640, iOS 27.0 simulator).** The stack under
  a row's body is one run of frames whatever the tree: 87 nested attribute
  updates, 54 of them the preference chain the first frame of the push pulls
  (`UIHostingController.configurePreferredTransition` asks the pushed screen
  for its preferences, and the lazy stack lays its rows out inside that pull).
  Each sheet, cover, alert or picker chained on the screen is one
  `HostPreferencesTransform` level of that chain, and `ChatView.body` chained
  fifteen. Twelve of them, and the two of the lifecycle seam, now hang on the
  clear sibling that holds the observers (`observeBeside(_:presenting:)`): they
  open the same way, from the same place in the environment, and are no longer
  between the window and a row. Three stay on the screen: the record sheet (it
  zooms out of its card), the delete dialog (on the iPad it points at the
  screen) and the dev pods panel (an inspector on the iPad). A row's body went
  from 700 153 to **687 801 bytes** (2000 plain rows) and from 704 345 to
  **691 993** (600 rich rows), under 633 frames instead of 717; a chat open
  from 937 064 and 941 256 to 924 712 and 928 904. One level of that chain is
  worth 882 bytes, not the 7 800 an average over the whole stack suggests: by
  that count the nine presentations of a row would be worth about 8 KB rather
  than 20 to 30 (read off this measure, not measured on a row).
  Read two numbers of one tree with their run loop source. The first frame of
  the push is driven by a source 0 or by a source 1 (the last frames of
  `rowBodySymbols` in the probe's report say which), and the source 1 path is
  4 192 bytes deeper: that, not the rows, is the whole gap between the two
  numbers above. A tree must hold the budget on the deeper path.
  The simulator's own main thread has 8 MB, so read the number against 1 MB, not
  against what the simulator survives. The budget only comes down; a raise needs
  the new measure and its reason here.
  `MemoryManagerUITests` runs on the same build: Tools > Memory > a source is a
  navigation push, and it died in `EnvironmentObject.error()` in TestFlight
  0.8.42;
- on the archive, the static frames of the transcript rows' getters:

  ```sh
  xcodebuild archive -project ios/Sagax.xcodeproj -scheme Sagax \
    -destination 'generic/platform=iOS' -archivePath /tmp/Sagax.xcarchive \
    CODE_SIGNING_ALLOWED=NO
  scripts/check-ios-stack-frames.sh /tmp/Sagax.xcarchive
  ```

Keep each message kind in its own small view (`MessageKindContent` and friends
in `MessageRow.swift`) rather than growing one `@ViewBuilder` switch, and keep
modifiers that a screen chains unary.

Three things must not grow that stack, and each has its own hold: the modifier
chain above the transcript (unary helpers, the rule above), the number of
messages (the transcript is a `LazyVStack`, so rows are laid out as they
appear), and a message's shape. For the shape: a bot writes a widget tree, and
the phone lays out one level per level. A tree nested past
`ChatWidgetNode.maxDepth` is drawn with its empty nesting collapsed and every
word, field and button kept in order: the cap is the server's own limit for
`show_widget` (`WIDGET_LIMITS.depth` in `shared/widget.ts`), so it only bites on
a payload older than that limit or hand-written. `ChatWidgetDepthTests` holds
it, and the rich fixture of the measure above carries a card nested 40 deep.

---

## Stage 2 — the desktop side, on its own

Prove the harness half works before a phone is in the picture.

```sh
pnpm install
pnpm build:companion      # required once before the dev toggle can start it
pnpm dev                  # 127.0.0.1:5199
pnpm dev:desktop          # Electron starts the harness
```

In the app: **Settings → Phone → Advanced & troubleshooting**. Turn on
**Phone access**. You should see either

- *"Your phone will find this computer as …"* — Bonjour is advertising, or
- *"Listening on 192.168.x.x:8810 — enter that on your phone."* — it is not.

Both are workable; the second just means typing an address. Then **Start
pairing** and check the six-digit code counts down and cancels cleanly.

Verify from a second terminal that the socket is real and refuses strangers:

```sh
curl -s http://192.168.x.x:8810/api/bots            # expect 401 + "pair this device…"
curl -s -H "x-openmausbot-control-token: <token from the printed /#token= link>" http://127.0.0.1:8811/state | jq   # addresses, pairing, devices, discovery
dns-sd -B _openmausbot._tcp                         # macOS: should list the service
```

### If discovery says it is not advertising

This is the likeliest snag on macOS, and it is not a bug in the phone.

- **Port 5353 is owned by mDNSResponder.** The sidecar asks for `SO_REUSEADDR`
  and normally shares it fine, but if something else grabbed it exclusively the
  advertisement cannot start. `sudo lsof -i :5353` shows who.
- **The firewall is prompting.** System Settings → Network → Firewall. Incoming
  connections to `node`/Sagax must be allowed, or the phone reaches
  nothing on 8810 even with a correct address.
- Neither blocks testing: use the typed address instead. Discovery failing is
  designed to be a fallback, not a dead end — that is worth confirming too.

---

## Stage 3 — build and launch the simulator

```sh
brew install xcodegen
cd ios && xcodegen generate && open Sagax.xcodeproj
```

Build for the simulator first — it is a faster loop for compile errors.
The same gate can run without opening Xcode:

```sh
xcodebuild -project Sagax.xcodeproj \
  -scheme Sagax \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  CODE_SIGNING_ALLOWED=NO build
```

That command is a compile gate only. **To actually pair in the Simulator**,
build with a team and local signing instead — without an
`application-identifier` entitlement the Simulator's keychain refuses the
device token with "A required entitlement isn't present", right after the
code is accepted:

```sh
xcodebuild -project Sagax.xcodeproj -scheme Sagax \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  DEVELOPMENT_TEAM=<your team id> CODE_SIGN_IDENTITY="-" CODE_SIGN_STYLE=Manual build
```

No provisioning profile is involved for the Simulator; the team id only
makes Xcode emit the entitlement. Bonjour works from the Simulator (it
shares the Mac's network), so **On this network** lists the Mac — tap it and
type the code; there is no camera for the QR path.

**Re-run `xcodegen generate` whenever a pull adds a file to `App/`.** The
generated project lists source files explicitly, so a new one is missing from
the target until you regenerate, and the build fails with `Cannot find 'X' in
scope` — which looks like a code error and is not one.

### If the app is letterboxed inside black bars

Everything drawn oversized, content floating in the middle of the screen, black
above and below: that is iOS compatibility scaling, and it means the built
Info.plist has no `UILaunchScreen` key. Check the built product rather than the
spec — `plutil -p` the Info.plist inside the .app — because
`INFOPLIST_KEY_UILaunchScreen_Generation` is *silently ignored* for a target
that supplies its own Info.plist, which is how this shipped the first time.

Then switch to a **real device**. The simulator shares the Mac's network stack,
so Bonjour there proves less than it appears to, and the local-network
permission prompt behaves differently. Signing needs a free Apple ID team; no
paid account is required to run on your own phone.

---

## Stage 4 — the thing actually working

On the phone, in order:

1. **Pair.** In Sagax → Settings → Phone, choose **Pair a phone**.
   Scan the QR code with the phone's Camera, open Sagax,
   confirm that the computer and six-digit code are filled in, then tap
   **Connect**. The computer should also appear by name for the manual path:
   tap it and type the same code.
   - Relaunch the app after pairing once. It should return to the roster
     without asking for another code; that proves the device token made it
     into Keychain rather than only living in memory.
   - If the list stays empty, check in this order:
     1. **Local Network permission.** iOS asks once, and a denial is
        permanent and silent. Settings → Sagax → Local Network. If the
        toggle is not even there, the prompt never fired — which points at the
        Info.plist. Deleting the app and reinstalling resets the decision and
        asks again.
     2. **The built Info.plist** actually carries
        `NSLocalNetworkUsageDescription` and `NSBonjourServices`. Without them
        `NWBrowser` returns nothing at all, silently, and it looks exactly like
        an empty network: `plutil -p` the Info.plist inside the built .app.
     3. **The phone and the Mac are on the same Wi-Fi.** Check the actual
        SSID on both, not just "is Wi-Fi on" — one device on the guest network
        and the other on the main one is the single most common cause, and the
        two look identical from the phone. Bonjour is multicast: it does not
        cross subnets, and guest networks usually isolate clients from each
        other on top of that, which blocks the typed address too. Cellular
        carries no Bonjour either, so a phone that fell back to 5G finds
        nothing. Settings → Wi-Fi → ⓘ shows the phone's IP; if it is not on
        the same /24 as the Mac, that is the answer.
   - Then use the typed address as a fallback and keep going. Pairing by
     address exercises everything except discovery.
   - **If the typed address does not work either**, stop diagnosing the
     network and go to stage 5. When both devices are demonstrably on the
     same SSID and neither discovery nor a typed address gets through, the
     network is isolating its clients and there is nothing to fix on either
     machine.
2. **The roster loads**, matching what the desktop shows. Named sections contain
   both their channels and bots; unfiled channels and bots stay in their built-in
   areas.
3. **Make a section.** Tap the folder-plus button, tap one bot normally, then
   hold another and glide through the grid. Pausing on each tile should select
   it with one haptic; moving back through the path should remove only its tail.
   Name and save the section, then confirm the same bots move together on the
   desktop. A failed save must leave the selection intact.
4. **Send a message** from the phone. It should appear on the desktop too — same
   harness, two clients.
5. **The approval.** This is the whole product. Ask a bot to do something that
   needs permission (`run \`ls\` in my home directory` is enough for most
   engines). The card should reach the phone; answering it there should
   unblock the bot on the laptop.
6. **Reconnect.** Background the app for a minute while the bot keeps working,
   then come back. The transcript should catch up *without* a visible reload —
   that is the resumable stream doing its job. Watch the harness log to confirm
   it replayed rather than re-hydrated.
7. **Dictate.** Open a chat, tap the mic, speak, and tap it again. Partial
   words should replace each other in the composer rather than duplicate,
   and the result should remain editable before sending. The first attempt
   requests Microphone and Speech Recognition access. Locking or
   backgrounding the phone mid-sentence must release the mic.
8. **Revoke.** Remove the device in Settings → Phone on the computer. The
   phone should land on "This phone was unpaired" rather than silently failing.

---

## Stage 5 — off this network, via Tailscale

Everything above assumes the phone and the Mac can reach each other directly.
Sometimes they cannot, and no amount of checking the SSID fixes it: a guest
network that isolates its clients will let both devices online, show them the
same network name, and still drop every packet between them. Bonjour finds
nothing and the typed address times out, which reads exactly like a broken app.

Tailscale makes that class of problem go away rather than diagnosing it. Both
devices join a private network of your own and get an address in `100.64.0.0/10`
that does not depend on which Wi-Fi either of them is on — or on Wi-Fi at all,
so this is also how the phone reaches the Mac over cellular.

1. **On the Mac:** install Tailscale (`brew install --cask tailscale`, or the
   App Store build) and sign in.
2. **On the phone:** install Tailscale from the App Store, sign in to the *same*
   account, and turn the VPN on.
3. **In Sagax → Settings → Phone:** with Phone access on, the panel now
   shows a separate **Tailscale pairing** card. Choose **Turn on phone access &
   check** (or **Check again** when Phone access is already on); it should
   report a tailnet name such as `macbook.tail1234.ts.net`. If it
   finds Tailscale without a name, verify that MagicDNS is on and choose
   **Check again**. This check refreshes a running sidecar, so restarting the
   desktop app or dropping existing phone connections is not required.
4. **Choose Pair over Tailscale.** The settings panel should move back to the
   top pairing surface and label it **Tailscale pairing**. Scan its
   dedicated QR, which carries that MagicDNS name, or pair by typing the name.
   Discovery does not help here — Bonjour is multicast and a tailnet does not
   carry it — so the Tailscale QR/manual address is the path, and it is the one
   path that works from anywhere.

**Use the name, not the address.** Both reach the harness, but only the name
gets past App Transport Security. iOS exempts local networking, and `100.64/10`
is CGNAT space rather than one of the private ranges that exemption covers, so
a plain-HTTP request to a bare tailnet address is refused by the OS before it
reaches the network. `ios/project.yml` exempts `ts.net` by name instead. The
symptom if you use the address anyway is a connection that fails instantly with
a policy error rather than a timeout.

Once paired over a tailnet, nothing else changes: the same stream, the same
approvals, the same reconnect behaviour. It is the same listener on the same
port — only the route to it is different.

---

## Organization sign-in and the demo

**Sign in to an organization** (welcome screen) asks for the server address,
reads its `/.well-known/openmausbot/environment`, and opens
`/auth/oidc/start?client=phone` in the system authentication sheet
(`ASWebAuthenticationSession`, so Safari's Perspicax session and passkeys
work). The app adds `&return=sagax` and the sheet ends on
`sagax://pair?address=&token=` (a refusal on `sagax://pair?error=<code>`).
The two-minute credential is
redeemed with `POST /api/pair` into a session bound to the person (their
private threads, their payer, member permissions), kept in the Keychain.
Every failure stays on the page with its reason: unreachable, not a Sagax
server, refused, cancelled, credential expired, or the Keychain refusing to
keep the session (an unsigned simulator build: see Stage 3).

Isolated check, no live Perspicax: start the fixture (fake Perspicax that
signs one person in at once, real server, temporary home, free port) from the
repository root, then run the UI tests with its address:

```sh
node --experimental-strip-types scripts/serve-ios-org-fixture.ts --port 18841
cd ios && TEST_RUNNER_ORG_FIXTURE=http://127.0.0.1:18841 xcodebuild test \
  -project OpenMausCompanion.xcodeproj -scheme OpenMausCompanion \
  -destination 'platform=iOS Simulator,name=iPhone 16 Pro' \
  -only-testing:OpenMausCompanionUITests/OnboardingUITests \
  DEVELOPMENT_TEAM=<team> CODE_SIGN_IDENTITY="-" CODE_SIGN_STYLE=Manual
```

**Try the demo** opens the whole app on made-up data (`DemoServer`): four
bots, a group with a person (Sam Rivera), an approval to answer, a working
bot with a computer screen, a routine, and replies streamed from canned
text. The demo session's only URL protocol answers every request on the
phone, so nothing reaches the network; nothing is written to the Keychain,
the saved connections, the widgets or Live Activities. **Exit demo** returns
to the welcome screen. `-demo` opens it at launch and `-demo-clock <epoch
seconds>` pins its times for screenshots.

### App Review notes

> Sagax connects to the user's own computer or to their organization's
> server, so a reviewer has no account to sign in with. To review every
> screen without one, tap **Try the demo** on the first screen: it opens the
> full app with made-up bots, chats, an approval to accept or decline, a
> group, a routine and a bot's computer screen, all local to the device
> with no network access. Tap **Exit demo** at the top of the home to
> return. Organization sign-in uses the organization's own Pulsatrix
> identity provider in the system authentication sheet.

## What is expected not to work

Not built yet, so not bugs:

- **Nothing arrives after the app is terminated.** Live and replayed notification
  frames now become native alerts and badges, but closed-app push still needs an
  APNs relay with project-owned Apple credentials.
- **No call mode, spoken replies, or routine management.** Composer dictation,
  tasks, SQLite transcript search/export,
  reactions, message copying, and edit/version switching are available from
  the conversation UI.

(Two entries that used to sit on this list have since shipped: replies stream
token by token as the provider emits them, and each bot has a computer panel —
open it from the chat and frames arrive for exactly as long as it is on
screen.)

## If the phone sits on "Connecting…"

The two sides now say what they think is happening, and comparing them is
usually the whole diagnosis:

- **Desktop/server log:** the sidecar and harness record the stream opening and
  closing. No opening entry means the request never arrived.
- **Xcode console**, subsystem `ca.pulsatrix.sagax`: `opening stream`,
  then `stream live, resumed=…`, then `hydrated N bots`. Whichever of those is
  missing is where it stopped.

Opened on the server but never live on the phone means the bytes are not
reaching the client. Never opened means the request never left it. A repeating
`opened` / `closed` pair on the server with `stream failed: cancelled` on the
phone means the client is tearing its own connection down — that was a real bug
(`URLSession.AsyncBytes` cancels its task when the sequence is released), and
`EventStreamTests` now guards against its whole class.

## Reporting back

For Swift errors, the compiler's own output is the most useful thing — file,
line, and message. For runtime problems, the harness log is usually more
informative than the phone: it is where the pairing, auth and stream decisions
are actually made.

## Apple Watch app

Generate the project from `ios/project.yml`. Build the `SagaxWatch` scheme for a watchOS simulator and the `Sagax` scheme for an iOS simulator. The built iOS app contains `Watch/SagaxWatch.app`, which contains the WidgetKit extension in `PlugIns/`.

For an isolated visual fixture, launch the installed Debug watch app with `-watch-demo roster`, `-watch-demo chat`, `-watch-demo call` (continuous call connected UI, #5649), `-watch-demo hub` or `-watch-demo inbox`. Use `xcrun simctl io <watch-udid> screenshot <path>.png` to capture the screen. To test pairing, launch the watch app without the fixture argument and open Sagax on its paired iPhone. Once the roster loads, disconnect the phone and send a reply from the watch over a network that can reach the Sagax server.

The other fixtures of the Watch stack: `-watch-demo pick` opens the bot chooser (#5648), `-watch-demo chat` the Talk screen (`-watch-demo-talk listening|hearing|waiting|speaking` draws one step of it), `-watch-demo listen` or `-watch-demo listen-chat` the Listen screen (#5650), `-watch-demo history` the conversation history of the kept bot (#5651). Add `-AppleLanguages "(fr)"` or `-AppleLanguages "(en)"` to the same launch to shoot the fixture in that language. Watch captures are dark only: the watchOS simulator runtime has no appearance style, so `xcrun simctl ui <watch-udid> appearance light` fails with "Runtime does not support userInterfaceStyle" and `UIUserInterfaceStyle Light` in the built `SagaxWatch.app/Info.plist` changes nothing.

For the watch inbox, `-watch-demo inbox` shows two pending cards. Swipe
horizontally or use Later to browse them. Reply opens the full pending card
with its existing controls. Launch `-watch-demo inbox-reply` to capture that
screen headlessly. In the chat fixture, capture `-watch-demo chat` for the
local reply suggestion and add `-watch-demo-talk waiting` for the typing dots
or `-watch-demo-talk listening` for the listening disk.

The display card fixture uses `-watch-demo card-hero`. The demo fleet sends a
synthetic confirmation; the watch decodes it, colors it with the sending bot's
accent and links its Talk button to that bot's chat. The grid button leads to
the kept bot's hub. Use `-watch-demo card-empty` for the empty shell and
`-watch-demo hub` for the hub with no cards.
