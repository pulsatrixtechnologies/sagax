# Several accounts in one window

This contract describes planned behavior for desktop, web, iPhone and iPad.
All four ship together. Switching changes what the window shows. Each
connected account keeps its own work, even when its page is gone.

## Identity and ownership

A server can host several people. A person can belong to several organizations.
A single account represents one verified membership or one local profile.
Keep the registry on the device or in the browser profile.

| Record | Identity and contents |
| --- | --- |
| Server | Stable deployment ID, verified endpoints and existing mode settings. Several accounts can reference it. |
| Remote account | Match only the verified combination of deployment, organization and principal IDs. A second endpoint for the same deployment can lead to the same membership. |
| Local profile | Stable profile ID on its host, bound to a canonical data folder. Resolve folder aliases before matching. A paired device reaches the profile on that host. |
| Client record | Opaque random account ID, server or profile reference, local alias, protected session reference, lifecycle state and generation. Preserve existing connection IDs. |
| Selection | One account ID per window or tab. Two tabs may select independently. Device appearance can be shared. |

An origin, email, alias, bot ID or provider login cannot establish ownership.
Keep credentials in the protected store. Keep them out of the registry, links,
logs and captures. Servers need no directory of a person's other accounts.

Bootstrap returns verified identity and a capability version. A selector
locates a session. The server authenticates it, derives the principal and
membership and checks the resource for every read, write, job, upload, stream
and media connection. A claimed owner grants no authority. Scope events,
cursors, deduplication, push registrations and revocations to owner and session.

Members manage their own accounts and sandboxes, including work their main
bot does for them. Organization Refuse and Ask first rules, sensitive paths
and isolation between people still apply. Administration covers effects on
other people, organization policy, shared infrastructure or organization billing.

## Lifecycle on all four clients

Use one list for the existing profile menu's **Switch account** entry and
account settings. Identify the current account with a check. The same
transitions apply from native menus, shortcuts and touch controls.

1. **Add.** Create a provisional record. Bind the sign-in or pairing return to
   that record and initiating window. Allow explicit identity choice. Cancel
   discards only the provisional record. Keep unverified entries separate.
   Refresh an exact verified match in place. Add a different membership as a
   separate entry even on the same server.
2. **Reconnect.** Resume private state only after the same owner verifies.
   A different identity goes through Add and leaves the original entry intact.
   On session replacement advance the generation and discard late results
   from the previous generation.
3. **Switch.** Save route, bot, thread, page, panels, scroll anchor, focus,
   reply target, draft and attachment references. Restore the destination
   in place. If a target disappeared, use its nearest accessible parent in
   that account. Selection never retries a send or marks anything read.
4. **Rename.** Change the selected entry's local alias wherever it is listed.
   Keep its ID, folder, server, membership and other people's labels intact.
5. **Sign out.** Revoke only that session, invalidate its generation, stop
   its client, withdraw its notifications, end its call and hide its private
   caches. Keep the saved association and protect unsent work for verified
   reconnect. An expired session also needs verification before reuse.
6. **Forget.** Protect unsynced drafts, attachments and queued actions under
   their original owner before removing the device association. If protection
   fails, retain the association for recovery. Sign out any live session and
   remove its local session reference. Preserve remote history and the local
   data folder. After sign-out or removal of the selected entry, restore the
   last available account or the existing welcome screen.

Bind each operation to account ID and generation when it starts. A completion
after a switch still belongs to its original account. A completion after
invalidation cannot mutate a replacement. Apply this to in-memory state,
storage, search history, file previews, downloads, drafts, outbox, reconnect
timers and notification targets as well as requests.

## Client boundaries

### Desktop

Today `electron/environments.cjs` matches remote entries by origin and
`electron/page-contexts.mjs` shares a persistent session. Give every account,
including the first page, its own persistent partition. The trusted shell
checks both account and verified origin for page messages, badges and
notification routing. Expose only necessary menu metadata. Keep native
selection and rename, Personal and multiple sign-ins on the designated
server in server mode. Sign-out and removal close only the affected page.

Add can create a profile or reopen a folder. Extend the
[local environment lease and recovery flow](local-environments.md) from
replacing one child to supervising one per active profile. Isolate data,
provider home, protected storage, port, lease, logs, jobs and child handle.
Never inherit provider sign-in from process defaults. Reuse only the exact
profile, recover only the failed child and stop only owned children on quit.
Other clients pair through each profile's endpoint.

Start subscriptions independently of pages. Pin calls and unsaved work.
Save recoverable state before evicting a view and retain it on save failure.
The view limit cannot limit connected accounts or stop local servers.

### Web

Add on one origin uses distinct server-assigned slots with separate HttpOnly
cookies. The account route carries a non-secret slot. Resolve only its cookie,
including for direct media, transfers, stream tickets, page events and terminal
sockets. A missing or expired slot fails without trying another session.
Keep origin, CSRF and reauthentication checks. Scope aliases, history, storage,
service worker caches and tab events by account. Propagate sign-out only to
tabs using the revoked session. Forget removes the browser profile association.

Cross-server switching must work in the same tab even with embedding or
third-party storage blocked. Where allowed, keep each app and its cookies
on its own origin. Validate both source window and registered origin for
summary and navigation messages. A proposed fallback for browser validation
is a trusted first-party gateway with approved destinations, isolated session
references and same-tab sign-in returns. It must never import another
origin's cookies or forward arbitrary destinations.

