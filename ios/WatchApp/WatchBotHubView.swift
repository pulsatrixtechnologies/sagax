import CompanionCore
import SwiftUI

/// Hub for the kept bot (#5648): Talk, Call (#5649), Listen (#5650), History
/// (#5651), and Change bot.
struct WatchBotHubView: View {
    let row: WatchBotRow
    @ObservedObject var session: WatchSession
    let onChangeBot: () -> Void
    @ObservedObject private var meeting = WatchMeeting.shared
    @ObservedObject private var call = WatchCallModel.shared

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
                NavigationLink(value: WatchDestination.chat(row.id, threadId: nil)) {
                    Label("Talk", systemImage: "bubble.left.and.bubble.right")
                }
                if call.offered || call.isActive {
                    NavigationLink(value: WatchDestination.call(row.id)) {
                        if call.isActive {
                            Label("On a call", systemImage: "phone.fill")
                        } else {
                            Label("Call", systemImage: "phone.fill")
                        }
                    }
                }
                NavigationLink(value: WatchDestination.meeting(row.id)) {
                    if meeting.isLive(botId: row.id) {
                        WatchMeetingPill(compact: true)
                    } else {
                        Label(WatchListen.Copy.title, systemImage: "record.circle")
                    }
                }
                NavigationLink(value: WatchDestination.history(row.id)) {
                    Label("History", systemImage: "clock")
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
        .task(id: session.identity) {
            await call.check(bot: row.bot, client: session.client)
        }
    }
}
