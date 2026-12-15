// #5898: a room's recorded lead, on the wire and in the client's room. The
// server keeps it (server/rooms/room-lead.ts): a change of Primary Bot hands
// the rooms the retired one still leads to the new one, and the record stays
// after its bot leaves, so the roster can say the lead left.

export interface RoomLeadRecord {
  /** The bot the person made this room's lead ("Make lead" on its row), or
   * the Primary Bot or bot that opened the room. A bot no longer in the room
   * means its lead left, until a new lead is named. Absent on rooms from
   * before the field: the routing then speaks for the lead. */
  leadBotId?: string;
}
