# Untitled thread label and recall chip, French (#10231)

Two surfaces, before and after, in a French interface and an English one,
light and dark, at 390 and 1440 px. Captured headless (Chrome) from the
gallery scenes with synthetic data:

- `shell`: `src/gallery/app-shell-sidebar.html?untitled=1`, the real app
  shell with the thread list in the sidebar. Atlas holds a conversation with
  no message yet, stored under the sentinel title the server keeps
  ("New thread", English data); the row reads it in the app language. At
  390 px the sidebar is the drawer, opened for the shot.
- `room`: `src/gallery/group-route-refusal.html?case=answered&recall=1`, the
  real room (GroupView) ending on the crossing chip the server posts when a
  bot answers with something it recalled from a private chat, over the answer
  under it. The chip's text is written by the server's own
  `recallCrossingLabel`.

`before-` comes from origin/main, `after-` from the branch: the same scene
files, the app code differs. In French the row reads « Nouveau fil » instead
of "New thread" and the chip « Nimbus a rappelé 2 messages de sa discussion
privée avec toi » instead of the English line. The English pairs are the
unchanged proof: the sentinel and the chip stay in English.

- before-390-shell-light-fr.png
- after-390-shell-light-fr.png
- before-390-shell-dark-fr.png
- after-390-shell-dark-fr.png
- before-1440-shell-light-fr.png
- after-1440-shell-light-fr.png
- before-1440-shell-dark-fr.png
- after-1440-shell-dark-fr.png
- before-390-room-light-fr.png
- after-390-room-light-fr.png
- before-390-room-dark-fr.png
- after-390-room-dark-fr.png
- before-1440-room-light-fr.png
- after-1440-room-light-fr.png
- before-1440-room-dark-fr.png
- after-1440-room-dark-fr.png
- before-390-shell-light-en.png
- after-390-shell-light-en.png
- before-390-shell-dark-en.png
- after-390-shell-dark-en.png
- before-1440-shell-light-en.png
- after-1440-shell-light-en.png
- before-1440-shell-dark-en.png
- after-1440-shell-dark-en.png
- before-390-room-light-en.png
- after-390-room-light-en.png
- before-390-room-dark-en.png
- after-390-room-dark-en.png
- before-1440-room-light-en.png
- after-1440-room-light-en.png
- before-1440-room-dark-en.png
- after-1440-room-dark-en.png