import CompanionCore
import SwiftUI
import WatchKit

@main
@MainActor
struct SagaxWatchApp: App {
    @StateObject private var session: WatchSession

    static let activeSession: WatchSession = {
        #if DEBUG
        if WatchDemo.screen != nil {
            return WatchSession.preview(server: WatchDemo.server)
        }
        #endif
        return WatchSession.shared
    }()

    init() {
        _session = StateObject(wrappedValue: Self.activeSession)
        WatchNotificationHandler.shared.install()
    }

    var body: some Scene {
        WindowGroup {
            WatchHome(session: session)
                .id(session.identity)
        }
        WKNotificationScene(controller: WatchApprovalNotificationController.self, category: NotificationApproval.category)
    }
}

#if DEBUG
enum WatchDemo {
    static var screen: String? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let option = arguments.firstIndex(of: "-watch-demo"),
              arguments.indices.contains(option + 1) else { return nil }
        return arguments[option + 1]
    }

    /// `-watch-demo-scroll <botId>`: the roster opens scrolled to that bot, for a capture.
    static var scrollTo: String? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let option = arguments.firstIndex(of: "-watch-demo-scroll"),
              arguments.indices.contains(option + 1) else { return nil }
        return arguments[option + 1]
    }

    static let server: DemoServer = {
        let server = DemoServer(
            language: DemoLanguage(identifier: Bundle.main.preferredLocalizations.first),
            watchCards: cards
        )
        switch screen {
        case "chat":
            server.seedWatchChat(user: String(localized: "Draft ready?"),
                                 reply: String(localized: "Cover added."))
        case "inbox", "inbox-reply":
            server.seedWatchQuestion(title: String(localized: "Review the draft"),
                                     prompt: String(localized: "Which layout should I keep?"),
                                     options: [String(localized: "Single column"), String(localized: "Two columns")])
        default: break
        }
        return server
    }()

    static var opensInboxReply: Bool { screen == "inbox-reply" }

    private static var cards: [WatchDisplayCard] {
        guard screen == "card-hero", let card = WatchDisplayCard(
            id: "demo-confirmation", botId: "demo-pixel", template: .hero,
            title: String(localized: "Review outline"),
            subtitle: String(localized: "Reminder created"),
            footnote: String(localized: "Tomorrow morning"),
            action: .init(label: String(localized: "Talk"), intent: .openChat)
        ) else { return [] }
        return [card]
    }
}
#endif

/// Navigation destinations shared by the picker, the hub, chat and history (#5648, #5651).
enum WatchDestination: Hashable {
    /// Live Talk when `threadId` is nil; a past conversation when set (#5651).
    case chat(String, threadId: String?)
    case call(String)
    case history(String)
    case waiting
    case meeting(String)
    case pickBot
    case hub
}

private struct WatchHome: View {
    @ObservedObject var session: WatchSession
    @ObservedObject private var notifications = WatchNotificationHandler.shared
    @ObservedObject private var meeting = WatchMeeting.shared
    @ObservedObject private var call = WatchCallModel.shared
    @Environment(\.scenePhase) private var phase
    @AppStorage(WatchChosenBot.storageKey) private var chosenBotId = ""
    @State private var path: [WatchDestination] = []
    @State private var rows: [WatchBotRow] = []
    @State private var displayCards: [WatchDisplayCard] = []
    @State private var loaded = false
    @State private var failed = false
    @State private var unreachable = false
    @State private var picking = false

