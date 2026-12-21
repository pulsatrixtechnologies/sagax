# Conversation header: hideable back/forward pair (#9513)

Headless captures on the desktop shell, grok layout (the one whose header
opens with the pair). Captured with `scripts/capture/header-arrows.mjs`.

- `before-default.png`: origin/main. The pair is always drawn; nothing on it
  can be hidden.
- `after-customize-mode.png`: Customize mode with the pair selected. The pair
  wears the same grip and Hide eye as its neighbours in the zone.
- `after-hidden.png`: the saved layout hides the pair. The header draws no
  arrows and no empty slot; the keyboard shortcuts and gestures still work.