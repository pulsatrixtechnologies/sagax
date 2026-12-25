# French leftovers: sign-in, loading, usage, copies, plurals (#10407)

Before/after captures of every screen the localization change touches: the
sign-in refusal screen, the never-connected loading screen, the sidebar's
collapsed-section attention line, the Appearance hidden rows, the tool grants'
expiry, the usage breakdown's project buckets, the plan usage resets line, a
trace's turns line and a project's file sizes. Synthetic data only, through
the repository galleries, headless Chrome (no window), light and dark skins,
390 and 1440 px wide.

French: before and after, both skins, both widths. English: after in both
skins and before in light at 1440 px, the one language check per side. Both
sides were captured with `scripts/capture/french-leftovers-10407.mjs`: the
`before` run from a worktree of `origin/main` carrying the same gallery
fixtures, the `after` run from the change branch. The gallery scenes
`pair-sign-in` and `shell-start-hint` are new here; the fixtures' new hooks
(`expSoon=1`, `firstOne=1`, the project group of the usage answers, the store
provider and fetch stand-in of the usage-limits gallery) are the same on both
sides.

- `pair-sign-in-*`: the sign-in refusal screen. Before, the reason line is
  the server's raw 401 ("unauthorized: this browser is not signed in. ...
  openmausbot serve or openmausbot pair ..."); after, the catalog line in the
  reader's language ("Ce navigateur n'est pas connecté. ..." in French, "This
  browser is not signed in. ... sagax serve or sagax pair ..." in English).
  The English capture is the one place the English wording moves: the raw
  server line named the old CLI and the old settings section.
- `shell-start-hint-*`: the never-connected loading screen. Before, the hint
  under "Connexion au serveur des bots..." is the hardcoded English "Start it
  with"; after, the catalog's `app.startHint` ("Démarre-le avec" in French,
  "Start it with" in English, unchanged).
- `sidebar-attention-*`: the sidebar's collapsed "Mon équipe" section with
  three bots waiting and four unread. The French attention line is
  screen-reader-only text (sr-only), so the badges are the visible part and
  look the same on both sides: before the announced line reads "3 waiting for
  you, 4 unread", after "3 en attente de toi, 4 non lus". English is unchanged
  ("3 waiting for you, 4 unread").
- `appearance-hidden-*`: Settings > Appearance with one bot hidden from the
  sidebar. Before, the row under "Masqués de la barre latérale" reads "1
  masqués"; after, "1 masqué". English "{count} hidden" is unchanged on both
  sides.
- `tool-grants-*`: Settings > Autorisations > Mes accès aux outils with one
  grant expiring tomorrow. Before, "Active · Expire dans 1 jours"; after,
  "Active · Expire dans 1 jour". English moves with it: "Expires in 1 days"
  becomes "Expires in 1 day".
- `usage-breakdown-project-*`: Settings > Utilisation, breakdown on "Par
  projet". Before, the server's bucket key shows as the raw label
  "unassigned"; after, the catalog labels it ("Non assigné" in French,
  "Unassigned" in English). The English capture is the second place the
  English wording moves.
