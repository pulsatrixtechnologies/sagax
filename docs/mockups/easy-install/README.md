# Easy installation studies

Design A was chosen on 2026-12-20 as the reference for the setup screens; the A images below are the reference kept for the people who build them, and [the native installation plan](../../ROADMAP.md#4-a-server-that-installs-with-a-double-click) links to them. B and C stay in this gallery as the comparison behind the choice.

Compare the same moment across three designs. Start with [A](attention-A-fr-light.png), [B](attention-B-fr-light.png) and [C](attention-C-fr-light.png) for a missed backup. Can a reader tell which copy is safe and what to do next?

| Study | Design choice | Tradeoff and work for a future implementation |
| --- | --- | --- |
| A (chosen) | Center one short prompt and one action. | Quick to scan. An unfamiliar action may need a separate explanation. Reuse the welcome controls with larger text. |
| B | Put a short explanation beside a shield, above the action. | Explains consequences before a decision, especially for recovery and removal. Each state needs reviewed reassurance text. |
| C | Show completed steps, the current step and what comes next. | Helps someone returning after an interruption. The guide needs to follow the actual path, including retries and skipped steps. |

The installation brief sets the device-only starting point, one-use invitations, two backup locations, printed recovery sheet, local times, overnight updates and the retention of the old installation. The layout, step names, fictional providers, example questions, times and progress values are design choices. The two setup paths illustrate different products. The link and QR code point to the same reserved invalid address. The zeros on the sheet are a placeholder.

These are isolated gallery stills. There is no existing installer screen to compare. The controls use the app's onboarding buttons and input styling, owl mark and skin tokens. Actions, printing, repairs, access changes and installation are illustrations only. Comprehension and actual recovery remain untested.

Run `node scripts/capture/easy-install-mockups.mjs` from the repository root with Chrome installed. Optional arguments select filename fragments. The script checks horizontal reflow at 640 × 400 (the viewport equivalent of 200% zoom), allows vertical scrolling there and captures 1280 × 800 in daylight and pulsatrix. To inspect one scene in the gallery, use `src/gallery/easy-install-mockups.html#scene=share&variant=C&lang=fr&theme=dark`.

## 1. Installation

| Scene | A French | B French | C French | A English |
| --- | --- | --- | --- | --- |
| Install | [light](install-A-fr-light.png) / [dark](install-A-fr-dark.png) | [light](install-B-fr-light.png) / [dark](install-B-fr-dark.png) | [light](install-C-fr-light.png) / [dark](install-C-fr-dark.png) | [light](install-A-en-light.png) / [dark](install-A-en-dark.png) |
| Allow | [light](allow-A-fr-light.png) / [dark](allow-A-fr-dark.png) | [light](allow-B-fr-light.png) / [dark](allow-B-fr-dark.png) | [light](allow-C-fr-light.png) / [dark](allow-C-fr-dark.png) | [light](allow-A-en-light.png) / [dark](allow-A-en-dark.png) |
| Prepare | [light](prepare-A-fr-light.png) / [dark](prepare-A-fr-dark.png) | [light](prepare-B-fr-light.png) / [dark](prepare-B-fr-dark.png) | [light](prepare-C-fr-light.png) / [dark](prepare-C-fr-dark.png) | [light](prepare-A-en-light.png) / [dark](prepare-A-en-dark.png) |
| Resume | [light](resume-A-fr-light.png) / [dark](resume-A-fr-dark.png) | [light](resume-B-fr-light.png) / [dark](resume-B-fr-dark.png) | [light](resume-C-fr-light.png) / [dark](resume-C-fr-dark.png) | [light](resume-A-en-light.png) / [dark](resume-A-en-dark.png) |
| Space | [light](space-A-fr-light.png) / [dark](space-A-fr-dark.png) | [light](space-B-fr-light.png) / [dark](space-B-fr-dark.png) | [light](space-C-fr-light.png) / [dark](space-C-fr-dark.png) | [light](space-A-en-light.png) / [dark](space-A-en-dark.png) |

## 2. First setup

| Scene | A French | B French | C French | A English |
| --- | --- | --- | --- | --- |
| Name | [light](name-A-fr-light.png) / [dark](name-A-fr-dark.png) | [light](name-B-fr-light.png) / [dark](name-B-fr-dark.png) | [light](name-C-fr-light.png) / [dark](name-C-fr-dark.png) | [light](name-A-en-light.png) / [dark](name-A-en-dark.png) |
| Access | [light](access-A-fr-light.png) / [dark](access-A-fr-dark.png) | [light](access-B-fr-light.png) / [dark](access-B-fr-dark.png) | [light](access-C-fr-light.png) / [dark](access-C-fr-dark.png) | [light](access-A-en-light.png) / [dark](access-A-en-dark.png) |
| Sagax | [light](sagax-A-fr-light.png) / [dark](sagax-A-fr-dark.png) | [light](sagax-B-fr-light.png) / [dark](sagax-B-fr-dark.png) | [light](sagax-C-fr-light.png) / [dark](sagax-C-fr-dark.png) | [light](sagax-A-en-light.png) / [dark](sagax-A-en-dark.png) |
| Ask | [light](ask-A-fr-light.png) / [dark](ask-A-fr-dark.png) | [light](ask-B-fr-light.png) / [dark](ask-B-fr-dark.png) | [light](ask-C-fr-light.png) / [dark](ask-C-fr-dark.png) | [light](ask-A-en-light.png) / [dark](ask-A-en-dark.png) |
| Answer | [light](answer-A-fr-light.png) / [dark](answer-A-fr-dark.png) | [light](answer-B-fr-light.png) / [dark](answer-B-fr-dark.png) | [light](answer-C-fr-light.png) / [dark](answer-C-fr-dark.png) | [light](answer-A-en-light.png) / [dark](answer-A-en-dark.png) |
| Perspicax | [light](perspicax-A-fr-light.png) / [dark](perspicax-A-fr-dark.png) | [light](perspicax-B-fr-light.png) / [dark](perspicax-B-fr-dark.png) | [light](perspicax-C-fr-light.png) / [dark](perspicax-C-fr-dark.png) | [light](perspicax-A-en-light.png) / [dark](perspicax-A-en-dark.png) |
| Test | [light](test-A-fr-light.png) / [dark](test-A-fr-dark.png) | [light](test-B-fr-light.png) / [dark](test-B-fr-dark.png) | [light](test-C-fr-light.png) / [dark](test-C-fr-dark.png) | [light](test-A-en-light.png) / [dark](test-A-en-dark.png) |
| Result | [light](result-A-fr-light.png) / [dark](result-A-fr-dark.png) | [light](result-B-fr-light.png) / [dark](result-B-fr-dark.png) | [light](result-C-fr-light.png) / [dark](result-C-fr-dark.png) | [light](result-A-en-light.png) / [dark](result-A-en-dark.png) |

## 3. Invitation

| Scene | A French | B French | C French | A English |
| --- | --- | --- | --- | --- |
| Create | [light](create-A-fr-light.png) / [dark](create-A-fr-dark.png) | [light](create-B-fr-light.png) / [dark](create-B-fr-dark.png) | [light](create-C-fr-light.png) / [dark](create-C-fr-dark.png) | [light](create-A-en-light.png) / [dark](create-A-en-dark.png) |
| Share | [light](share-A-fr-light.png) / [dark](share-A-fr-dark.png) | [light](share-B-fr-light.png) / [dark](share-B-fr-dark.png) | [light](share-C-fr-light.png) / [dark](share-C-fr-dark.png) | [light](share-A-en-light.png) / [dark](share-A-en-dark.png) |
| Accept | [light](accept-A-fr-light.png) / [dark](accept-A-fr-dark.png) | [light](accept-B-fr-light.png) / [dark](accept-B-fr-dark.png) | [light](accept-C-fr-light.png) / [dark](accept-C-fr-dark.png) | [light](accept-A-en-light.png) / [dark](accept-A-en-dark.png) |
| Accepted | [light](accepted-A-fr-light.png) / [dark](accepted-A-fr-dark.png) | [light](accepted-B-fr-light.png) / [dark](accepted-B-fr-dark.png) | [light](accepted-C-fr-light.png) / [dark](accepted-C-fr-dark.png) | [light](accepted-A-en-light.png) / [dark](accepted-A-en-dark.png) |
| Expired | [light](expired-A-fr-light.png) / [dark](expired-A-fr-dark.png) | [light](expired-B-fr-light.png) / [dark](expired-B-fr-dark.png) | [light](expired-C-fr-light.png) / [dark](expired-C-fr-dark.png) | [light](expired-A-en-light.png) / [dark](expired-A-en-dark.png) |
| Revoke | [light](revoke-A-fr-light.png) / [dark](revoke-A-fr-dark.png) | [light](revoke-B-fr-light.png) / [dark](revoke-B-fr-dark.png) | [light](revoke-C-fr-light.png) / [dark](revoke-C-fr-dark.png) | [light](revoke-A-en-light.png) / [dark](revoke-A-en-dark.png) |

## 4. Backup

| Scene | A French | B French | C French | A English |
| --- | --- | --- | --- | --- |
| Backup | [light](backup-A-fr-light.png) / [dark](backup-A-fr-dark.png) | [light](backup-B-fr-light.png) / [dark](backup-B-fr-dark.png) | [light](backup-C-fr-light.png) / [dark](backup-C-fr-dark.png) | [light](backup-A-en-light.png) / [dark](backup-A-en-dark.png) |
| Print | [light](print-A-fr-light.png) / [dark](print-A-fr-dark.png) | [light](print-B-fr-light.png) / [dark](print-B-fr-dark.png) | [light](print-C-fr-light.png) / [dark](print-C-fr-dark.png) | [light](print-A-en-light.png) / [dark](print-A-en-dark.png) |

## 5. Recovery

| Scene | A French | B French | C French | A English |
| --- | --- | --- | --- | --- |
| Restore | [light](restore-A-fr-light.png) / [dark](restore-A-fr-dark.png) | [light](restore-B-fr-light.png) / [dark](restore-B-fr-dark.png) | [light](restore-C-fr-light.png) / [dark](restore-C-fr-dark.png) | [light](restore-A-en-light.png) / [dark](restore-A-en-dark.png) |
| Location | [light](location-A-fr-light.png) / [dark](location-A-fr-dark.png) | [light](location-B-fr-light.png) / [dark](location-B-fr-dark.png) | [light](location-C-fr-light.png) / [dark](location-C-fr-dark.png) | [light](location-A-en-light.png) / [dark](location-A-en-dark.png) |
| Sheet | [light](sheet-A-fr-light.png) / [dark](sheet-A-fr-dark.png) | [light](sheet-B-fr-light.png) / [dark](sheet-B-fr-dark.png) | [light](sheet-C-fr-light.png) / [dark](sheet-C-fr-dark.png) | [light](sheet-A-en-light.png) / [dark](sheet-A-en-dark.png) |
| Recovered | [light](recovered-A-fr-light.png) / [dark](recovered-A-fr-dark.png) | [light](recovered-B-fr-light.png) / [dark](recovered-B-fr-dark.png) | [light](recovered-C-fr-light.png) / [dark](recovered-C-fr-dark.png) | [light](recovered-A-en-light.png) / [dark](recovered-A-en-dark.png) |

## 6. Health

| Scene | A French | B French | C French | A English |
| --- | --- | --- | --- | --- |
| Healthy | [light](healthy-A-fr-light.png) / [dark](healthy-A-fr-dark.png) | [light](healthy-B-fr-light.png) / [dark](healthy-B-fr-dark.png) | [light](healthy-C-fr-light.png) / [dark](healthy-C-fr-dark.png) | [light](healthy-A-en-light.png) / [dark](healthy-A-en-dark.png) |
| Attention | [light](attention-A-fr-light.png) / [dark](attention-A-fr-dark.png) | [light](attention-B-fr-light.png) / [dark](attention-B-fr-dark.png) | [light](attention-C-fr-light.png) / [dark](attention-C-fr-dark.png) | [light](attention-A-en-light.png) / [dark](attention-A-en-dark.png) |
| Details | [light](details-A-fr-light.png) / [dark](details-A-fr-dark.png) | [light](details-B-fr-light.png) / [dark](details-B-fr-dark.png) | [light](details-C-fr-light.png) / [dark](details-C-fr-dark.png) | [light](details-A-en-light.png) / [dark](details-A-en-dark.png) |
| Stopped | [light](stopped-A-fr-light.png) / [dark](stopped-A-fr-dark.png) | [light](stopped-B-fr-light.png) / [dark](stopped-B-fr-dark.png) | [light](stopped-C-fr-light.png) / [dark](stopped-C-fr-dark.png) | [light](stopped-A-en-light.png) / [dark](stopped-A-en-dark.png) |
| Failed | [light](failed-A-fr-light.png) / [dark](failed-A-fr-dark.png) | [light](failed-B-fr-light.png) / [dark](failed-B-fr-dark.png) | [light](failed-C-fr-light.png) / [dark](failed-C-fr-dark.png) | [light](failed-A-en-light.png) / [dark](failed-A-en-dark.png) |

## 7. Updates

| Scene | A French | B French | C French | A English |
| --- | --- | --- | --- | --- |
| Current | [light](current-A-fr-light.png) / [dark](current-A-fr-dark.png) | [light](current-B-fr-light.png) / [dark](current-B-fr-dark.png) | [light](current-C-fr-light.png) / [dark](current-C-fr-dark.png) | [light](current-A-en-light.png) / [dark](current-A-en-dark.png) |
| Tonight | [light](tonight-A-fr-light.png) / [dark](tonight-A-fr-dark.png) | [light](tonight-B-fr-light.png) / [dark](tonight-B-fr-dark.png) | [light](tonight-C-fr-light.png) / [dark](tonight-C-fr-dark.png) | [light](tonight-A-en-light.png) / [dark](tonight-A-en-dark.png) |
| Updating | [light](updating-A-fr-light.png) / [dark](updating-A-fr-dark.png) | [light](updating-B-fr-light.png) / [dark](updating-B-fr-dark.png) | [light](updating-C-fr-light.png) / [dark](updating-C-fr-dark.png) | [light](updating-A-en-light.png) / [dark](updating-A-en-dark.png) |
| Later | [light](later-A-fr-light.png) / [dark](later-A-fr-dark.png) | [light](later-B-fr-light.png) / [dark](later-B-fr-dark.png) | [light](later-C-fr-light.png) / [dark](later-C-fr-dark.png) | [light](later-A-en-light.png) / [dark](later-A-en-dark.png) |
| Offline | [light](offline-A-fr-light.png) / [dark](offline-A-fr-dark.png) | [light](offline-B-fr-light.png) / [dark](offline-B-fr-dark.png) | [light](offline-C-fr-light.png) / [dark](offline-C-fr-dark.png) | [light](offline-A-en-light.png) / [dark](offline-A-en-dark.png) |
| Refused | [light](refused-A-fr-light.png) / [dark](refused-A-fr-dark.png) | [light](refused-B-fr-light.png) / [dark](refused-B-fr-dark.png) | [light](refused-C-fr-light.png) / [dark](refused-C-fr-dark.png) | [light](refused-A-en-light.png) / [dark](refused-A-en-dark.png) |
| Rollback | [light](rollback-A-fr-light.png) / [dark](rollback-A-fr-dark.png) | [light](rollback-B-fr-light.png) / [dark](rollback-B-fr-dark.png) | [light](rollback-C-fr-light.png) / [dark](rollback-C-fr-dark.png) | [light](rollback-A-en-light.png) / [dark](rollback-A-en-dark.png) |
| Rollback failed | [light](rollback-failed-A-fr-light.png) / [dark](rollback-failed-A-fr-dark.png) | [light](rollback-failed-B-fr-light.png) / [dark](rollback-failed-B-fr-dark.png) | [light](rollback-failed-C-fr-light.png) / [dark](rollback-failed-C-fr-dark.png) | [light](rollback-failed-A-en-light.png) / [dark](rollback-failed-A-en-dark.png) |

## 8. Existing installation

| Scene | A French | B French | C French | A English |
| --- | --- | --- | --- | --- |
| Adopt | [light](adopt-A-fr-light.png) / [dark](adopt-A-fr-dark.png) | [light](adopt-B-fr-light.png) / [dark](adopt-B-fr-dark.png) | [light](adopt-C-fr-light.png) / [dark](adopt-C-fr-dark.png) | [light](adopt-A-en-light.png) / [dark](adopt-A-en-dark.png) |
| Copy | [light](copy-A-fr-light.png) / [dark](copy-A-fr-dark.png) | [light](copy-B-fr-light.png) / [dark](copy-B-fr-dark.png) | [light](copy-C-fr-light.png) / [dark](copy-C-fr-dark.png) | [light](copy-A-en-light.png) / [dark](copy-A-en-dark.png) |
| Adopted | [light](adopted-A-fr-light.png) / [dark](adopted-A-fr-dark.png) | [light](adopted-B-fr-light.png) / [dark](adopted-B-fr-dark.png) | [light](adopted-C-fr-light.png) / [dark](adopted-C-fr-dark.png) | [light](adopted-A-en-light.png) / [dark](adopted-A-en-dark.png) |
