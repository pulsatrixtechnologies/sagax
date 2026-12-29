// The top of Duet (#9616): the menu, the Primary Bot in its round, then the
// apps and the account in one capsule. They float with nothing behind them:
// the conversation passes under them, readable through the glass, and only
// dissolves under the clock.
//
// A place (Tasks, Pages) keeps this same top: its name stands where the bot
// does, and the buttons are the person's own, in their order, with what they
// hid left out. One header, one rule.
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
    /// The bot is in the page of a call, or on its way back from it: its
    /// round waits, empty.
    var away = false
    /// A place's name, drawn where the bot stands: the header of Tasks and
    /// of Pages. Nil on the conversation.
    var title: LocalizedStringKey?
    /// Tap on the bot: its panel. Nil while there is no conversation yet.
    var openBot: (() -> Void)?
    /// A button this conversation adds, by its name in the person's order
    /// ("threads", "pods"); nothing when the conversation has none to show.
    @ViewBuilder var extra: (String) -> Extra
    @ViewBuilder var botMenu: () -> BotMenu

    var body: some View {
        let sides = prefs.uiLayout.duetSides
        ZStack {
            HStack(spacing: 8) {
                group(sides.left)
                Spacer(minLength: Duet.round + 8)
                group(sides.right)
            }
            if let title {
                if prefs.uiLayout.shows("placeTitle", in: .duetPlaceParts) { DuetPlaceTitle(title: title).padding(.horizontal, 104) }
            } else if sides.bot {
                head.offset(y: 2)
            }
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
        let face = DuetHead(bot: bot, mood: mood, empty: gate.travelling || away)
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

    /// One side, each piece at its own place in the person's order: the menu
    /// in its round, the conversation's own buttons, and the apps and the
    /// account in one capsule where they follow each other.
    private func group(_ ids: [String]) -> some View {
        ForEach(UILayout.duetRuns(ids), id: \.self) { run in piece(run) }
    }

    @ViewBuilder private func piece(_ run: [String]) -> some View {
        switch run.first ?? "" {
        case "menu": menuButton
        case "threads", "pods": extra(run[0])
        default: capsule(run)
        }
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

    /// The system's own menu, as under the home's apps button.
    private var appsButton: some View {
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
    }
}

extension DuetHeader where Extra == EmptyView, BotMenu == EmptyView {
    /// Before the conversation is there: the last face seen, its place kept.
    init(home: DuetHome, bot: Bot?) {
        self.init(home: home, bot: bot, openBot: nil, extra: { _ in EmptyView() }, botMenu: { EmptyView() })
    }

    /// Over a place: its name where the bot stands. The conversation's own
    /// buttons (its threads, its pods) belong to the conversation and are
    /// not drawn here.
    init(home: DuetHome, title: LocalizedStringKey, news: Bool = false) {
        self.init(home: home, bot: nil, news: news, title: title, openBot: nil, extra: { _ in EmptyView() }, botMenu: { EmptyView() })
    }
}

/// The name of a place at the top of the screen. The reference draws the
/// name alone, in the middle.
struct DuetPlaceTitle: View {
    @Environment(\.themePalette) private var palette
    let title: LocalizedStringKey
    var identifier = "duet-place-title"

    var body: some View {
        Text(title)
            .font(palette.duetFont(17, .semibold))
            .foregroundStyle(palette.textPrimary.color)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .frame(minHeight: 44)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier(identifier)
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
        let thread = threadId
        return DuetHeader(home: home, bot: bot, mood: duetMood, news: unreadElsewhere > 0, away: duetBotAway, openBot: { openProfile() }) { id in
            if id == "threads" {
                if let threads = headerThreadCount { threadsButton(count: threads) }
            } else if devPodsAvailable {
                DevPodsHeaderButton(active: showingDevPods) { openDevPods() }
            }
        } botMenu: {
            chatMoreItems
        }
        // the drawer's topics mark the thread on screen
        .onAppear { if DuetGate.shared.openThread != thread { DuetGate.shared.openThread = thread } }
        .onValueChange(of: threadId) { thread in if DuetGate.shared.openThread != thread { DuetGate.shared.openThread = thread } }
        // A call takes the page: the bot itself goes down to its middle. On
        // its way back the buttons return while it travels, around the round
        // it lands in.
        .opacity(showsDuetCall ? 0 : 1)
        .animation(showsDuetCall ? .easeOut(duration: 0.12) : .easeIn(duration: 0.24).delay(0.06), value: showsDuetCall)
        .allowsHitTesting(!showsDuetCall)
        .accessibilityHidden(showsDuetCall)
    }
}
