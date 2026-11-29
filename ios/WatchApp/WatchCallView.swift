import CompanionCore
import SwiftUI

/// In-call screen for a continuous voice call on the watch (#5649): connected
/// (phone path) or listening / hearing / speaking (watch-alone path), hang up
/// anytime.
struct WatchCallView: View {
    let bot: Bot
    let threadId: String
    @ObservedObject var session: WatchSession
    @ObservedObject var call: WatchCallModel
    let refresh: () async -> Void

    var body: some View {
        VStack(spacing: 10) {
            MascotCharacterView(bot: bot, size: 44)
                .accessibilityHidden(true)
            Text(verbatim: bot.name)
                .font(.headline)
                .lineLimit(1)
            status
                .font(.caption2)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                // The watch gives this line one line of height, which cut the
                // caption mid-word ("Connecté sur l'iPhone. Ra…"). Two lines,
                // and the height the text actually needs.
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
            if let problem = call.problem, !call.isActive {
                Text(problem)
                    .font(.caption2)
                    .foregroundStyle(.orange)
                    .multilineTextAlignment(.center)
            }
            Spacer(minLength: 0)
            if call.isActive {
                Button(role: .destructive, action: { call.hangUp() }) {
                    Label("Hang up", systemImage: "phone.down.fill")
                }
            } else if call.offered {
                Button {
                    call.start(bot: bot, threadId: threadId, session: session, refresh: refresh)
                } label: {
                    Label("Call", systemImage: "phone.fill")
                }
            }
        }
        .padding(.horizontal, 4)
        .navigationTitle("Call")
        .task {
            await call.check(bot: bot, client: session.client)
            #if DEBUG
            if WatchCallModel.demoShouldConnect, !call.isActive {
                call.demoConnected()
                return
            }
            #endif
            if !call.isActive, call.offered {
                call.start(bot: bot, threadId: threadId, session: session, refresh: refresh)
            }
        }
        .onChange(of: session.phoneCallEndedAt) { _, _ in
            call.phoneEnded()
        }
    }

    @ViewBuilder
    private var status: some View {
        switch call.phase {
        case .idle:
            Text(call.offered ? "Ready to call." : "Call unavailable for this bot.")
        case .connecting:
            Text("Connecting…")
        case .phoneConnected:
            Text("Connected on iPhone. Hang up anytime.")
        case .listening:
            Text("Listening…") + Text(verbatim: " " + VoiceNoteRecording.clock(call.recorder.seconds))
        case .hearing:
            Text("Transcribing…")
        case .waiting:
            Text("Waiting for the answer…")
        case .speaking:
            Text("Speaking…")
        }
    }
}
