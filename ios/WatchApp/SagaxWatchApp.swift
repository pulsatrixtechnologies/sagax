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
                #if DEBUG
                .transformEnvironment(\.dynamicTypeSize) { value in
                    if WatchDemo.screen == "large" { value = .xxxLarge }
                }
                #endif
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
        case "chat", "rise", "dim-chat", "dim-more":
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

extension EnvironmentValues {
    var watchDimmed: Bool {
        #if DEBUG
        if WatchDemo.screen?.hasPrefix("dim") == true { return true }
        #endif
        return isLuminanceReduced
    }

    var watchReduceMotion: Bool {
        #if DEBUG
        if WatchDemo.screen == "reduced" { return true }
        #endif
        return accessibilityReduceMotion
    }
}

/// Navigation destinations shared by the picker, chat and history.
enum WatchDestination: Hashable {
    /// A display card opens live chat. History supplies a past thread.
    case chat(String, threadId: String?)
    case call(String)
    case history(String)
    case waiting
    case meeting(String)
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
    @State private var current: String?
    @State private var waitingCount = 0
    @State private var inlineBot: String?
    @State private var restingBox = CGRect.zero
    @State private var roseAt: Date?
    @Environment(\.watchReduceMotion) private var reduced
    @Environment(\.watchDimmed) private var dim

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
                        if (inlineBot == nil || path.contains(.hub)) && (!pages.isEmpty || showEmptyDeck) {
                            WatchDisplayStack(pages: pages)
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
                    if let row = rows.first(where: { $0.id == id }) {
                        WatchChat(bot: row.bot, threadId: threadId, session: session)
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
                case .hub:
                    picker
                }
            }
        }
        .transaction { if reduced || dim { $0.disablesAnimations = true } }
        .task(id: phase) {
            guard phase == .active else { return }
            session.refresh()
            await loadBots()
            meeting.resume(session: session)
            #if DEBUG
            if path.isEmpty {
                if WatchDemo.screen == "chat", let pixel = rows.first(where: { $0.id == "demo-pixel" }) {
                    open(pixel.id)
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
                } else if WatchDemo.screen == "hub" {
                    open("demo-pixel")
                } else if ["card-hero", "card-empty"].contains(WatchDemo.screen ?? ""), let pixel = rows.first(where: { $0.id == "demo-pixel" }) {
                    choose(pixel.id)
                } else if let screen = WatchDemo.screen, ["pick", "turn", "rise", "dim", "dim-chat", "dim-more", "reduced", "large"].contains(screen) {
                    let room = ["rise", "dim-chat", "dim-more"].contains(screen)
                    current = WatchDemo.scrollTo ?? (room ? "demo-pixel" : screen == "turn" ? "demo-atlas" : "demo-scout")
                    if screen == "turn" || screen == "rise" {
                        do { try await Task.sleep(for: .seconds(1.5)) } catch { return }
                    }
                    if screen == "turn" {
                        withAnimation(.snappy(duration: 0.35)) { current = "demo-scout" }
                    } else if room {
                        open("demo-pixel")
                    }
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
                        open("demo-pixel")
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

    private func open(_ id: String) {
        choose(id)
        // A navigation zoom scales the whole destination, including the
        // transcript. Keep the two endpoints in one layout for an owl-only zoom.
        // Hold the launch frame until the chat has laid out its header.
        // Otherwise loading the transcript consumes the start of the spring.
        if !reduced && !dim && !restingBox.isEmpty { roseAt = .distantFuture }
        inlineBot = id
    }

    private func conversation(_ row: WatchBotRow) -> some View {
        WatchChat(bot: row.bot, session: session, presence: row, waitingCount: waitingCount) { action in
            switch action {
            case .listen: path.append(.meeting(row.id))
            case .call: path.append(.call(row.id))
            case .history: path.append(.history(row.id))
            case .waiting: path.append(.waiting)
            case .changeBot:
                roseAt = nil
                inlineBot = nil
            }
        }
    }

    private var selection: Binding<String?> {
        Binding(get: { WatchRoster.page(in: rows, current: current, kept: chosenBotId) },
                set: { current = $0 })
    }

    private var picker: some View {
        ZStack { content }
            .overlayPreferenceValue(OwlAnchor.self) { anchor in
                GeometryReader { geometry in
                    if let anchor, let row = WatchChosenBot.resolve(storedId: inlineBot ?? selection.wrappedValue, rows: rows) {
                        let box = geometry[anchor]
                        let origin = geometry.frame(in: .global).origin
                        let flight = reduced || dim ? nil : roseAt
                        TimelineView(.animation(paused: flight == nil)) { tick in
                            let start = restingBox.offsetBy(dx: -origin.x, dy: -origin.y)
                            let progress = flight.map { WatchRise.progress(tick.date.timeIntervalSince($0)) } ?? 1
                            let width = start.width + (box.width - start.width) * progress
                            WatchPresence(row: row, size: 120, compact: inlineBot != nil)
                                .frame(width: 120, height: 120)
                                .scaleEffect(width / 120)
                                .position(x: box.midX, y: start.midY + (box.midY - start.midY) * progress)
                                .opacity(dim ? 0.45 : 1)
                        }
                        .onChange(of: box, initial: true) { _, rect in
                            if inlineBot == nil {
                                restingBox = rect.offsetBy(dx: origin.x, dy: origin.y)
                            }
                        }
                    }
                }
                .allowsHitTesting(false)
            }
            .overlay(alignment: .top) {
                if inlineBot == nil, meeting.recording, let botId = meeting.queue?.botId {
                    NavigationLink(value: WatchDestination.meeting(botId)) {
                        WatchMeetingPill(compact: true, botName: rows.first(where: { $0.id == botId })?.bot.name)
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 10)
                    .padding(.top, 48)
                    .ignoresSafeArea()
                    .opacity(dim ? 0.45 : 1)
                }
            }
            .onChange(of: dim || reduced) { _, still in
                if still { roseAt = nil }
            }
            .task(id: inlineBot) {
                guard inlineBot != nil, roseAt != nil else { return }
                do {
                    try await Task.sleep(for: .milliseconds(33))
                    guard roseAt != nil else { return }
                    roseAt = .now
                    try await Task.sleep(for: .seconds(WatchRise.duration))
                    roseAt = nil
                } catch { return }
            }
    }

    @ViewBuilder private var content: some View {
        if let row = WatchChosenBot.resolve(storedId: inlineBot, rows: rows) {
            conversation(row)
                .opacity(roseAt == .distantFuture && !dim && !reduced ? 0 : 1)
                .animation(reduced || dim ? nil : .easeOut(duration: 0.26), value: roseAt == .distantFuture)
                .transition(.identity)
        } else {
            let still = reduced || dim
            GeometryReader { bounds in
                // A vertical TabView jumps on a binding change. Paging the
                // scroll view lets crown, swipe and selection share the track.
                ScrollView(.vertical) {
                    LazyVStack(spacing: 0) {
                        ForEach(rows) { row in
                            WatchBotRowView(row: row, selected: selection.wrappedValue == row.id) {
                                open(row.id)
                            }
                            .frame(width: bounds.size.width, height: bounds.size.height)
                            .scrollTransition(.interactive, axis: .vertical) { effect, phase in
                                effect.scaleEffect(phase.isIdentity || still ? 1 : 0.86)
                                    .opacity(phase.isIdentity || still ? 1 : 0)
                            }
                            .id(row.id)
                        }
                    }
                    .scrollTargetLayout()
                }
                .modifier(WatchPageEdges())
                .scrollIndicators(.hidden)
                .scrollTargetBehavior(.paging)
                .scrollPosition(id: selection, anchor: .center)
                .overlay(alignment: .trailing) {
                    let scale = max(1, bounds.size.width) / 208
                    let index = rows.firstIndex { $0.id == selection.wrappedValue } ?? 0
                    let capacity = max(1, Int(bounds.size.height * 0.6 / (8 * scale)))
                    let start = max(0, min(index - capacity / 2, rows.count - capacity))
                    VStack(spacing: 4 * scale) {
                        ForEach(rows.dropFirst(start).prefix(capacity)) { row in
                            let active = row.id == selection.wrappedValue
                            Capsule().fill(.white.opacity(active ? 1 : 0.3))
                                .frame(width: 4 * scale, height: (active ? 11 : 4) * scale)
                        }
                    }
                    .padding(.trailing, 5 * scale)
                    .accessibilityHidden(true)
                    .allowsHitTesting(false)
                }
            }
            .ignoresSafeArea()
            .background(Color.black.ignoresSafeArea())
            .overlay(alignment: .topLeading) {
                GeometryReader { bounds in
                    let scale = min(1, bounds.size.width / 208)
                    NavigationLink(value: WatchDestination.waiting) {
                        HStack(spacing: 4) {
                            Image(systemName: "tray")
                            Text(waitingCount, format: .number)
                        }
                        .font(.footnote.bold().monospacedDigit())
                        .padding(.horizontal, 10)
                        .frame(minHeight: 34)
                        .background(.white.opacity(0.15), in: Capsule())
                        .overlay(Capsule().strokeBorder(.white.opacity(0.2), lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("To answer")
                    .accessibilityValue(Text(waitingCount, format: .number))
                    .scaleEffect(scale, anchor: .topLeading)
                    .padding(.leading, 14 * scale)
                    .padding(.top, 11 * scale)
                }
            }
            .ignoresSafeArea()
            .opacity(dim ? 0.45 : 1)
            .transition(.identity)
        }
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
        current = id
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
            let asks = await waiting
            let cardBots = Set(asks?.waiting.map(\.botId) ?? [])
            try Task.checkCancellation()
            if let asks { waitingCount = asks.waiting.count }
            rows = WatchRoster.rows(mine, transcripts: transcripts, cardBots: cardBots)
            displayCards = snapshot.watchCards
            // A bot that left the person's list clears the kept choice.
            if let kept = WatchChosenBot.retainedId(storedId: chosenBotId, rows: rows) {
                chosenBotId = kept
            } else if !chosenBotId.isEmpty {
                chosenBotId = ""
                inlineBot = nil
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

private struct WatchPageEdges: ViewModifier {
    @ViewBuilder func body(content: Content) -> some View {
        if #available(watchOS 26, *) {
            content.scrollEdgeEffectHidden()
        } else {
            content
        }
    }
}
