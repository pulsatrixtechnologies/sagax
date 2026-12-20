# Inspired by Dots: contrast, colour and text size (#8718)

Headless captures (real Chrome, 1440 x 900 at DPR 2, French, synthetic data).
Conversations come from the gallery `src/gallery/interface-layouts.html`
(`layout=dots&screen=chat`, skins `dots-light` and `dots-dark`), the
Accessibility card from `src/gallery/settings-2e.html?only=accessibility`, the
theme picker from `src/gallery/skin-families.html?sample=1`. Each setting is
written in the browser's storage under the person's own key before the page
loads, then read by the app's own code.

`before/` is `main`, `after/` is this change; both were retaken after `main` was merged into the branch.

| What | Files in `after/` |
|---|---|
| The look with nothing chosen | `chat-dots-{light,dark}-default.png` |
| Contrast: Medium on a device that asks for more contrast (stays as drawn) | `chat-dots-{light,dark}-contrast-medium.png` |
| Contrast: Increased | `chat-dots-{light,dark}-contrast-increased.png` |
| Contrast: System on a device that asks for more contrast | `chat-dots-{light,dark}-contrast-system-device-more.png` |
| Colour: red, pink, blue, green, yellow, a custom value (`#7c5cff`) | `chat-dots-{light,dark}-colour-*.png` |
| Text size: small, large, extra large | `chat-dots-{light,dark}-text-*.png` |
| Accessibility card under Dots, at its defaults and with Increased and Large | `appearance-accessibility-dots-*.png` |
| The Colour row of the theme picker, family look and green | `appearance-colour-dots-*.png` |
| Default layout and theme | `chat-sagax-{dark,light}-default.png`, `appearance-accessibility-sagax-dark.png` |
| Default layout with the Dots-only values stored (Medium, small) on a device that asks for more contrast | `chat-sagax-dark-with-dots-only-values.png`, `appearance-accessibility-sagax-dark-with-dots-only-values.png` |

System contrast on a device with no contrast preference is the default look.

## What the captures show

- Increased contrast: black ink in light, the dot's bubble a step further from
  the page with an edge, stronger lines, in light and in dark.
- A colour repaints the person's bubble, the buttons, the switch and the links
  together; the dot's bubble keeps its grey. With no colour chosen the bubble
  still takes the bot's colour (pink for this synthetic bot).
- Text size zooms the whole window; the message box stays at the bottom.
- The default layout is unchanged: `chat-sagax-dark-default.png` is
  pixel-identical before and after; `chat-sagax-light-default.png` differs by
  74 pixels, all in the eye of one animated mascot of the sidebar (a blink).
  With the Dots-only values stored, the default layout and its Accessibility
  card draw as without them (the same blink aside).
- Dots with nothing chosen keeps its look: `chat-dots-dark-default.png`
  differs only inside the animated mascot of the header;
  `chat-dots-light-default.png` differs there and by one level out of 255 on
  about 6,400 pixels of soft gradients and shadows (rounding, not visible).

## Notes

- The Accessibility card has no `before/` capture: on `main` that gallery page
  stops on an error of its other cards before it draws. The
  `only=accessibility` view added here draws the card alone.
- The text size captures were taken after the layouts gallery took its height
  from the window as the app does (`h-full`); the other captures before, which
  changes nothing at the default size.

Cited captures in `after/` and `before/` (`docs/screenshots/parity-8718`):

- `after/appearance-accessibility-dots-dark-increased-large.png`
- `after/appearance-accessibility-dots-dark.png`
- `after/appearance-accessibility-dots-light-increased-large.png`
- `after/appearance-accessibility-dots-light.png`
- `after/appearance-colour-dots-dark-green.png`
- `after/appearance-colour-dots-dark.png`
- `after/appearance-colour-dots-light-green.png`
- `after/appearance-colour-dots-light.png`
- `after/chat-dots-dark-colour-blue.png`
- `after/chat-dots-dark-colour-custom.png`
- `after/chat-dots-dark-colour-green.png`
- `after/chat-dots-dark-colour-pink.png`
- `after/chat-dots-dark-colour-red.png`
- `after/chat-dots-dark-colour-yellow.png`
- `after/chat-dots-dark-contrast-increased.png`
- `after/chat-dots-dark-contrast-medium.png`
- `after/chat-dots-dark-contrast-system-device-more.png`
- `after/chat-dots-dark-text-large.png`
- `after/chat-dots-dark-text-small.png`
- `after/chat-dots-dark-text-xlarge.png`
- `after/chat-dots-light-colour-blue.png`
- `after/chat-dots-light-colour-custom.png`
- `after/chat-dots-light-colour-green.png`
- `after/chat-dots-light-colour-pink.png`
- `after/chat-dots-light-colour-red.png`
- `after/chat-dots-light-colour-yellow.png`
- `after/chat-dots-light-contrast-increased.png`
- `after/chat-dots-light-contrast-medium.png`
- `after/chat-dots-light-contrast-system-device-more.png`
- `after/chat-dots-light-text-large.png`
- `after/chat-dots-light-text-small.png`
- `after/chat-dots-light-text-xlarge.png`
- `before/appearance-colour-dots-dark.png`
- `before/appearance-colour-dots-light.png`
