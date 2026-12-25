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
    var openApps: () -> Void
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
    @ObservedObject private var prefs = SidebarPrefsModel.shared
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
        let sides = prefs.uiLayout.duetSides
        ZStack {
            HStack(spacing: 8) {
                group(sides.left)
                extra()
                Spacer(minLength: Duet.round + 8)
                group(sides.right)
            }
            if sides.bot { head.offset(y: 2) }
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

    /// The menu in its round, the apps and the account in one capsule, in the
    /// person's order.
    @ViewBuilder private func group(_ ids: [String]) -> some View {
        if ids.first == "menu" { menuButton }
        let rest = ids.filter { $0 != "menu" }
        if !rest.isEmpty { capsule(rest) }
        if ids.first != "menu", ids.contains("menu") { menuButton }
    }

    private func capsule(_ ids: [String]) -> some View {
        HStack(spacing: 0) {
            ForEach(ids, id: \.self) { id in
                if id == "apps" { appsButton } else {
                    HomeAccountButton(select: home.account, openProfile: home.openProfile, embedded: true)
                        .padding(.leading, id == ids.first ? 6 : 5)
                        .padding(.trailing, 6)
                }
            }
        }
        .frame(height: Duet.menuButton)
        .duetGlass(Capsule())
        .duetProbe("account", kind: .float)
    }

    private var appsButton: some View {
            Button {
                Haptics.selection()
                home.openApps()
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
            .buttonStyle(DuetPress())
            .accessibilityLabel(Text("Apps"))
            .accessibilityIdentifier("home-apps")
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

/// Only the clock's own band is kept clear: the conversation is whole under
/// the buttons and gone behind the status bar.
struct DuetStatusFade: View {
    @Environment(\.themePalette) private var palette

    var body: some View {
        GeometryReader { geometry in
            let top = geometry.safeAreaInsets.top
            LinearGradient(
                stops: [
                    .init(color: palette.bg.color, location: 0),
                    .init(color: palette.bg.color.opacity(0.92), location: 0.5),
                    .init(color: palette.bg.color.opacity(0.55), location: 0.78),
                    .init(color: palette.bg.color.opacity(0), location: 1),
                ],
                startPoint: .top, endPoint: .bottom
            )
            .frame(height: top + Duet.headerTop)
            .ignoresSafeArea()
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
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
        // a call takes the page: the bot itself goes down to its middle
        .onValueChange(of: threadId, initial: true) { thread in if DuetGate.shared.openThread != thread { DuetGate.shared.openThread = thread } }
        .opacity(showsDuetCall ? 0 : 1)
        .animation(showsDuetCall ? .easeOut(duration: 0.12) : .easeIn(duration: 0.18).delay(0.34), value: showsDuetCall)
        .allowsHitTesting(!showsDuetCall)
        .accessibilityHidden(showsDuetCall)
    }
}
