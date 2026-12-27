# Settings and bot profile at phone width (#10221)

The real pages in their galleries, synthetic data, French, long values, before
(`origin/main`) and after, 390 and 1440 px. Taken by
`scripts/capture/phone-width-rows.mjs`. At 1440 px nothing moves; only the
keyboard focus ring of a tab is now drawn inside the tab.

- Settings > Bot, the voice row: at 390 px the test button sits below the selector, so the full default voice name fits. At 1440 px the controls sit side by side.
  `before-voice-light-390.png`, `after-voice-light-390.png`
  `before-voice-dark-390.png`, `after-voice-dark-390.png`
  `before-voice-light-1440.png`, `after-voice-light-1440.png`
  `before-voice-dark-1440.png`, `after-voice-dark-1440.png`
- Settings > Usage: the breakdown tabs use tighter spacing at 390 px and scroll within the card when needed.
  `before-usage-light-390.png`, `after-usage-light-390.png`
  `before-usage-dark-390.png`, `after-usage-dark-390.png`
  `before-usage-light-1440.png`, `after-usage-light-1440.png`
  `before-usage-dark-1440.png`, `after-usage-dark-1440.png`
- The same with the last tab chosen: it comes into view:
  `before-usage-last-light-390.png`, `after-usage-last-light-390.png`
  `before-usage-last-dark-390.png`, `after-usage-last-dark-390.png`
  `before-usage-last-light-1440.png`, `after-usage-last-light-1440.png`
  `before-usage-last-dark-1440.png`, `after-usage-last-dark-1440.png`
- Settings > Account: a long email ends on an ellipsis:
  `before-account-light-390.png`, `after-account-light-390.png`
  `before-account-dark-390.png`, `after-account-dark-390.png`
  `before-account-light-1440.png`, `after-account-light-1440.png`
  `before-account-dark-1440.png`, `after-account-dark-1440.png`
- The same as a member of an organization (unchanged):
  `before-account-org-light-390.png`, `after-account-org-light-390.png`
  `before-account-org-dark-390.png`, `after-account-org-dark-390.png`
  `before-account-org-light-1440.png`, `after-account-org-light-1440.png`
  `before-account-org-dark-1440.png`, `after-account-org-dark-1440.png`
- Bot profile: the tabs stay on one line:
  `before-profile-light-390.png`, `after-profile-light-390.png`
  `before-profile-dark-390.png`, `after-profile-dark-390.png`
  `before-profile-light-1440.png`, `after-profile-light-1440.png`
  `before-profile-dark-1440.png`, `after-profile-dark-1440.png`

After review: the keyboard focus ring and the chosen voice, French and
English, light and dark, at 320, 390 and 1440 px. "Before" is the branch
before this rework. The 320 and 1440 px voice comparisons also show `origin/main`.
At 390 px the voice and Usage focus sheets show the current layout only.

- Bot profile tabs, keyboard focus on the first, a middle and the last tab:
  `focus-profile-320.png`
  `focus-profile-390.png`
  `focus-profile-1440.png`
- Usage tabs, keyboard focus on the first and the last tab:
  `focus-usage-320.png`
  `focus-usage-390.png`
  `focus-usage-1440.png`
- Voice row: at 320 and 390 px the test button moves below the selector.
  `voice-row-320.png`
  `voice-row-390.png`
  `voice-row-1440.png`

## Profile after a resize

Select Analytics at 1440 px, then narrow the window to 320 px without
changing tabs. [Before and after](resize-profile-320.png) shows the same
selection in French and English, in both themes. The row now scrolls far
enough to show the entire selected tab.

## Scroll cues and the first frame of selection (#10751)

These crops show the French profile and Usage rows in headless Chrome with
gallery data. Main is the baseline at `48f91b3653a1`. Before is the reviewed
branch with that baseline merged. After includes both review fixes.

The profile and Usage rows use system reduced motion. A fade marks the
side with hidden tabs. No fade is needed when all tabs fit. The start
images use normal motion, paused at the first frame of the move from
Général to Connaissances. At 320 px the labels scroll, but the pill should
start at its previous screen position. The browser test also checks the
move to Analytique and the return to Général.

| Width | Theme | Row or frame | Main | Before | After |
| --- | --- | --- | --- | --- | --- |
| 320 | light | profile | [main](review-main-profile-light-320.png) | [before](review-before-profile-light-320.png) | [after](review-after-profile-light-320.png) |
| 320 | light | usage | [main](review-main-usage-light-320.png) | [before](review-before-usage-light-320.png) | [after](review-after-usage-light-320.png) |
| 320 | light | start | [main](review-main-start-light-320.png) | [before](review-before-start-light-320.png) | [after](review-after-start-light-320.png) |
| 320 | dark | profile | [main](review-main-profile-dark-320.png) | [before](review-before-profile-dark-320.png) | [after](review-after-profile-dark-320.png) |
| 320 | dark | usage | [main](review-main-usage-dark-320.png) | [before](review-before-usage-dark-320.png) | [after](review-after-usage-dark-320.png) |
| 320 | dark | start | [main](review-main-start-dark-320.png) | [before](review-before-start-dark-320.png) | [after](review-after-start-dark-320.png) |
| 390 | light | profile | [main](review-main-profile-light-390.png) | [before](review-before-profile-light-390.png) | [after](review-after-profile-light-390.png) |
| 390 | light | usage | [main](review-main-usage-light-390.png) | [before](review-before-usage-light-390.png) | [after](review-after-usage-light-390.png) |
| 390 | light | start | [main](review-main-start-light-390.png) | [before](review-before-start-light-390.png) | [after](review-after-start-light-390.png) |
| 390 | dark | profile | [main](review-main-profile-dark-390.png) | [before](review-before-profile-dark-390.png) | [after](review-after-profile-dark-390.png) |
| 390 | dark | usage | [main](review-main-usage-dark-390.png) | [before](review-before-usage-dark-390.png) | [after](review-after-usage-dark-390.png) |
| 390 | dark | start | [main](review-main-start-dark-390.png) | [before](review-before-start-dark-390.png) | [after](review-after-start-dark-390.png) |
| 1440 | light | profile | [main](review-main-profile-light-1440.png) | [before](review-before-profile-light-1440.png) | [after](review-after-profile-light-1440.png) |
| 1440 | light | usage | [main](review-main-usage-light-1440.png) | [before](review-before-usage-light-1440.png) | [after](review-after-usage-light-1440.png) |
| 1440 | light | start | [main](review-main-start-light-1440.png) | [before](review-before-start-light-1440.png) | [after](review-after-start-light-1440.png) |
| 1440 | dark | profile | [main](review-main-profile-dark-1440.png) | [before](review-before-profile-dark-1440.png) | [after](review-after-profile-dark-1440.png) |
| 1440 | dark | usage | [main](review-main-usage-dark-1440.png) | [before](review-before-usage-dark-1440.png) | [after](review-after-usage-dark-1440.png) |
| 1440 | dark | start | [main](review-main-start-dark-1440.png) | [before](review-before-start-dark-1440.png) | [after](review-after-start-dark-1440.png) |
