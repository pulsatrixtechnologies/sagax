import CompanionCore
import SwiftUI

/// Past conversations of the chosen bot (#5651): earlier stream segments.
/// Tap one to open it in WatchChat and reply by voice or quick replies.
struct WatchHistoryView: View {
    let bot: Bot
    @ObservedObject var session: WatchSession

    private var rows: [WatchHistory.Row] { WatchHistory.rows(of: bot) }

    var body: some View {
        List {
            if rows.isEmpty {
                Text("No past conversations.")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(rows) { row in
                    NavigationLink(value: WatchDestination.chat(bot.id, threadId: row.threadId)) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: row.title)
                                .font(.headline)
                                .lineLimit(2)
                            if let time = stamp(row.createdAt) {
                                Text(verbatim: time)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("History")
    }

    /// When the conversation started: the time today, else the day.
    private func stamp(_ at: Double) -> String? {
        guard at > 0 else { return nil }
        let date = Date(timeIntervalSince1970: at / 1000)
        if Calendar.current.isDateInToday(date) { return date.formatted(date: .omitted, time: .shortened) }
        return date.formatted(.dateTime.day().month(.abbreviated))
    }
}