- `usage-limits-resets-*`: the plan usage resets line ("Remise à zéro dans 2
  jours" / "Resets in 2 days"). Unchanged on both sides and in both languages:
  the singular key the change adds covers a one-day reset, which the day
  branch cannot produce (it starts at 36 h, where the rounded day count is
  already 2), so the captures show the surface with its plural line.
- `usage-trace-turns-*`: the traces table with one job of a single turn.
  Before, the row reads "1 tours" (French) / "1 turns" (English); after, "1
  tour" / "1 turn".
- `project-file-sizes-*`: a project's instructions and files. Before, the
  sizes are the English units ("140 B / 11.7 KB", "212.0 KB"); after, the
  French units and decimal comma ("140 o / 12 Ko", "212 Ko"). English is
  unchanged on both sides.

Files in this folder (`docs/screenshots/french-leftovers-10407`):- `before/appearance-hidden-en-light-1440.png`
- `before/appearance-hidden-fr-dark-1440.png`
- `before/appearance-hidden-fr-dark-390.png`
- `before/appearance-hidden-fr-light-1440.png`
- `before/appearance-hidden-fr-light-390.png`
- `before/pair-sign-in-en-light-1440.png`
- `before/pair-sign-in-fr-dark-1440.png`
- `before/pair-sign-in-fr-dark-390.png`
- `before/pair-sign-in-fr-light-1440.png`
- `before/pair-sign-in-fr-light-390.png`
- `before/project-file-sizes-en-light-1440.png`
- `before/project-file-sizes-fr-dark-1440.png`
- `before/project-file-sizes-fr-dark-390.png`
- `before/project-file-sizes-fr-light-1440.png`
- `before/project-file-sizes-fr-light-390.png`
- `before/shell-start-hint-en-light-1440.png`
- `before/shell-start-hint-fr-dark-1440.png`
- `before/shell-start-hint-fr-dark-390.png`
- `before/shell-start-hint-fr-light-1440.png`
- `before/shell-start-hint-fr-light-390.png`
- `before/sidebar-attention-en-light-1440.png`
- `before/sidebar-attention-fr-dark-1440.png`
- `before/sidebar-attention-fr-dark-390.png`
- `before/sidebar-attention-fr-light-1440.png`
- `before/sidebar-attention-fr-light-390.png`
- `before/tool-grants-en-light-1440.png`
- `before/tool-grants-fr-dark-1440.png`
- `before/tool-grants-fr-dark-390.png`
- `before/tool-grants-fr-light-1440.png`
- `before/tool-grants-fr-light-390.png`
- `before/usage-breakdown-project-en-light-1440.png`
- `before/usage-breakdown-project-fr-dark-1440.png`
- `before/usage-breakdown-project-fr-dark-390.png`
- `before/usage-breakdown-project-fr-light-1440.png`
- `before/usage-breakdown-project-fr-light-390.png`
- `before/usage-limits-resets-en-light-1440.png`
- `before/usage-limits-resets-fr-dark-1440.png`
- `before/usage-limits-resets-fr-dark-390.png`
- `before/usage-limits-resets-fr-light-1440.png`
- `before/usage-limits-resets-fr-light-390.png`
- `before/usage-trace-turns-en-light-1440.png`
- `before/usage-trace-turns-fr-dark-1440.png`
- `before/usage-trace-turns-fr-dark-390.png`
- `before/usage-trace-turns-fr-light-1440.png`
- `before/usage-trace-turns-fr-light-390.png`
- `after/appearance-hidden-en-dark-1440.png`
- `after/appearance-hidden-en-light-1440.png`
- `after/appearance-hidden-fr-dark-1440.png`
- `after/appearance-hidden-fr-dark-390.png`
- `after/appearance-hidden-fr-light-1440.png`
- `after/appearance-hidden-fr-light-390.png`
- `after/pair-sign-in-en-dark-1440.png`
- `after/pair-sign-in-en-light-1440.png`
- `after/pair-sign-in-fr-dark-1440.png`
- `after/pair-sign-in-fr-dark-390.png`
- `after/pair-sign-in-fr-light-1440.png`
- `after/pair-sign-in-fr-light-390.png`
- `after/project-file-sizes-en-dark-1440.png`
- `after/project-file-sizes-en-light-1440.png`
- `after/project-file-sizes-fr-dark-1440.png`
- `after/project-file-sizes-fr-dark-390.png`
- `after/project-file-sizes-fr-light-1440.png`
- `after/project-file-sizes-fr-light-390.png`
- `after/shell-start-hint-en-dark-1440.png`
- `after/shell-start-hint-en-light-1440.png`
- `after/shell-start-hint-fr-dark-1440.png`
- `after/shell-start-hint-fr-dark-390.png`
- `after/shell-start-hint-fr-light-1440.png`
- `after/shell-start-hint-fr-light-390.png`
- `after/sidebar-attention-en-dark-1440.png`
- `after/sidebar-attention-en-light-1440.png`
- `after/sidebar-attention-fr-dark-1440.png`
- `after/sidebar-attention-fr-dark-390.png`
- `after/sidebar-attention-fr-light-1440.png`
- `after/sidebar-attention-fr-light-390.png`
- `after/tool-grants-en-dark-1440.png`
- `after/tool-grants-en-light-1440.png`
- `after/tool-grants-fr-dark-1440.png`
- `after/tool-grants-fr-dark-390.png`
- `after/tool-grants-fr-light-1440.png`
- `after/tool-grants-fr-light-390.png`
- `after/usage-breakdown-project-en-dark-1440.png`
- `after/usage-breakdown-project-en-light-1440.png`
- `after/usage-breakdown-project-fr-dark-1440.png`
- `after/usage-breakdown-project-fr-dark-390.png`
- `after/usage-breakdown-project-fr-light-1440.png`
- `after/usage-breakdown-project-fr-light-390.png`
- `after/usage-limits-resets-en-dark-1440.png`
- `after/usage-limits-resets-en-light-1440.png`
- `after/usage-limits-resets-fr-dark-1440.png`
- `after/usage-limits-resets-fr-dark-390.png`
- `after/usage-limits-resets-fr-light-1440.png`
- `after/usage-limits-resets-fr-light-390.png`
- `after/usage-trace-turns-en-dark-1440.png`
- `after/usage-trace-turns-en-light-1440.png`
- `after/usage-trace-turns-fr-dark-1440.png`
- `after/usage-trace-turns-fr-dark-390.png`
- `after/usage-trace-turns-fr-light-1440.png`
- `after/usage-trace-turns-fr-light-390.png`
