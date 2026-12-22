# Listen to a draft before sending it

Headless captures (Chrome, 1440x900 @2x) of the conversation screen with a
typed draft, before and after the change, in two layouts.

- `before-draft/` : the message bar without the read-aloud button.
- `after-draft/` : the same conversation with the button in the bar, next to
  the microphone. Nothing else moves: a full pass over all interface layouts
  (`scripts/capture/interface-layouts.mjs`, before and after) differs only in
  the clock the page draws, and an empty draft draws no button at all.
