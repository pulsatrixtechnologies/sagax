# The devices of a contact: the model (#10243)

What a contact keeps to know which devices speak for a person. The rules are
pure functions in `server/contacts/device-rules.ts`; signatures and parsing are
in `server/contacts/device-list.ts`; this person's own keys are in
`server/contacts/keys.ts`. The code follows this page: change the page first.

A computer of a person may hold the person key. The person key therefore says
whose list it is, never which computer is right. What decides is who made the
list, how long this contact has known them, and in what order of authority.

Every time below is the reader's own clock: when this contact first saw a thing.
The window is `CONTACT_RULES.deviceLifeMs`, 30 days.

## States

A device is, for one contact:

- **new**: put on the list by one device alone, less than a window ago. It works
  at once and may do what one device may do, but is not yet one of "two devices".
- **settled**: on the first list, listed by two devices, set by a recovery sheet,
  or new for a whole window.
- **out**: removed by name, or left off a list that removes another. It has no
  access from that moment. It may answer for one window, counted from the first
  time it was put out.
- **gone**: out for a whole window. Nothing it signs counts.

A recovery sheet is new or settled in the same way. A new sheet speaks as the
one device that printed it, and falls when a device that named it is put out. A
settled sheet speaks above every device.

The whole list is **in force**, or **disputed**: then no device is accepted.

## Authority

| Who signs | May do | Is answered by |
|---|---|---|
| One device in force | renew, add, remove, name a new sheet | one device it put out: disputed |
| Two settled devices together | the same; end a dispute; bring back a device removed by the one they remove; replace a sheet no older than either of them, one window later, if neither was put out meanwhile | two settled devices they put out: disputed |
| A settled sheet | start over with the devices it lists | an older settled sheet |

Two devices count as two only against devices this contact has known for no
longer than either of them. Against an older one they count as one.

## Order between two lists

1. A settled sheet's list comes after every device's list. Between two sheets,
   the one this contact has known longer; for one sheet, its highest version.
2. A list that removes a device still accepted comes after the one in force,
   whatever the versions. What it leaves out is out with it, until a device in
   force lists it again.
3. Otherwise the higher version, then the higher digest. A list that leaves out a
   device in force and removes none is refused (`incomplete`): its author has not
   heard of that device.

A removal counts even in a list that is not the one in force. A list that names
a removed device is taken without that device, and the answer says which
(`without`). An answer to a device that was put out names who did it (`sides`):
a list by two devices has to remove one of them to count for two.

## Invariants

Tested on random sequences in `server/contacts/device-rules.property.test.ts`.

1. **Removals add up.** A device removed by name by a device in force is not
   accepted again, whatever comes after, in any order, twice or late. Only two
   settled devices together (against the one that removed it) or a settled sheet
   bring it back.
2. **The right to answer.** A device this contact knew, not out or out for less
   than a window, can always end the access of the devices it names, unless two
   devices at least as old as it put it out: its removal list is never refused
   without effect. Two devices together can, against any two.
3. **The window does not slide.** It starts when the device is first put out.
   No later change by anyone starts it again or shortens it.
4. **A sheet is never replaced by one device,** nor by devices this contact has
   known for less time than the sheet. While it is known, it takes over from any
   state, a dispute included.
5. **No date gives time.** A list more than a day ahead of the reader's clock is
   refused; a device counts for at most a window from its list's date.
6. **Fails closed.** Between equal authorities nobody is accepted.
7. **Bounded.** What a contact keeps has a ceiling and always reads back.
8. With `renewalNeedsSecondDevice`, for a person with several settled devices,
   what one device says alone neither settles nor renews: access stops one
   window after two devices, or a sheet, last stood behind the list.

## What this model cannot do

- Tell apart two computers that hold the same keys. A dispute has no end by
  itself: it lasts until a settled sheet, two older devices together, or a new
  comparison of the codes (#10244, which must start the device list over).
- Learn a removal that never arrives. With `renewalNeedsSecondDevice` off, a
  computer that holds the person key renews itself until then.
- Go back past the window. Once a device was put out for a whole window without
  an answer, or a sheet was named for a whole window by a device nobody removed,
  that change stands. An older sheet still comes first.
- Give one device the last word against two as old as it. It takes the sheet, or
  another two.
- Name for its owner a device they never heard of. The answer does (`sides`).
- Know what came before the first list a contact saw: everything on it counts as
  known for the same time.
- Tell a computer that never heard it was removed from one that answers, when its
  list names a device removed within the window. It opens a dispute all the same.
- Replace a lost sheet with one device. A new sheet works beside the old one,
  which stays good until two devices as old as it replace it, or the codes are
  compared again. Using a sheet cancels the ones this contact learned after it.
- Open the same dispute in every order. A device the person removed is out in
  any order; whether a late answer closes the person's other devices too depends
  on what came before it. And a late removal puts its own, older list in force
  until the current one is sent again.

## Limits

- A person has at most 200 devices on a list, and 1000 devices listed and removed
  together. Beyond that a new device is refused with a sentence, before anything
  is written; removing one always works. The recovery sheet starts a new count.
- A contact remembers 5000 removed keys, 1000 devices and 100 sheets of one
  person; past that the oldest removed keys and the youngest devices put out are
  forgotten first.
