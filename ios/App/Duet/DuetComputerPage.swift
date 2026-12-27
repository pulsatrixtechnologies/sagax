// Duet's Computer place: the list of what runs on the person's computers.
// On top a way to start something, then what stopped for an answer as a
// card, then each computer under its state: at work, ready, or paused until
// it reconnects. A tap opens the screen the app already has for it.
//
// Nothing here widens who sees or controls a computer: the list reads what
// the Computer tab reads (GET /api/me/desktop-bridge, the bot's remote
// computers and sessions), and each row opens through the same call.
import CompanionCore
import SwiftUI

@MainActor
final class DuetComputersModel: ObservableObject {
    enum Phase: Equatable { case loading, loaded, failed }

    @Published private(set) var phase: Phase = .loading
    @Published private(set) var bridge: PersonDesktopBridge?
    /// Fixed rows, for previews and screen passes.
    let fixed: (rows: [DuetComputer], asks: [DuetComputerAsk], turns: [DuetComputerAsk])?

    init() { fixed = nil }

    init(rows: [DuetComputer], asks: [DuetComputerAsk] = [], turns: [DuetComputerAsk] = [], phase: Phase = .loaded) {
        fixed = (rows, asks, turns)
        self.phase = phase
    }

    /// Only an organization server has a list of its own to read; the paired
    /// computer is known already.
    func load(_ session: Session) async {
        guard fixed == nil else { return }
        guard session.surfaceGate.organization else { return settle(nil) }
        guard let client = session.computerClient else {
            if bridge == nil { phase = .failed }
            return
        }
        do {
            let next = try await client.personDesktopBridge()
            guard !Task.isCancelled else { return }
            settle(next)
        } catch {
            // the last answer stays: the next look asks again
            if bridge == nil, !Task.isCancelled { phase = .failed }
        }
    }

    private func settle(_ next: PersonDesktopBridge?) {
        guard phase != .loaded || next != bridge else { return }
        withAnimation(.easeOut(duration: 0.22)) {
            bridge = next
            phase = .loaded
        }
    }
}

struct DuetComputerPage: View {
    /// The Primary Bot: remote computers are opened for it.
    let bot: Bot
    var bottomInset: CGFloat = 0
    /// False when the screen that holds the places draws its own top.
    var showsTop = true
    var topInset: CGFloat = Duet.headerHeight
    /// Leaves the place; nil draws no button for it.
    var close: (() -> Void)?
    /// Goes to a conversation, by its bot and thread.
    let openConversation: (String, String) -> Void
    @StateObject private var model: DuetComputersModel
    @StateObject private var remote: BotRemoteSessionsModel

    init(bot: Bot, bottomInset: CGFloat = 0, showsTop: Bool = true, topInset: CGFloat = Duet.headerHeight,
         model: DuetComputersModel? = nil,
         close: (() -> Void)? = nil, openConversation: @escaping (String, String) -> Void) {
        self.bot = bot
        self.bottomInset = bottomInset
        self.showsTop = showsTop
        self.topInset = topInset
        self.close = close
        self.openConversation = openConversation
        _model = StateObject(wrappedValue: model ?? DuetComputersModel())
        _remote = StateObject(wrappedValue: BotRemoteSessionsModel(bot: bot))
    }

    @Environment(\.themePalette) private var palette
    @EnvironmentObject private var session: Session
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @State private var aside: Set<String> = []
    @State private var customizing = false
    @State private var opened: DuetOpenedComputer?
    /// The remote computer being reached.
    @State private var reaching: String?
    @State private var starting = false

    private var layout: UILayout { prefs.uiLayout }

    private var computers: [DuetComputer] {
        if let fixed = model.fixed { return fixed.rows }
        let updates = session.state.updates
        return DuetComputerList.computers(DuetComputerInput(
            primary: bot.id, bots: session.state.bots, working: DuetComputerList.working(updates),
            serverName: session.connection?.name ?? "", connected: session.reachesServer,
            organization: session.surfaceGate.organization, bridge: model.bridge, hosts: remote.places, support: remote.temporary))
    }

