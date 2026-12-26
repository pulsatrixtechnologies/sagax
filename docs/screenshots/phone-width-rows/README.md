# Settings and bot profile at phone width (#10221)

The real pages in their galleries, synthetic data, French, long values, before
(`origin/main`) and after, 390 and 1440 px. Taken by
`scripts/capture/phone-width-rows.mjs`. At 1440 px nothing moves; only the
keyboard focus ring of a tab is now drawn inside the tab.

- Settings > Bot, the voice row: the test button keeps to one line:
  `before-voice-light-390.png`, `after-voice-light-390.png`
  `before-voice-dark-390.png`, `after-voice-dark-390.png`
  `before-voice-light-1440.png`, `after-voice-light-1440.png`
  `before-voice-dark-1440.png`, `after-voice-dark-1440.png`
- Settings > Usage: the breakdown tabs scroll inside the card, the page no longer slides sideways:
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
before this rework; the voice row also shows `origin/main`.

- Bot profile tabs, keyboard focus on the first, a middle and the last tab:
  `focus-profile-320.png`
  `focus-profile-390.png`
  `focus-profile-1440.png`
- Usage tabs, keyboard focus on the first and the last tab:
  `focus-usage-320.png`
  `focus-usage-390.png`
  `focus-usage-1440.png`
- Voice row: at 320 px the test button goes under the list, which keeps the name readable:
  `voice-row-320.png`
  `voice-row-390.png`
  `voice-row-1440.png`
