# French card words: upload reason and approval fact labels (#10382)

Before/after captures of the two cards that still read English on a French
interface, seen on the sheets of #10162. Synthetic data only, through the
repository galleries `src/gallery/attachment-uploads.html` and
`src/gallery/approval-cards.html`, headless Chrome (no window), light skin,
French, 390 and 1440 px wide.

- `upload-reason-<width>-<before|after>.png`: the attachment chip's failed
  upload. Before, the reason line reads "Connection interrupted" next to the
  French retry button; after, it reads "Connexion interrompue" from the
  catalog (`composer.upload.interrupted`). English is unchanged.
- `fact-labels-<width>-<before|after>.png`: an approval card's facts list.
  Before, the recurring connector labels stay English ("Fields", "Order By",
  "Page Size", "Resource", "Operation", "Topic"); after, they read "Champs",
  "Tri", "Taille de page", "Ressource", "Opération", "Sujet" from the
  catalog (`approval.fact.*`). A label the catalog does not know keeps its
  own name, as before.

Both sides were captured with `scripts/capture/french-card-words.mjs`: the
`before` run from a detached worktree of `origin/main`, the `after` run from
the change branch.

Cited captures in this folder (`docs/screenshots/french-card-words-10382`):

- `fact-labels-390-before.png`
- `fact-labels-390-after.png`
- `fact-labels-1440-before.png`
- `fact-labels-1440-after.png`
- `upload-reason-390-before.png`
- `upload-reason-390-after.png`
- `upload-reason-1440-before.png`
- `upload-reason-1440-after.png`