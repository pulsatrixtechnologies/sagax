# The failed-runs Inbox notice stays closed [M-20261216-008]

Closing the notice (×) acknowledges the runs it counted with the existing
per-run mark-seen route, so the notice is gone on every device; the notice
counts routines, not runs, so a routine the person acknowledged stays quiet
through repeated failures, and a different routine's failure (or one that
succeeded since and failed again) brings it back, in the routines' words.

## Repeatable automated checks

```sh
pnpm exec vitest run src/components/approvals/InboxNotices.test.ts src/components/approvals/InboxNotices.failures-ack.dom.test.ts src/components/approvals/InboxNotices.persist.dom.test.ts src/components/approvals/InboxNotices.lostAccess.dom.test.ts src/components/SidebarNoticeStack.test.ts shared/routine-problems.test.ts
pnpm exec vitest run scripts/testing/file-size-ratchet.test.ts scripts/testing/function-size-client.guard.test.ts scripts/testing/function-size-server.guard.test.ts
pnpm exec oxlint --deny-warnings shared/routines.ts src/components/approvals/InboxNotices.tsx src/lib/routines.ts src/gallery/inbox-tray-scene.ts
pnpm typecheck && pnpm i18n:check && pnpm check:terms
```

`src/components/approvals/InboxNotices.failures-ack.dom.test.ts` covers
the three behaviors: closing calls mark-seen with the counted runs, the same routine failing again keeps it
closed, and a different routine's failure brings it back.

## Captures

Headless Chrome (no window) of the Inbox tray scene
(`src/gallery/inbox-tray-scene.ts`, synthetic data), light and dark, before
and after closing the notice:

![Before: the notice open, dark](inbox-notice-dark-before.png)
![After: closed, dark](inbox-notice-dark-after.png)
![Before: the notice open, light](inbox-notice-light-before.png)
![After: closed, light](inbox-notice-light-after.png)