    private var asks: [DuetComputerAsk] {
        if let fixed = model.fixed { return fixed.asks.filter { !aside.contains($0.id) } }
        return DuetComputerList.asks(session.state.updates, aside: aside)
    }

    private var turns: [DuetComputerAsk] {
        if let fixed = model.fixed { return fixed.asks.filter { aside.contains($0.id) } + fixed.turns }
        return DuetComputerList.turns(session.state.updates, aside: aside)
    }

    var body: some View {
        let rows = computers, waiting = asks, later = turns
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if model.fixed == nil, !session.reachesServer { offline }
                switch model.phase {
                case .loading: loading
                default:
                    // what waits on the person shows even when the computers did not answer
                    ForEach(layout.visible(.duetComputer), id: \.self) { id in section(id, rows, waiting, later) }
                    if model.phase == .failed { failed } else if rows.isEmpty, waiting.isEmpty, later.isEmpty { empty }
                }
            }
            .padding(.horizontal, Duet.edge)
            .padding(.top, 22)
            .padding(.bottom, bottomInset + 32)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .refreshable { await refresh() }
        .safeAreaInset(edge: .top, spacing: 0) {
            if showsTop { AnyView(top) } else { Color.clear.frame(height: topInset) }
        }
        .background(palette.bg.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("duet-computer")
        .task(id: session.reachesServer) {
            while !Task.isCancelled {
                await model.load(session)
                try? await Task.sleep(nanoseconds: 20_000_000_000)
            }
        }
        .onAppear { if model.fixed == nil { remote.start(client: session.computerClient) } }
        .onDisappear { remote.stop() }
        .modifier(RemoteViewerPresentation(model: remote))
        .modifier(DuetPlaceCustomize(open: $customizing, zones: [.duetComputer, .duetPlaceParts]))
        .themedFullScreenCover(item: $opened) { item in DuetComputerCover(item: item, bot: bot, check: refresh).environmentObject(session) }
    }

    // MARK: Top

    private var top: some View {
        DuetPlaceTop(title: "Sessions", bot: bot, identifier: "duet-computer-title", customize: { customizing = true }) {
            if let close { DuetRoundButton(symbol: "xmark", label: "Close", identifier: "duet-computer-close", action: close) }
        } trailing: {
            if layout.shows("sessionsRefresh", in: .duetPlaceParts) {
                DuetRoundButton(symbol: "arrow.clockwise", label: "Refresh", identifier: "duet-computer-refresh", turning: true) { Task { await refresh() } }
            }
        }
    }

    private func refresh() async {
        await model.load(session)
        if model.fixed == nil { await remote.refresh() }
    }

    // MARK: Sections

