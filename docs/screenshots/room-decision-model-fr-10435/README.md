# French notice for the decision-model-off room (#10435)

Before/after captures of the notice over the conversation of a room whose
decision model is off. It stayed English on a French interface because the
two catalog keys it reads (`room.responder.jevOffHint`,
`room.responder.jevOffOpen`) had no French entry. Synthetic data only,
through the repository gallery `src/gallery/group-route-refusal.html` (a room
whose default responder is Auto and whose config has no decision model),
headless Chrome (no window), light skin, French, 390 and 1440 px wide.

- `decision-off-<width>-<before|after>.png`: the room notice and its link.
  Before, the line reads "The decision model is off, so Nimbus answers plain
  messages in this Auto room. Turn on the decision model" inside an otherwise
  French room; after, it reads "Le modèle de décision est désactivé, donc
  Nimbus répond aux messages simples dans ce salon Auto. Activer le modèle de
  décision" from the catalog. English is unchanged. The hint line is the
  secondary grey of the theme, so its accents are faint at capture scale; the
  link and the room text around it carry the same French string at full
  weight.

Both sides were captured with `scripts/capture/room-decision-model-off-fr.mjs`:
the `before` run from a detached worktree of `origin/main`, the `after` run
from the change branch.

Cited captures in this folder (`docs/screenshots/room-decision-model-fr-10435`):

- `decision-off-390-before.png`
- `decision-off-390-after.png`
- `decision-off-1440-before.png`
- `decision-off-1440-after.png`