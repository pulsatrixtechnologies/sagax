# Backup voice row

The voice settings carry one more row under Transcription (mockup A,
D-20261215-007): a single backup choice, tried right after the provider above
when that one does not answer, for the voice and the transcription alike. It
writes the synced voice preference's existing backup fields, so there is no new
setting and no new route. The grey line under the row says when the backup
takes over, that there is none, or, in red, that the picked one does not answer.
While the provider list loads, the row waits and says so.

`src/components/settings/VoiceBackupRow.tsx` draws the row in both panels,
Settings > Voice for this computer and the bot's Voice card; the provider names
both read come from `src/lib/voice-mode/provider-options.ts`.

## The captures

Headless, the real row in a gallery scene on a stand-in provider API, in the
dark and the light skin, for the person panel and the bot panel, in the four
states of the row.

| Person, empty | Person, loading |
| --- | --- |
| ![Person panel, empty, light skin](../screenshots/backup-voice/person-backup-empty-light.png) | ![Person panel, loading, light skin](../screenshots/backup-voice/person-backup-loading-light.png) |
| ![Person panel, empty, dark skin](../screenshots/backup-voice/person-backup-empty-dark.png) | ![Person panel, loading, dark skin](../screenshots/backup-voice/person-backup-loading-dark.png) |

| Person, success | Person, error |
| --- | --- |
| ![Person panel, success, light skin](../screenshots/backup-voice/person-backup-success-light.png) | ![Person panel, error, light skin](../screenshots/backup-voice/person-backup-error-light.png) |
| ![Person panel, success, dark skin](../screenshots/backup-voice/person-backup-success-dark.png) | ![Person panel, error, dark skin](../screenshots/backup-voice/person-backup-error-dark.png) |

| Bot, empty | Bot, loading |
| --- | --- |
| ![Bot panel, empty, light skin](../screenshots/backup-voice/bot-backup-empty-light.png) | ![Bot panel, loading, light skin](../screenshots/backup-voice/bot-backup-loading-light.png) |
| ![Bot panel, empty, dark skin](../screenshots/backup-voice/bot-backup-empty-dark.png) | ![Bot panel, loading, dark skin](../screenshots/backup-voice/bot-backup-loading-dark.png) |

| Bot, success | Bot, error |
| --- | --- |
| ![Bot panel, success, light skin](../screenshots/backup-voice/bot-backup-success-light.png) | ![Bot panel, error, light skin](../screenshots/backup-voice/bot-backup-error-light.png) |
| ![Bot panel, success, dark skin](../screenshots/backup-voice/bot-backup-success-dark.png) | ![Bot panel, error, dark skin](../screenshots/backup-voice/bot-backup-error-dark.png) |

## The mockup the row was built from

The same four states of mockup A, beside the captures above.

| Mockup A, person | Mockup A, bot |
| --- | --- |
| ![Person mockup, empty, light skin](../screenshots/backup-voice/mockups/person-a-empty-light.png) | ![Bot mockup, empty, light skin](../screenshots/backup-voice/mockups/bot-a-empty-light.png) |
| ![Person mockup, loading, light skin](../screenshots/backup-voice/mockups/person-a-loading-light.png) | ![Bot mockup, loading, light skin](../screenshots/backup-voice/mockups/bot-a-loading-light.png) |
| ![Person mockup, success, light skin](../screenshots/backup-voice/mockups/person-a-success-light.png) | ![Bot mockup, success, light skin](../screenshots/backup-voice/mockups/bot-a-success-light.png) |
| ![Person mockup, error, light skin](../screenshots/backup-voice/mockups/person-a-error-light.png) | ![Bot mockup, error, light skin](../screenshots/backup-voice/mockups/bot-a-error-light.png) |
| ![Person mockup, empty, dark skin](../screenshots/backup-voice/mockups/person-a-empty-dark.png) | ![Bot mockup, empty, dark skin](../screenshots/backup-voice/mockups/bot-a-empty-dark.png) |
| ![Person mockup, loading, dark skin](../screenshots/backup-voice/mockups/person-a-loading-dark.png) | ![Bot mockup, loading, dark skin](../screenshots/backup-voice/mockups/bot-a-loading-dark.png) |
| ![Person mockup, success, dark skin](../screenshots/backup-voice/mockups/person-a-success-dark.png) | ![Bot mockup, success, dark skin](../screenshots/backup-voice/mockups/bot-a-success-dark.png) |
| ![Person mockup, error, dark skin](../screenshots/backup-voice/mockups/person-a-error-dark.png) | ![Bot mockup, error, dark skin](../screenshots/backup-voice/mockups/bot-a-error-dark.png) |

## Checks

```sh
pnpm exec vitest run src/components/settings/VoiceBackupRow.test.ts
```

The row's own test covers the four states and what the row writes into the
synced preference. Because the provider API is a stand-in, the captures
qualify the row and its line, not a live provider's answer.