    @ViewBuilder private func section(_ id: String, _ rows: [DuetComputer], _ waiting: [DuetComputerAsk], _ later: [DuetComputerAsk]) -> some View {
        switch id {
        case "sessionsNew": startRow.padding(.bottom, 30)
        case "sessionsNeedsYou":
            if !waiting.isEmpty {
                title("Needs your answer")
                VStack(spacing: 12) {
                    ForEach(waiting) { ask in
                        DuetAskCard(ask: ask) { openConversation(ask.botId, ask.threadId) } later: {
                            withAnimation(.snappy(duration: 0.3)) { _ = aside.insert(ask.id) }
                        }
                        .transition(.opacity.combined(with: .scale(scale: 0.97)))
                    }
                }
                .padding(.bottom, 36)
            }
        case "sessionsYourTurn":
            if !later.isEmpty {
                title("Your turn")
                VStack(spacing: 0) {
                    ForEach(Array(later.enumerated()), id: \.element.id) { index, turn in
                        if index > 0 { rule }
                        DuetTurnRow(turn: turn) {
                            Haptics.selection()
                            openConversation(turn.botId, turn.threadId)
                        }
                    }
                }
                .background(palette.attentionSurface.color, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
                .padding(.bottom, 32)
                .transition(.opacity.combined(with: .scale(scale: 0.97)))
            }
        case "sessionsWorking": group("Working", rows, .working)
        case "sessionsReady": group("Ready", rows, .ready)
        case "sessionsPaused": group("Paused until it reconnects", rows, .paused)
        default: EmptyView()
        }
    }

    private var rule: some View { palette.hairline.color.opacity(0.7).frame(height: 0.6).padding(.leading, 66).padding(.trailing, 20) }

    private func title(_ words: LocalizedStringKey) -> some View {
        Text(words)
            .font(palette.duetFont(15, .semibold))
            .foregroundStyle(palette.textTertiary.color)
            .padding(.leading, 20)
            .padding(.bottom, 10)
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private func group(_ words: LocalizedStringKey, _ rows: [DuetComputer], _ state: DuetComputer.State) -> some View {
        let listed = DuetComputerList.rows(rows, state)
        if !listed.isEmpty {
            title(words)
            VStack(spacing: 0) {
                ForEach(Array(listed.enumerated()), id: \.element.id) { index, row in
                    if index > 0 { rule }
                    DuetComputerRow(computer: row, busy: reaching == row.id) { open(row) }
                }
            }
            .background(palette.attentionSurface.color, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
            .padding(.bottom, 32)
        }
    }

    /// A new conversation with the Primary Bot, on its computer.
    private var startRow: some View {
        Button {
            Haptics.selection()
            start()
        } label: {
            HStack(spacing: 16) {
                ZStack {
                    if starting { ProgressView().tint(palette.textSecondary.color) } else { Image(systemName: "plus").font(.system(size: 17, weight: .light)) }
                }
                .frame(width: 20)
                Text("New session").font(palette.duetFont(16))
                Spacer(minLength: 0)
            }
            .foregroundStyle(palette.textPrimary.color)
            .padding(.horizontal, 24)
            .frame(minHeight: 50)
            .background(palette.attentionSurface.color, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(DuetPress())
        .disabled(starting || !session.reachesServer)
        .opacity(session.reachesServer ? 1 : 0.5)
        .accessibilityIdentifier("duet-computer-new")
    }

    private func start() {
        // with topics off, the same words start a fresh topic in the one conversation
        guard prefs.threads.allows(.newThread) else {
            session.startNewTopic(bot)
            openConversation(bot.id, bot.threadId)
            return
        }
        starting = true
        Task {
            let made = await session.createTask(for: bot, title: nil)
            starting = false
            if let made { openConversation(made.id, made.threadId) }
        }
    }

    // MARK: States

    private var loading: some View {
        DuetWaitingRows(picture: CGSize(width: 36, height: 36), count: 3, label: "Reading your computers…")
            .padding(.horizontal, 20)
            .accessibilityIdentifier("duet-computer-loading")
    }

    private var failed: some View {
        DuetPlaceNote(title: Text("Your computers could not be read"), words: Text("Check the connection, then try again."),
                      action: ("Check again", { Task { await refresh() } }), identifier: "duet-computer-failed") { DuetComputerArt(mood: .away) }
    }

    private var empty: some View {
        DuetPlaceNote(title: Text("No computer yet"), words: Text("Open the Sagax app on a computer and it shows here."),
                      action: ("Check again", { Task { await refresh() } }), identifier: "duet-computer-empty") { DuetComputerArt(mood: .asleep) }
    }

    private var offline: some View {
        Text("You are offline. Your computers come back with the connection.")
            .font(palette.duetFont(13))
            .foregroundStyle(palette.textSecondary.color)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 20)
            .padding(.bottom, 20)
            .accessibilityIdentifier("duet-computer-offline")
    }

    // MARK: Opening

    private func open(_ row: DuetComputer) {
        Haptics.selection()
        guard row.state != .paused, row.hasScreen else {
            opened = .rest(row)
            return
        }
        switch row.place {
        case let .bot(id): opened = .screen(row, session.state.bot(id) ?? bot, nil)
        case .cloud: opened = .screen(row, bot, ComputerChoice.cloud.key)
        case .desktop: opened = .screen(row, bot, row.id)
        case let .host(id, attached):
            guard reaching == nil else { return }
            reaching = row.id
            Task {
                await remote.open(hostId: id, attach: !attached)
                reaching = nil
            }
        case let .support(view): Task { await remote.openSession(view) }
        }
    }
}
