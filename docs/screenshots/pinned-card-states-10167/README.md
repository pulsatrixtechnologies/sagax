# Card states of the #10167 partial fix, before and after

Every card state the pull request description names, on the real components
with synthetic data, through the gallery scene `src/gallery/pinned-all-kinds.html`
and the script `scripts/capture/pinned-card-states.mjs`. Light and dark,
French and English, at 390 and 1440 px, headless Chrome only.

`before-` comes from origin/main, `after-` from the branch: the same scene
files, the app code differs. Each file is named
`<tag>-<state>-<width>-<theme>-<lang>.png`.

The seven states:

- `facts` (case `qfacts`): the ask_choice question that holds no turn, pinned.
  Before, the pinned card showed neither the bot's facts nor each option's
  detail (#2909); after, the facts table sits above the sentence and each
  option's detail under its row (Budget 120 USD, Latency 40 ms; "The cheapest
  region").
- `failed` (case `qfailed&fail=1`): a multi-select answer that did not go
  through. The first pick is checked, the send fails: the card says the answer
  did not go through and keeps the checked pick for a retry. The behaviour
  already existed on main, so before and after match: this is the guard the
  description asks for, not a change.
- `narrow-header` (case `qsteps`): the two-step form whose rows name no chip
  label. Before, the step chips read "Question 1" and "Question 2"; after,
  each chip names its step by its question ("Which room?", "At what time?").
- `consent` (case `consent`): a meeting's consent request on the pinned card.
  Before, it drew as words with no button; after, the conversation's own
  MeetingCard with its buttons.
- `draft-kept` (case `form`): the routine's checklist form with the third
  draft unchecked: the pick stays changed on the card. Unchanged before and
  after (the reload-loss defect is left for a later pass).
- `hint-touch` (case `qsteps`, touch emulated, `pointer: coarse`): the wizard's
  keyboard hint. Before, the "1-9 to choose…" line is drawn on a touch screen;
  after, the media query hides it and the Next button takes its place.
- `review-send` (case `qsteps`): the wizard's review step with its Send
  button. Unchanged before and after (the review step's Send position is left
  for a later pass).

Files:

- before-facts-390-light-fr.png / after-facts-390-light-fr.png
- before-facts-390-light-en.png / after-facts-390-light-en.png
- before-facts-390-dark-fr.png / after-facts-390-dark-fr.png
- before-facts-390-dark-en.png / after-facts-390-dark-en.png
- before-facts-1440-light-fr.png / after-facts-1440-light-fr.png
- before-facts-1440-light-en.png / after-facts-1440-light-en.png
- before-facts-1440-dark-fr.png / after-facts-1440-dark-fr.png
- before-facts-1440-dark-en.png / after-facts-1440-dark-en.png
- before-failed-390-light-fr.png / after-failed-390-light-fr.png
- before-failed-390-light-en.png / after-failed-390-light-en.png
- before-failed-390-dark-fr.png / after-failed-390-dark-fr.png
- before-failed-390-dark-en.png / after-failed-390-dark-en.png
- before-failed-1440-light-fr.png / after-failed-1440-light-fr.png
- before-failed-1440-light-en.png / after-failed-1440-light-en.png
- before-failed-1440-dark-fr.png / after-failed-1440-dark-fr.png
- before-failed-1440-dark-en.png / after-failed-1440-dark-en.png
- before-narrow-header-390-light-fr.png / after-narrow-header-390-light-fr.png
- before-narrow-header-390-light-en.png / after-narrow-header-390-light-en.png
- before-narrow-header-390-dark-fr.png / after-narrow-header-390-dark-fr.png
- before-narrow-header-390-dark-en.png / after-narrow-header-390-dark-en.png
- before-narrow-header-1440-light-fr.png / after-narrow-header-1440-light-fr.png
- before-narrow-header-1440-light-en.png / after-narrow-header-1440-light-en.png
- before-narrow-header-1440-dark-fr.png / after-narrow-header-1440-dark-fr.png
- before-narrow-header-1440-dark-en.png / after-narrow-header-1440-dark-en.png
- before-consent-390-light-fr.png / after-consent-390-light-fr.png
- before-consent-390-light-en.png / after-consent-390-light-en.png
- before-consent-390-dark-fr.png / after-consent-390-dark-fr.png
- before-consent-390-dark-en.png / after-consent-390-dark-en.png
- before-consent-1440-light-fr.png / after-consent-1440-light-fr.png
- before-consent-1440-light-en.png / after-consent-1440-light-en.png
- before-consent-1440-dark-fr.png / after-consent-1440-dark-fr.png
- before-consent-1440-dark-en.png / after-consent-1440-dark-en.png
- before-draft-kept-390-light-fr.png / after-draft-kept-390-light-fr.png
- before-draft-kept-390-light-en.png / after-draft-kept-390-light-en.png
- before-draft-kept-390-dark-fr.png / after-draft-kept-390-dark-fr.png
- before-draft-kept-390-dark-en.png / after-draft-kept-390-dark-en.png
- before-draft-kept-1440-light-fr.png / after-draft-kept-1440-light-fr.png
- before-draft-kept-1440-light-en.png / after-draft-kept-1440-light-en.png
- before-draft-kept-1440-dark-fr.png / after-draft-kept-1440-dark-fr.png
- before-draft-kept-1440-dark-en.png / after-draft-kept-1440-dark-en.png
- before-hint-touch-390-light-fr.png / after-hint-touch-390-light-fr.png
- before-hint-touch-390-light-en.png / after-hint-touch-390-light-en.png
- before-hint-touch-390-dark-fr.png / after-hint-touch-390-dark-fr.png
- before-hint-touch-390-dark-en.png / after-hint-touch-390-dark-en.png
- before-hint-touch-1440-light-fr.png / after-hint-touch-1440-light-fr.png
- before-hint-touch-1440-light-en.png / after-hint-touch-1440-light-en.png
- before-hint-touch-1440-dark-fr.png / after-hint-touch-1440-dark-fr.png
- before-hint-touch-1440-dark-en.png / after-hint-touch-1440-dark-en.png
- before-review-send-390-light-fr.png / after-review-send-390-light-fr.png
- before-review-send-390-light-en.png / after-review-send-390-light-en.png
- before-review-send-390-dark-fr.png / after-review-send-390-dark-fr.png
- before-review-send-390-dark-en.png / after-review-send-390-dark-en.png
- before-review-send-1440-light-fr.png / after-review-send-1440-light-fr.png
- before-review-send-1440-light-en.png / after-review-send-1440-light-en.png
- before-review-send-1440-dark-fr.png / after-review-send-1440-dark-fr.png
- before-review-send-1440-dark-en.png / after-review-send-1440-dark-en.png

Reproduce: `node scripts/capture/pinned-card-states.mjs --out DIR --tag after`
in this tree, and the same command with `--tag before` in a checkout of
origin/main carrying the same two scene files.