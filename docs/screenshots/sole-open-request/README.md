# The sole open request offers "Done" (#9817)

Headless captures of the gallery scene `needs-you-card` (the "needs you"
cards in a conversation), before and after the change.

- `before/`: origin/main. No card carries a done action.
- `after/`: the change. The first card, the conversation's one open request,
  carries "Done" beside its skip control; the second card, one of two open
  requests, does not offer it.

Each pair is the same scene in both skins (dark, light) and both locales
(en, fr), captured with the repository's own script
(`node scripts/capture/needs-you-card.mjs`) in headless Chrome.