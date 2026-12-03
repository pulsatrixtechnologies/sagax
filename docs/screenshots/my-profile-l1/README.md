# My profile, lot L1: switch, view state and account menu entry (#6130)

Proof for the pull request that adds the My profile switch (`features.profilePage`,
off by default) and draws every Tools page inside the profile's frame while it
is on. Every picture comes from the shell gallery (`src/gallery/app-shell-sidebar.html`)
in headless Chrome (`channel: chrome`), on the synthetic store only: no real
names, no real numbers. Light is the `daylight` skin, dark is `pulsatrix`.
"before" is the switch off (exactly what `main` shows), "after" is the switch
on, from the same build. Each name ends in `<width>-<light|dark>-<en|fr>`.

## The account menu: Tools becomes My profile

- `before-account-menu-*` - Usage, Help, Settings, Tools, with Tools open
  (Routines, Memory, Team map, Achievements).
- `after-account-menu-*` - Usage, Help, Settings, My profile (Mon profil):
  one row in Tools' place.

Widths 1280 and 390.

## A Tools page inside the frame

- `before-achievements-*` - the Achievements page as today.
- `after-achievements-*` - the same page inside the profile's frame: the
  round back (to the profile), the centred pill with the person's initials and
  name, the round close (to the chat). The page itself comes with its own lot.

Widths 1280, 700 and 390.

## The profile's own views

- `after-profile-*` - My profile's first view until its page lands (lot L5):
  the list of its views, the same rows as Tools. No back and no pill on the
  profile itself; the close goes back to the chat.
- `after-profile-edit-*` - Edit profile, the old `#achievements/settings`:
  until lot L5 it opens the Achievements settings, with back to the profile.

Widths 1280, 700 and 390.
