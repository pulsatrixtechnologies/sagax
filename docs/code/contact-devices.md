# The devices of a contact: the model (#10243)

What a contact keeps to know which devices speak for a person. The rules are
pure functions in `server/contacts/device-rules.ts`; signatures and parsing are
in `server/contacts/device-list.ts`; this person's own keys are in
`server/contacts/keys.ts`. The code follows this page: change the page first.

A computer of a person may hold the person key. The person key therefore says
whose list it is, never which computer is right. What decides is who made the
list, how long this contact has known them, and in what order of authority.

Every time below is the reader's own clock: when this contact first saw a thing.

Two durations, never the same one:

- The **delay** is the person's choice (`ContactStore.setDeviceLife`, 7 days or
  more, 30 to start with, D-20261224-035): how long a device is accepted without
  being renewed, so how long a contact who missed a removal still accepts it. It
  applies both ways: it is the expiry written on the person's own lists, and what
  they grant to the lists they receive. Between two people the shorter counts.
- The **window** is `ANSWER_WINDOW_MS`, 30 days, not a setting: how long a device
  that was put out may answer, and how long a new device or a new sheet waits
  before it counts as an old one. A change of the delay moves no window.

## States

A device is, for one contact:

- **new**: put on the list by one device alone, less than a window ago. It works
  at once and may do what one device may do, but is not yet one of "two devices".
- **settled**: on the first list, listed by two devices, set by a recovery sheet,
  or new for a whole window.
- **out**: removed by name, left off a list that removes another, or left off a
  list that removes the device that brought it in. It has no access from that
  moment. It may answer for one window, counted from the first
  time it was put out.
- **gone**: out for a whole window. Nothing it signs counts.

A device **came in by** the last device that listed it, unless that one itself
came in by it. A first list, and a settled sheet, bring devices in by nobody.
The **line** of a device is the one it came in by, the one that one came in by,
and so on. A line does not stop at a device this contact forgot: the contact
keeps what a forgotten device came in by for as long as a device it still knows
came in through it, or was put out by it (`KnownDevices.lines`). A forgotten
device that one of those lists again still came in by the same one as before.

A recovery sheet is new or settled in the same way. A new sheet speaks as the
one device that printed it, and falls when a device that named it is put out. A
settled sheet speaks above every device.

The whole list is **in force**, or **disputed**: then no device is accepted.

## Authority

| Who signs | May do | Is answered by |
|---|---|---|
| One device in force | renew, add, remove, name a new sheet | one device it put out, that removes it in turn: disputed |
| Two settled devices together | the same; end a dispute; bring back a device removed by the one they remove; replace a sheet no older than either of them, one window later, if neither was put out meanwhile | two settled devices they put out: disputed |
| A settled sheet | start over with the devices it lists | an older settled sheet |

Two devices count as two only against devices this contact has known for no
longer than either of them. Against an older one they count as one.

## Order between two lists

1. A settled sheet's list comes after every device's list. Between two sheets,
   the one this contact has known longer; for one sheet, its highest version.
2. A list that removes a device still accepted comes after the one in force,
   whatever the versions. What it leaves out is out with it, until a device in
   force lists it again. When the devices it names were all out already, and what
   is still accepted came in by them, the answer is `incomplete` that one time,
   with those devices (`sides`): the list is in force, and its author learns of
   them.
3. Otherwise the higher version, then the higher digest. A list that leaves out a
   device in force and removes none is refused (`incomplete`): its author has not
   heard of that device, and the answer names it (`sides`), to add or to remove.

A removal counts even in a list that is not the one in force. A list that names
a removed device is taken without that device, and the answer says which
(`without`).

A list **removes** a device when it names it as removed, or names one it came in
by, near or far, and has neither it nor any device in between. A device that was put out **answers**
only with a list that removes one of those that put it out. Any other list it
made, before or since, late or for the second time, changes nothing: it is
refused (`removed`) with the devices to name (`sides`). A list by two devices has
to name all of them to count for two. A dispute has two sides, those that put the
others out (`by`) and the others: two older devices end it with a list that names
the whole of one.

The person can remove a device that was never on their own list
(`ContactKeyStore.removeDevice`): that is how `sides` is acted on. It is theirs
to decide; nothing is removed on a contact's word alone.

## Invariants

Tested on random sequences in `server/contacts/device-rules.property.test.ts` and
`server/contacts/device-rules.replay.property.test.ts`.

1. **Removals add up.** A device removed by name by a device in force is not
   accepted again, whatever comes after, in any order, twice or late. When it is
   removed, so is what came in by it, near or far and whatever this contact
   forgot in between, unless the list names that or somebody else listed it
   since. Only two
   settled devices together (against the one that removed it) or a settled sheet
   bring it back.
2. **The right to answer.** A device this contact knew, in force, can always end
   the access of the devices it names. One that is out for less than a window can
   too, once it names a device that put it out, or the one that device came in by,
   unless two devices at least as old as it did it. The answer says whom to name.
   Two devices together can, against any two.
3. **The window does not slide.** It starts when the device is first put out.
   No later change by anyone starts it again or shortens it, the delay included.
4. **A sheet is never replaced by one device,** nor by devices this contact has
   known for less time than the sheet. While it is known, it takes over from any
   state, a dispute included.