### iPhone and iPad

Preserve saved connection IDs, protected references, pairing, device choice
and custom names. Replace same-server duplicate matching in
`ios/App/Session.swift` with verified membership matching. Give each connection
its own network session, stream, drafts and navigation. Restore eligible
connections after unlock. Selecting a connection changes presentation.
Sign-out tears down only its runtime and push targets. Forget removes only
its saved connection after protecting pending work.

- On iPhone, use the existing account sheet and restore the navigation
  stack, chat and composer. Keep call controls usable with the keyboard open.
- On iPad, preserve sidebar, settings and keyboard paths. Restore columns,
  inspector, split width and compact navigation per account. Existing auxiliary
  scenes retain their owner. Hide them when inappropriate and never redirect
  their commands to the selected account. Switching opens no account window.

## Work that continues

**Activity.** Bots and schedules continue on their servers. Each connected
account follows its own event cursor. During browser or mobile suspension
use push where available and catch up on resume. On gaps or reconnect,
refresh the snapshot and revision. Keep offline indicators marked stale.

**Attention.** Count distinct open inbox request IDs needing this person.
Exclude resolved and withdrawn requests. A waiting task and its card count
once. A separate dot means other unread activity. Hide zero, allow both
signals together and expose both in accessible text. Opening the menu clears
neither. Verify account, recipient and target again before opening a link or
answering a notification. Never infer the recipient from the visible account.

**Calls.** While B is visible, A's call bar identifies A and its bot. Mute
and End act on A. Return selects A. Keep audio, recovery, transport, text,
transcript and usage with A's conversation. Signing out B leaves A on the
line. Signing out A releases its audio. Resolve provider capability, personal
credits and subscriptions for A, including on renewal or fallback. Organization
resources require explicit authorization for that organization. Without it
use personal resources only. Preserve budgets and local speech behavior.

**Screen access.** A's existing grant continues while B is visible if A's
rules allow it. Preserve scope, expiry, revocation, control lease, indication
and stop action for A's bot. Switching neither prompts again nor extends the
grant. The bot may see B's visible screen. It gains no access to B's stored
data, sessions or APIs through the switch.

## Compatibility and recovery

| Pair | Required behavior |
| --- | --- |
| Older client, newer server | Keep the legacy single-session route and compatible record. The old client cannot enumerate other accounts or overwrite the versioned registry. |
| Newer client, older server | Keep the original sign-in usable. Without verified multi-session support, explain the required upgrade before adding another identity on that server. Preserve other servers. |
| Both upgraded | Exchange a verified legacy session into its own scope. Keep the original store usable until renewal succeeds. Never fall back from a failed slot to the legacy route. |

Before enabling writes, inventory servers, folders, mode, aliases, selected
IDs, pairing references, browser and parked state, notifications, drafts,
attachments and queued sends. Journal counts and ownership locally without
content. Build a versioned shadow index beside the original. Keep Personal
and named folders in place, preserve endpoints and protected connection IDs,
and retain the legacy desktop partition only for its proven owner.

**Unknown owner means unassigned.** Preserve ambiguous data intact in its
original store, inaccessible to other accounts. The next sign-in proves
nothing about a legacy draft. Require evidence linking the original owner
to the verified identity before restoring it. Without that evidence keep
the data unassigned, even after rollback or another upgrade.

Restore owned drafts, attachments, pending actions, screens and read positions.
Verify counts, ownership and attachment availability before atomically
switching the active pointer. Retry interrupted steps idempotently. On failure
reopen the previous index and stores. Keep later writes in a per-account
journal across rollback. Reconcile sent IDs before retrying queued work.

## Walkthrough fixtures

1. **Two people on one server.** A leaves a draft with an attachment. Add B
   on the same deployment and organization with a different principal.
   Rename B, then add A again. Expect two entries and A's original draft.
   Give both bots the same name. While viewing B, deliver A's two requests,
   one duplicate and an unrelated unread message. Expect 2 and a dot on A.
   Resolve one elsewhere, then open the other notification. Expect 1 and a
   dot before opening, then A's request. Sign out B and confirm A still works.
2. **Two servers.** Give East and West identical principal, bot and thread
   IDs. Start a call and an authorized screen action on East. Switch to West
   while an East send completes. Only East records the send and call usage.
   Revoke East's grant and confirm control stops. Forget West during the call.
   Return to East and end it. Reopen with an older client, then upgrade again.
   The send appears once. A legacy draft with no owner stays unassigned.
3. **Two local folders.** Keep Personal running and create Cedar in an empty
   folder. Expect independent bots, conversations, provider accounts and
   settings. Start a routine in each. Reopen Cedar through a folder alias.
   Expect two children total. Switch back to Personal, restart a failed Cedar
   child and verify Personal's routine continues. Pair another device to Cedar,
   forget that pairing and reopen Cedar on the host. Its history remains.

## Visual decisions

All visible changes wait for owner selection before implementation. For each
surface below, the visual treatment is **to be chosen from the mockups**.

- Switch account menu or sheet, including similar names and connection states
- Independent count and dot in every combination
- Add account choices and host pairing
- Sign-in return, cancellation, duplicate, reconnect and upgrade states
- Local profile setup and an occupied folder
- In-place restore, notification jumps, missing targets and offline return
- Persistent call bar, screen control coexistence and a second call attempt
- Account actions and confirmations involving unsent work or a live call

Any additional surface requires its own selection.
