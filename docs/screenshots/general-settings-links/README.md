# General settings links with stable customization IDs (#5728)

Headless Chrome captures (real Chrome through
`scripts/capture/settings-pages.mjs`, gallery `src/gallery/settings-pages.html`
with `section=general`, English and French, light and dark skins, 1440 x 1600
viewport, DPR 2, the dialog drawn at its full height) of the General settings
page, before and after the change that registers the six sub-page links in
`src/lib/ui-schema/inventory.ts`.

Reproduce with:

```sh
node scripts/capture/settings-pages.mjs --sections general --lang en \
  --prefix before --width 1440 --height 1600
```

and again with `--lang fr`, `--prefix after`, once per language and phase.

Names are `<lang>-<skin>-<phase>.png`: lang `en` or `fr`, skin `light` or
`dark`, phase `before` (the change's base commit) or `after` (the change's
head). The eight files: `en-light-before.png`, `en-light-after.png`,
`en-dark-before.png`, `en-dark-after.png`, `fr-light-before.png`,
`fr-light-after.png`, `fr-dark-before.png`, `fr-dark-after.png`.

The change adds inventory entries and a coverage test; it changes no
rendering, so every before/after pair is byte-identical. The captures show
the page the inventory measures: Appearance (Mode, Accent, Language, More
appearance), Input (Send messages with, Microphone), Updates, Notifications
(invite, approval chime, More notifications) and System (Backups and
storage, Advanced). The gallery sample draws neither the Mascots group
(`SHOW_MASCOTS` is off) nor the desktop-only Shortcuts row, so their
inventory rectangles are reserved below the last measured row instead of
displacing the measured ones.