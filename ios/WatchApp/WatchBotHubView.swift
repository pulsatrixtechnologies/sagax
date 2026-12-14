import CompanionCore
import SwiftUI

/// The conversation owns this sheet. Dismiss it before navigating so
/// History, calls and the inbox all return to the same transcript.
struct WatchBotHubView: View {
    let row: WatchBotRow
    let waitingCount: Int
    let select: (WatchMore) -> Void
    @ObservedObject private var meeting = WatchMeeting.shared
    @ObservedObject private var call = WatchCallModel.shared
    @Environment(\.dismiss) private var dismiss
    @Environment(\.watchDimmed) private var dim
    @ScaledMetric(relativeTo: .body) private var size = 15.5

    var body: some View {
        NavigationStack {
            GeometryReader { bounds in
                let compact = bounds.size.width < 180
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(WatchMore.actions(callAvailable: call.offered || call.isActive), id: \.self) { action in
                            Button { select(action) } label: {
                                item(action)
                                    .frame(maxWidth: .infinity, minHeight: compact ? 28 : 34, alignment: .leading)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            Divider()
                        }
                        VStack(spacing: 4) {
                            Text(verbatim: row.bot.name).bold()
                            if !row.bot.title.isEmpty { Text(verbatim: row.bot.title) }
                            Text(row.statusLabel)
                            if let at = row.lastAt, at > 0 {
                                Text(Date(timeIntervalSince1970: at / 1000), format: .dateTime.day().month().hour().minute())
                            }
                        }
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .padding(.top, 18)
                    }
                    .padding(.horizontal, compact ? 6 : 12)
                    .font(.system(size: compact ? size * 0.88 : size, weight: .semibold, design: .rounded))
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
            .navigationTitle(row.bot.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                        .tint(.white.opacity(0.15))
                }
            }
        }
        .opacity(dim ? 0.45 : 1)
    }

    @ViewBuilder private func item(_ action: WatchMore) -> some View {
        switch action {
        case .listen:
            if meeting.isLive(botId: row.id) {
                WatchMeetingPill(compact: true)
            } else {
                Label { Text(WatchListen.Copy.title) } icon: { Image(systemName: "record.circle").foregroundStyle(.red) }
            }
        case .call:
            Label { Text(call.isActive ? "On a call" : "Call") } icon: { Image(systemName: "phone.fill").foregroundStyle(.green) }
        case .history:
            Label("History", systemImage: "clock")
        case .waiting:
            HStack {
                Label("To answer", systemImage: "tray")
                Spacer(minLength: 2)
                Text(waitingCount, format: .number).font(.caption).foregroundStyle(.secondary)
            }
        case .changeBot:
            Label("Change bot", systemImage: "person.2")
        }
    }
}
