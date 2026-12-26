// The top of Duet (#9616): the menu, the Primary Bot in its round, then the
// apps and the account in one capsule. They float with nothing behind them:
// the conversation passes under them, readable through the glass, and only
// dissolves under the clock.
import CompanionCore
import SwiftUI

/// What the first screen of Duet can do beyond the conversation. Set on the
/// Primary Bot's chat only; a conversation pushed over it keeps its own header.
struct DuetHome {
    var openDrawer: () -> Void
    /// An entry of the apps menu (Templates, Connections, Updates).
    var openApp: (HomeApp) -> Void
    var account: (AccountMenuItem) -> Void
    var openProfile: () -> Void
    /// What waits on the person, across their bots.
    var openUpdates: () -> Void
    var openConnections: () -> Void
    /// Another conversation is on screen over this one.
    var covered: () -> Bool
}

private struct DuetHomeKey: EnvironmentKey {
    static let defaultValue: DuetHome? = nil
}

extension EnvironmentValues {
    var duetHome: DuetHome? {
        get { self[DuetHomeKey.self] }
        set { self[DuetHomeKey.self] = newValue }
    }
}

struct DuetHeader<Extra: View, BotMenu: View>: View {
    @Environment(\.themePalette) private var palette
    @EnvironmentObject private var session: Session
    @ObservedObject private var gate = DuetGate.shared
    let home: DuetHome
    let bot: Bot?
    var mood: DuetMood = .idle
    /// Something waits in another conversation.
    var news = false
    /// Tap on the bot: its panel. Nil while there is no conversation yet.
    var openBot: (() -> Void)?
    /// Buttons this conversation adds beside the menu (threads, development).
    @ViewBuilder var extra: () -> Extra
    @ViewBuilder var botMenu: () -> BotMenu

    var body: some View {
        ZStack {
            HStack(spacing: 8) {
                menuButton
                extra()
                Spacer(minLength: Duet.round + 8)
                trailing
            }
            head.offset(y: 2)
        }
        .frame(height: Duet.round)
        .padding(.horizontal, Duet.edge)
        .padding(.top, Duet.headerTop)
        .frame(maxWidth: .infinity)
    }

    private var menuButton: some View {
        Button {
            Haptics.selection()
            home.openDrawer()
        } label: {
            DuetMenuGlyph()
                .foregroundStyle(palette.textPrimary.color)
                .frame(width: Duet.menuButton, height: Duet.menuButton)
                .contentShape(Circle())
        }
        .buttonStyle(DuetPress())
        .duetGlass(Circle())
        .overlay(alignment: .topTrailing) {
            if news { Circle().fill(palette.unreadDot.color).frame(width: 9, height: 9).offset(x: -3, y: 3).allowsHitTesting(false) }
        }
        .duetProbe("menu", kind: .float)
        .accessibilityLabel(Text("Bots and groups"))
        .accessibilityValue(news ? Text("Unread") : Text(verbatim: ""))
        .accessibilityIdentifier("duet-menu")
    }

    @ViewBuilder private var head: some View {
        let face = DuetHead(bot: bot, mood: mood, empty: gate.travelling)
        if let bot, let openBot {
            Button {
                Haptics.selection()
                openBot()
            } label: { face.contentShape(Circle()) }
                .buttonStyle(DuetPress())
                .contentShape(.contextMenuPreview, Circle())
                .contextMenu { botMenu() }
                .duetProbe("bot", kind: .float)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text("\(bot.name), your Primary Bot"))
                .accessibilityValue(mood.words.map { Text($0) } ?? Text(verbatim: ""))
                .accessibilityHint(Text("Opens the profile. Touch and hold for more."))
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("chat-name")
        } else {
            face.accessibilityHidden(true)
        }
    }

    private var trailing: some View {
        HStack(spacing: 0) {
            // the system's own menu, as under the home's apps button
            Menu {
                HomeAppsMenuItems(openProfile: home.openProfile, select: home.account, openApp: home.openApp)
            } label: {
                DesktopIconView(icon: .appsGrid, size: 22, strokeWidth: 1.7)
                    .foregroundStyle(palette.textPrimary.color)
                    .frame(width: 47, height: Duet.menuButton)
                    .overlay(alignment: .topTrailing) {
                        if !session.state.updates.isEmpty {
                            Circle().fill(palette.unreadDot.color).frame(width: 8, height: 8).offset(x: -8, y: 9)
                        }
                    }
                    .contentShape(Rectangle())
            }
            .menuOrder(.fixed)
            .accessibilityLabel(Text("Apps"))
            .accessibilityIdentifier("home-apps")
            HomeAccountButton(select: home.account, openProfile: home.openProfile, embedded: true)
                .padding(.leading, 5)
                .padding(.trailing, 6)
        }
        .frame(height: Duet.menuButton)
        .duetGlass(Capsule())
        .duetProbe("account", kind: .float)
    }
}

