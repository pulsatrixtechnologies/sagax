import CompanionCore
import SwiftUI

/// Hub for the kept bot (#5648): Talk, Listen, and Change bot. Later lots
/// add continuous call (#5649) and History (#5651) on this same screen.
struct WatchBotHubView: View {
    let row: WatchBotRow
    @ObservedObject var session: WatchSession
    let onChangeBot: () -> Void
    @ObservedObject private var meeting = WatchMeeting.shared

    var body: some View {
        List {
            Section {
                HStack(spacing: 10) {
                    MascotCharacterView(bot: row.bot, size: 40)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: row.bot.name)
                            .font(.headline)
                            .lineLimit(1)
                        if !row.bot.title.isEmpty {
                            Text(verbatim: row.bot.title)
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                }
                .accessibilityElement(children: .combine)
            }
            Section {
                NavigationLink(value: WatchDestination.chat(row.id)) {
                    Label("Talk", systemImage: "bubble.left.and.bubble.right")
                }
                NavigationLink(value: WatchDestination.meeting(row.id)) {
                    if meeting.isLive(botId: row.id) {
                        WatchMeetingPill(compact: true)
                    } else {
                        Label("Listen", systemImage: "record.circle")
                    }
                }
                NavigationLink(value: WatchDestination.waiting) {
                    Label("To answer", systemImage: "tray")
                }
            }
            Section {
                Button(action: onChangeBot) {
                    Label("Change bot", systemImage: "person.2")
                }
            }
        }
        .navigationTitle(row.bot.name)
    }
}