5. **No date gives time.** A list more than a day ahead of the reader's clock is
   refused; a device counts for at most a window from its list's date.
6. **Fails closed.** Between equal authorities nobody is accepted.
   **And only between them:** a device's list opens a dispute only when its author
   and a device that put it out removed each other. Lists that are late, repeated,
   out of order, or made by a computer that was never told it is out, open none.
7. **Bounded.** What a contact keeps has a ceiling and always reads back.
8. With `renewalNeedsSecondDevice`, for a person with several settled devices,
   what one device says alone neither settles nor renews: access stops one
   delay after two devices, or a sheet, last stood behind the list.
9. **A running Sagax is never refused for its age.** A list is made again every 3
   days (`RENEW_EVERY_MS`) whatever the delays, when the person changes theirs,
   and before it is sent. The shortest delay is more than twice that. After a
   time apart longer than the delay, the first link is enough.

## After comparing codes

Each person confirms the same 48 hexadecimal characters in twelve groups of
four. Each confirmation clears the device list held for the other person,
even on a repeat comparison. Keep the last receipt for the opposite direction.
Before deciding what to send, exchange current receipts in both directions.
A person holding no list returns `{}` even if no list arrived this round.
Record it with `noteListReceipt` before calling `listsFor`. This makes the
sender supply a first list immediately, even if the two people confirm at
different times. Answer an incoming list with `receiptOf` as usual.

## What the two people can see

The rules say it; the screens are later lots. The contact reads
`ContactStore.devicesStanding`, the owner `ContactKeyStore.listsFor`, from the
contact's last answer.

- **A sheet about to end.** Two devices named another sheet in its place: said
  from the first day, with the day it ends and who did it (`endsAt`, `endedBy`;
  `ending` for the owner). Removing one of the two before that day keeps it.
- **A sheet the owner's computer does not know** (`strangeSheets`), new or
  settled. The contact is then `partial`, never `up_to_date`. The screen says: if
  you did not print it, compare the codes again.
- **A dispute**, and the new sheet that opened it when it was one
  (`disputed.sheet`), whatever became of the last list.
- **One computer can renew itself alone** (`renewsAlone`), a removed one too while
  the removal has not arrived (D-20261224-039: accepted, and said on the
  contact's card).
- **Access at once for a contact added by a link**, marked to verify until the
  codes are compared (`verifiedAt` absent, D-20261224-036).

## What this model cannot do

- Tell apart two computers that hold the same keys. A dispute has no end by
  itself: it lasts until a settled sheet, two older devices together, or a new
  comparison of the codes (#10244, which must start the device list over).
- Learn a removal that never arrives. A computer that holds the person key renews
  itself until then (D-20261224-039), so the delay bounds only a device that does
  not hold it. `renewalNeedsSecondDevice` is written and tested for the other
  choice, and off.
- Go back past the window. Once a device was put out for a whole window without
  an answer, or a sheet was named for a whole window by a device nobody removed,
  that change stands, even when that device is removed later. An older sheet still
  comes first. Both are said (above); only a new comparison of the codes ends a
  settled sheet nobody here printed.
- Give one device the last word against two as old as it. It takes the sheet, or
  another two.
- Name for its owner a device they never heard of. The answer does (`sides`), and
  until the owner acts on it a device that came in by nobody they removed stays
  accepted.
- Settle at the first try for a device that was put out by one it never heard of
  and cannot place: its removal changes nothing until it names one of `sides`.
- Know what came before the first list a contact saw: everything on it counts as
  known for the same time.
- Replace a lost sheet with one device. A new sheet works beside the old one,
  which stays good until two devices as old as it replace it, or the codes are
  compared again. So a person who had one device when they printed it cannot
  cancel it later either: every other device is younger than the sheet. Nor can
  anyone cancel a sheet that was used once: every device after it is younger. The
  screen that prints a sheet has to say so. Using a sheet cancels the ones this
  contact learned after it.
- Settle a dispute with a new sheet. A person whose only sheet is less than a
  window old, and whose devices are in dispute, compares the codes again.
- Tell two honest computers that removed each other without knowing it from a
  disagreement: it is one.
- Keep the current list in force when an older removal arrives after it: that
  older list is in force until the current one is sent again.
- Name, in the answer to a list that is taken, the devices that list put out by
  leaving them out. Such a device learns it from the answer to its own next list
  (`removed`, with `sides`).

## Limits

- A person has at most 200 devices on a list, and 1000 devices listed and removed
  together. Beyond that a new device is refused with a sentence, before anything
  is written; removing a listed one always works. Removing one that was never
  listed is refused with the same sentence at that same total. The recovery sheet
  starts a new count.
- The delay is 7 days or more. Shorter than 7 comes too close to the 3 days
  between two renewals: a person whose Sagax runs could be refused for the age of
  their list. Nothing is chosen for the person at the long end: the one bound
  there is 100 years, so that a date stays a date.
- A contact remembers 5000 removed keys, 1000 devices and 100 sheets of one
  person; past that the oldest removed keys and the youngest devices put out are
  forgotten first.
- A contact remembers what 1000 forgotten devices came in by. Past that a line
  loses the names forgotten last, never its first one: the devices on it then
  came in by the one before the name that went, so removing the first of a line
  still removes all of it.