extension DuetHeader where Extra == EmptyView, BotMenu == EmptyView {
    /// Before the conversation is there: the last face seen, its place kept.
    init(home: DuetHome, bot: Bot?) {
        self.init(home: home, bot: bot, openBot: nil, extra: { EmptyView() }, botMenu: { EmptyView() })
    }
}

extension DuetMood {
    /// For VoiceOver: what the line around the bot shows.
    var words: LocalizedStringKey? {
        switch self {
        case .idle, .calm: nil
        case .thinking, .tool: "Working"
        case .listening: "Listening"
        case .speaking: "Speaking"
        }
    }
}

/// The conversation is gone behind the clock and the header's buttons and
/// comes back just under them, as the chosen design draws a thread that was
/// scrolled up: no word shows behind the bot's round, nor between two buttons
/// (`DuetHeaderGround`).
struct DuetStatusFade: View {
    @Environment(\.themePalette) private var palette
    /// The room the header takes under the status bar.
    var header: CGFloat = Duet.headerHeight

    var body: some View {
        GeometryReader { geometry in
            let top = geometry.safeAreaInsets.top
            // whole down to the header's lower edge, under the bot's round and
            // the capsule; the thread comes back in the points that follow
            LinearGradient(stops: stops(top: top), startPoint: .top, endPoint: .bottom)
                .frame(height: top + header + DuetHeaderGround.tail)
                .ignoresSafeArea()
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func stops(top: CGFloat) -> [Gradient.Stop] {
        let ground = palette.bg.color
        var stops: [Gradient.Stop] = []
        for stop in DuetHeaderGround.stops(top: top, header: header) {
            stops.append(Gradient.Stop(color: ground.opacity(stop.ground), location: stop.location))
        }
        return stops
    }
}

// MARK: - In the conversation

extension ChatView {
    /// The room the header takes at the top of this conversation.
    var barHeight: CGFloat { duetHome == nil ? Self.topBarHeight : Duet.headerHeight }

    private var duetMood: DuetMood {
        #if DEBUG
        // `-duetMood <name>`: one of the five lines, for a screen pass
        if let index = ProcessInfo.processInfo.arguments.firstIndex(of: "-duetMood"), index + 1 < ProcessInfo.processInfo.arguments.count,
           let mood = DuetMood(rawValue: ProcessInfo.processInfo.arguments[index + 1]) { return mood }
        #endif
        return measuredMood
    }

    private var measuredMood: DuetMood {
        DuetMood.of(call: call.active && call.isOnCall(current) ? call.state : nil, busy: current.busy,
                    tool: current.busy && WorkingStepLine.current(messages) != nil)
    }

    func duetHeader(_ home: DuetHome) -> some View {
        let bot: Bot? = { if case let .bot(bot) = current { return session.state.bot(bot.id) ?? bot }; return nil }()
        return DuetHeader(home: home, bot: bot, mood: duetMood, news: unreadElsewhere > 0, openBot: { openProfile() }) {
            if let threads = headerThreadCount { threadsButton(count: threads) }
            if devPodsAvailable { DevPodsHeaderButton(active: showingDevPods) { openDevPods() } }
        } botMenu: {
            chatMoreItems
        }
    }
}
