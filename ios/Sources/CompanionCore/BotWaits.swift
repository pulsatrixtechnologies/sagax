// Whether a bot waits for the person: the desktop's rule (`agentStateForBot`,
// src/lib/mascot.ts), read by the faces so a waiting bot is never drawn asleep.
import Foundation

extension Bot {
    /// A card or a question waits for the person: on the bot, on one of its
    /// topics, or as the last row of the conversation.
    public func waitsForPerson(last: Message?) -> Bool {
        activity == "waiting-on-you"
            || tasks?.contains { $0.activity == "waiting-on-you" } == true
            || last?.kind == .options
    }
}
