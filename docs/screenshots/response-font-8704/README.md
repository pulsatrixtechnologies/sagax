# The response font of the Inspired by Claude theme (#8704)

Headless captures (real Chrome, gallery `src/gallery/interface-layouts.html`
with `&reply=long`, French, 1440 x 900 at DPR 2), the theme in light
(`claude-light`) and dark (`claude-dark`).

`claude-*-interface`: the response font at "Same as interface", which is also
what the theme drew before the change: one face on the window and on the
replies.

`claude-*-serif`: the response font at "Serif". The replies wear the serif;
the person's messages, the sidebar, the reply box and the page pane keep the
interface font, and the line of code keeps its monospace face. Read in the
same browser session: the replies' computed family starts with the serif
stack, every other surface's is unchanged.

`default-*-interface` and `default-*-serif-stamped`: the default Sagax layout
in light (`daylight`) and dark (`pulsatrix`), without and with the choice
stamped on the page. The two files of each pair are byte for byte the same:
no other theme reads the choice.

The gallery does not apply the preset's settings, so the replies keep their
bubbles here; with the preset applied they are drawn without.

Cited captures in this folder (`docs/screenshots/response-font-8704`):

- `claude-dark-interface.png`
- `claude-dark-serif.png`
- `claude-light-interface.png`
- `claude-light-serif.png`
- `default-dark-interface.png`
- `default-dark-serif-stamped.png`
- `default-light-interface.png`
- `default-light-serif-stamped.png`
