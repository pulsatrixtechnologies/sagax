# Remote control consent: no picture before the person accepts

Captures referenced in the pull request description: the chat card, the panel
row and the control window of a computer that joined the session with the
remote access app, while the person on site has not accepted the stream yet,
in a light and a dark theme.

- `*-card-*`: the chat card in its Running state, with the Take control button
  and no still picture.
- `*-thumb-*`: the panel row, showing the monitor icon and no still picture.
- `*-window-*`: the control window, showing the connecting state and no frame
  before the first frame of an accepted stream.

File names: `after-<part>-<theme>.png`, themes `light` and `dark`. Headless
Chrome against a development server with invented session data (one attended
computer joined with the app, consent pending), French interface. No real
person data.
Files in this folder: `after-waiting-card-light.png`, `after-waiting-card-dark.png`,
`after-waiting-thumb-light.png`, `after-waiting-thumb-dark.png`,
`after-waiting-window-light.png`, `after-waiting-window-dark.png`.