    /// The kept bot among the current roster, when one is still there.
    private var chosen: WatchBotRow? {
        WatchChosenBot.resolve(storedId: chosenBotId, rows: rows)
    }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                switch WatchRoster.home(hasClient: session.client != nil, loaded: loaded, failed: failed, unreachable: unreachable, count: rows.count, activeCards: WatchDisplayPage.active(cards: displayCards, bots: rows.map(\.bot), at: .now).count) {
                case .notConnected:
                    notice("Open Sagax on your paired iPhone.", systemImage: "iphone")
                case .loading:
                    ProgressView()
                        .navigationTitle("Sagax")
                case .serverUnreachable:
                    notice("The server is unreachable.", systemImage: "wifi.exclamationmark")
                case .couldNotLoad:
                    notice("Couldn’t load your bots.", systemImage: "wifi.exclamationmark")
                case .noBot:
                    notice("No bots yet.", systemImage: "person.crop.circle")
                case .roster:
                    TimelineView(.explicit(cardExpirations)) { _ in
                        // #6827: a card with a live page is the home even
                        // while no bot is kept; the deck then stands on its
                        // own, its grid button the way to the chooser.
                        let pages = WatchDisplayPage.active(cards: displayCards, bots: rows.map(\.bot), at: .now)
                        if !pages.isEmpty || showEmptyDeck {
                            WatchDisplayStack(pages: pages)
                        } else if let chosen, !picking {
                            hub(chosen)
                        } else {
                            picker
                        }
                    }
                }
            }
            .navigationDestination(for: WatchDestination.self) { destination in
                switch destination {
                case .waiting:
                    WatchWaitingInbox(session: session, bots: rows.map(\.bot))
                case .chat(let id, let threadId):
                    if let bot = rows.first(where: { $0.id == id })?.bot {
                        WatchChat(bot: bot, threadId: threadId, session: session)
                    }
                case .history(let id):
                    if let bot = rows.first(where: { $0.id == id })?.bot {
                        WatchHistoryView(bot: bot, session: session)
                    }
                case .call(let id):
                    if let bot = rows.first(where: { $0.id == id })?.bot {
                        WatchCallView(
                            bot: bot,
                            threadId: WatchChat.home(of: bot),
                            session: session,
                            call: WatchCallModel.shared,
                            refresh: { await loadBots() }
                        )
                    }
                case .meeting(let id):
                    if let bot = rows.first(where: { $0.id == id })?.bot {
                        WatchMeetingView(bot: bot, threadId: meeting.queue?.threadId ?? WatchChat.home(of: bot), session: session)
                    }
                case .pickBot:
                    picker
                        .navigationTitle("Choose a bot")
                case .hub:
                    if let chosen { hub(chosen) }
                }
            }
        }
        .task(id: phase) {
            guard phase == .active else { return }
            session.refresh()
            await loadBots()
            meeting.resume(session: session)
            #if DEBUG
            if path.isEmpty {
                if WatchDemo.screen == "chat", let pixel = rows.first(where: { $0.id == "demo-pixel" }) {
                    choose(pixel.id)
                    path = [.chat(pixel.id, threadId: nil)]
                } else if WatchDemo.screen == "call", let pixel = rows.first(where: { $0.id == "demo-pixel" }) {
                    choose(pixel.id)
                    WatchCallModel.shared.demoConnected()
                    path = [.call(pixel.id)]
                } else if WatchDemo.screen == "history", let pixel = rows.first(where: { $0.id == "demo-pixel" }) {
                    choose(pixel.id)
                    path = [.history(pixel.id)]
                } else if WatchDemo.screen == "history-open",
                          let pixel = rows.first(where: { $0.id == "demo-pixel" }),
                          let past = WatchHistory.rows(of: pixel.bot).first {
                    // `-watch-demo history-open`: the screen a tap on a History
                    // row reaches, so a capture shows a past conversation open
                    // instead of only the list (#5651).
                    choose(pixel.id)
                    path = [.history(pixel.id), .chat(pixel.id, threadId: past.threadId)]
                } else if ["inbox", "inbox-reply"].contains(WatchDemo.screen ?? "") {
                    path = [.waiting]
                } else if ["hub", "card-hero", "card-empty"].contains(WatchDemo.screen ?? ""), let pixel = rows.first(where: { $0.id == "demo-pixel" }) {
                    choose(pixel.id)
                } else if WatchDemo.screen == "pick" {
                    picking = true
                } else if WatchDemo.screen == "meeting-start" || WatchDemo.screen == "listen-start" {
                    choose("demo-pixel")
                    path = [.meeting("demo-pixel")]
                } else if let screen = WatchDemo.screen,
                          (screen.hasPrefix("meeting") || screen.hasPrefix("listen")),
                          rows.contains(where: { $0.id == "demo-pixel" }) {
                    // meeting* kept; listen* is the #5650 alias for the same fixtures
                    choose("demo-pixel")
                    meeting.demo(botId: "demo-pixel")
                    if screen == "meeting" || screen == "listen" { path = [.meeting("demo-pixel")] }
                    if screen == "meeting-chat" || screen == "listen-chat" {
                        path = [.chat("demo-pixel", threadId: nil)]
                    }
                }
            }
            #endif
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(30)) } catch { return }
                await loadBots()
            }
        }
        .onOpenURL { url in
            if url == WatchWaitingLink.url { notifications.openInbox = true }
        }
        .onChange(of: notifications.openInbox, initial: true) { _, open in
            guard open, session.client != nil else { return }
            path = [.waiting]
            notifications.openInbox = false
        }
        .onChange(of: session.phoneCallEndedAt) { _, _ in
            call.phoneEnded()
        }
    }

    private var cardExpirations: [Date] {
        let now = Date.now
        return [now] + displayCards.compactMap(\.expiresAt)
            .map { Date(timeIntervalSince1970: $0 / 1_000) }
            .filter { $0 > now }
            .sorted()
    }

    private var showEmptyDeck: Bool {
        #if DEBUG
        WatchDemo.screen == "card-empty"
        #else
        false
        #endif
    }

    private func hub(_ row: WatchBotRow) -> some View {
        WatchBotHubView(row: row, session: session) {
            picking = true
            path = []
        }
    }

    /// The person's bots: tap one to keep it and open its hub (#5648).
    private var picker: some View {
        ScrollViewReader { scroller in
            List {
                if meeting.recording, let botId = meeting.queue?.botId {
                    NavigationLink(value: WatchDestination.meeting(botId)) {
                        WatchMeetingPill(compact: true, botName: rows.first(where: { $0.id == botId })?.bot.name)
                    }
                    .listRowBackground(Color.clear)
                }
                ForEach(rows) { row in
                    Button {
                        choose(row.id)
                        picking = false
                        path.removeAll { $0 == .pickBot }
                    } label: {
                        WatchBotRowView(row: row)
                    }
                }
                Button {
                    path.append(.waiting)
                } label: {
                    Label("To answer", systemImage: "tray")
                }
            }
            #if DEBUG
            .onChange(of: rows.count) {
                if let target = WatchDemo.scrollTo, rows.contains(where: { $0.id == target }) { scroller.scrollTo(target, anchor: .top) }
            }
            #endif
        }
        .navigationTitle(picking || chosen == nil ? "Choose a bot" : "Sagax")
    }

    /// Why the roster is not on screen, with a way to ask again.
    private func notice(_ title: LocalizedStringKey, systemImage: String) -> some View {
        List {
            Label(title, systemImage: systemImage)
            Button("Retry") { Task { await retry() } }
        }
        .navigationTitle("Sagax")
    }

    private func choose(_ id: String) {
        chosenBotId = id
        picking = false
    }

    private func retry() async {
        session.refresh()
        await loadBots()
    }

    @MainActor private func loadBots() async {
        guard let client = session.client else { return }
        do {
            async let fleet = client.fleet(messages: WatchRoster.messagesPerBot)
            async let waiting = try? WatchWaitingList.read(using: client)
            let snapshot = try await fleet
            let mine = WatchRoster.listed(snapshot.bots)
            var transcripts = CompanionState()
            transcripts.hydrate(snapshot)
            let cardBots = Set((await waiting)?.waiting.map(\.botId) ?? [])
            try Task.checkCancellation()
            rows = WatchRoster.rows(mine, transcripts: transcripts, cardBots: cardBots)
            displayCards = snapshot.watchCards
            // A bot that left the person's list clears the kept choice.
            if let kept = WatchChosenBot.retainedId(storedId: chosenBotId, rows: rows) {
                chosenBotId = kept
            } else if !chosenBotId.isEmpty {
                chosenBotId = ""
                picking = false
            }
            failed = false
            unreachable = false
            loaded = true
        } catch {
            guard !Task.isCancelled else { return }
            failed = true
            unreachable = WatchRoster.serverUnreachable(error)
            await session.recover(after: error, using: client)
        }
    }
}
