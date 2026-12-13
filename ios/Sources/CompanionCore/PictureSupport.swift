import Foundation

/// Whether a picture sent to a bot or to a channel is read.
///
/// The computer decides with its one picture test and publishes the answer:
/// `picturesAccepted` on a bot and on each of its threads (the model the
/// conversation runs on, or the bot's photo model), and `memberImageSupport`
/// on a channel (each member bot, on the model it runs on). The phone only
/// reads that answer here; it never judges a model itself. An older computer
/// publishes none: each caller then keeps the engine's own flag
/// (`Client.imageCapableInstanceIDs`), as before.
public enum PictureSupport {
    /// The published answer for a message to `bot` in `threadId` (the bot's
    /// open thread when nil), or nil when the computer sent none.
    public static func published(bot: Bot, threadId: String? = nil) -> Bool? {
        let thread = threadId ?? bot.threadId
        return bot.tasks?.first { $0.threadId == thread }?.picturesAccepted ?? bot.picturesAccepted
    }

    /// The published answer for one member bot of `room`, or nil when the
    /// computer sent none for it.
    public static func published(room: Room, memberId: String) -> Bool? {
        room.memberImageSupport?[memberId]
    }
}
