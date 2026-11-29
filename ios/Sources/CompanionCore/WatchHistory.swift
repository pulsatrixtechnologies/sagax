// The watch's conversation history for a chosen bot (#5651, D-20261128-032):
// past stream segments (earlier than live home), the same rule as the phone's
// topics (SingleStream). Pure rows; the watch view lists and opens them.
import Foundation

public enum WatchHistory {
    public struct Row: Equatable, Identifiable, Hashable, Sendable {
        public var threadId: String
        public var title: String
        public var createdAt: Double
        public var id: String { threadId }

        public init(threadId: String, title: String, createdAt: Double) {
            self.threadId = threadId
            self.title = title
            self.createdAt = createdAt
        }
    }

    /// Past conversations of the bot: earlier segments before live home,
    /// newest first. Empty when the bot has no earlier topic.
    public static func rows(of bot: Bot) -> [Row] {
        let home = SingleStream.home(of: bot) ?? bot.mainThreadId ?? bot.threadId
        return rows(tasks: bot.tasks, before: home)
    }

    /// Earlier stream segments before `homeThreadId`, newest first. Excludes
    /// the live home segment and anything that is not a stream segment.
    public static func rows(tasks: [BotTask]?, before homeThreadId: String) -> [Row] {
        SingleStream.earlierSegments(tasks, before: homeThreadId)
            .reversed()
            .map { task in
                Row(threadId: task.threadId, title: task.displayTitle, createdAt: task.createdAt)
            }
    }
}
