// The page that asks who the Primary Bot is (#9616, the owner's choice B:
// one full page, already in Duet). It opens when Duet is picked and nobody
// holds the role, when the person changes their Primary Bot from Settings,
// and when that bot was deleted or archived while Duet was on.
//
// Nothing changes before a yes: the role is saved first, the look follows,
// and a save that fails leaves both as they were.
import CompanionCore
import SwiftUI

/// The page that asks for a Primary Bot, when the gate has a request. It
/// covers everything: Settings and the conversations pushed over the home
/// included; modal, so VoiceOver reads nothing of what it covers.
///
/// It stands over the home's root (`HomeRoot`), in a view that reads the gate
/// itself. Drawn in a layer over the home's own navigation stack, as it was,
/// it made the graph report a cycle through the home on the ordinary layout,
/// and the home never drew again: Settings and the + stayed shut.
struct DuetPrimaryLayer: View {
    @ObservedObject private var gate = DuetGate.shared

    var body: some View {
        if let request = gate.request {
            DuetPrimaryPage(request: request) { gate.entered.send() }
                .id(request.id)
                .transition(.identity)
                .accessibilityElement(children: .contain)
                .accessibilityAddTraits(.isModal)
        }
    }
}

struct DuetPrimaryPage: View {
    let request: DuetGate.Request
    /// The role is saved and the look worn: Settings give way to the conversation.
    let entered: () -> Void

    @EnvironmentObject private var session: Session
    @ObservedObject private var gate = DuetGate.shared
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var pickedId: String?
    @State private var saving = false
    @State private var failed = false
    @State private var creating = false
    @State private var searching = false
    @State private var query = ""
    @FocusState private var searchFocused: Bool
    /// The page out of its card, then the bot on its way to the header.
    @State private var opening: CGFloat = 0
    @State private var going: CGFloat = 0
    @State private var stage: CGRect = .zero

    private static let faceSize: CGFloat = 146
    private static let ringSize: CGFloat = 190
    private static let space = "duet-primary-page"

    private var palette: SkinPalette { .duet(scheme, typeSize) }
    private var bots: [Bot] { DuetRules.choices(session.state.bots, viewerId: gate.viewerId ?? "local-owner") }
    private var holder: Bot? { bots.first { $0.chiefOfStaff == true } }
    private var picked: Bot? { bots.first { $0.id == pickedId } ?? holder ?? bots.first }
    private var departure: DuetDeparture? {
        // read live: a bot can lose the role first and be archived a moment later
        guard replaces, case let .missing(departure) = gate.primary(session) else { return nil }
        return departure
    }
    private var replaces: Bool { request.purpose == .replace }

    var body: some View {
        GeometryReader { geometry in
            let insets = geometry.safeAreaInsets
            let full = CGSize(width: geometry.size.width + insets.leading + insets.trailing, height: geometry.size.height + insets.top + insets.bottom)
            DuetProgress(progress: opening) { p in
                DuetProgress(progress: going) { g in
                    passage(p, g, full: full, insets: insets)
                }
            }
            .frame(width: full.width, height: full.height, alignment: .topLeading)
            .ignoresSafeArea()
        }
        .environment(\.themePalette, palette)
        .environment(\.mascotShadow, palette.mascotShadow)
        .overlay {
            if creating {
                CreateBotSheet(close: { withAnimation(.spring(response: 0.35, dampingFraction: 0.9)) { creating = false } }) { bot in
                    creating = false
                    pickedId = bot.id
                    confirm(bot)
                }
                .environment(\.themePalette, Theme.palette)
                .transition(.move(edge: .bottom))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityIdentifier("duet-primary-page")
        .duetReport("page")
        .onAppear {
            let motion: Animation = reduceMotion || request.origin == nil ? .easeInOut(duration: 0.25) : .spring(response: 0.62, dampingFraction: 0.88)
            withAnimation(motion) { opening = 1 }
        }
        .task { if gate.viewerId == nil { await gate.load(session) } }
    }

    // MARK: - The two passages

    /// The page grows out of the card it was picked on (`p`), and, once the
    /// role is saved, leaves its bot to rise to the header (`g`).
    private func passage(_ p: CGFloat, _ g: CGFloat, full: CGSize, insets: EdgeInsets) -> some View {
        let origin = reduceMotion ? nil : request.origin
        let start = origin ?? CGRect(origin: .zero, size: full)
        let width = duetMix(start.width, full.width, p)
        let radius = origin == nil ? 0 : duetMix(20, 55, p)
        return ZStack(alignment: .topLeading) {
            if origin != nil, p < 1, g == 0 {
                // the settings step back at once, so the page never cuts a word of theirs
                Theme.bg.opacity(0.9 * Double(duetSpan(p, 0, 0.24)))
            }
            page(g, full: full, insets: insets)
                .frame(width: full.width, height: full.height)
                .opacity(origin == nil ? 1 : Double(duetSpan(p, 0.1, 0.45)))
                .background { palette.bg.color.opacity(Double(1 - duetSpan(g, 0.35, 0.85))) }
                .scaleEffect(width / full.width, anchor: .topLeading)
                .frame(width: width, height: duetMix(start.height, full.height, p), alignment: .topLeading)
                .clipShape(RoundedRectangle(cornerRadius: p < 1 ? radius : 0, style: .continuous))
                .opacity(origin == nil ? Double(p) : Double(duetSpan(p, 0, 0.12)))
                .offset(x: duetMix(start.minX, 0, p), y: duetMix(start.minY, 0, p))
            if going > 0, let bot = picked {
                let way = reduceMotion ? 1 : duetSpan(g, 0.18, 1)
                DuetFace(bot: bot, size: duetMix(Self.faceSize * stage.width / Self.ringSize, DuetHead.faceSize(live: bot.busy == true), way))
                    .position(x: duetMix(stage.midX, full.width / 2, way),
                              y: duetMix(stage.midY, insets.top + Duet.headerTop + Duet.round / 2 + 2, way))
                    .opacity(reduceMotion ? Double(g) : 1)
                    .transition(.identity)
                    .accessibilityHidden(true)
            }
        }
    }

    // MARK: - The page

    private func page(_ g: CGFloat, full: CGSize, insets: EdgeInsets) -> some View {
        VStack(spacing: 0) {
            if searching {
                results.padding(.top, insets.top + 10)
            } else {
                ViewThatFits(in: .vertical) {
                    content(room: full.height - 874)
                    ScrollView(showsIndicators: false) { content(room: -230) }
                }
                .frame(maxHeight: .infinity)
                .padding(.top, insets.top)
                actions.padding(.bottom, max(insets.bottom, 16))
            }
        }
        .foregroundStyle(palette.textPrimary.color)
        .opacity(Double(1 - duetSpan(g, 0, 0.2)))
        .overlay(alignment: .topTrailing) {
            if bots.count > DuetRules.searchThreshold, !searching, g == 0 { searchButton.padding(.trailing, Duet.edge).padding(.top, insets.top + 10) }
        }
        .coordinateSpace(name: Self.space)
        .onPreferenceChange(DuetStageKey.self) { if $0 != .zero { stage = $0 } }
        .allowsHitTesting(g == 0 && !saving)
    }

    /// `room`: how much taller than the 874 pt reference the screen is; the
    /// gaps give or take it, never the parts.
    private func content(room: CGFloat) -> some View {
        let compact = room < -150 && palette.textScale > 1.2
        let k = max(0.12, 1 + room / 274)
        // the last space gives way first: the bot does not move when a line comes under it
        func gap(_ height: CGFloat) -> some View { Color.clear.frame(minHeight: 6, maxHeight: height * k).layoutPriority(1) }
        return VStack(spacing: 0) {
            gap(74)
            VStack(spacing: 8) {
                title
                    .font(palette.duetFont(25, .semibold))
                    .lineLimit(2).minimumScaleFactor(0.7).multilineTextAlignment(.center)
                    // the gaps give way on a short screen, never the words
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .duetProbe("title")
                why
                    .font(palette.duetFont(15)).lineSpacing(1.5)
                    .foregroundStyle(palette.textSecondary.color)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 320)
                    .duetProbe("why")
            }
            .padding(.horizontal, 24)
            if bots.isEmpty {
                gap(110)
                DuetNobody(size: 132).duetProbe("face")
                Spacer(minLength: 20)
            } else {
                gap(43)
                face
                    .scaleEffect(compact ? 0.64 : 1)
                    .frame(height: compact ? Self.ringSize * 0.64 : Self.ringSize)
                gap(32)
                words
                if bots.count > 1 {
                    gap(49)
                    strip
                    Spacer(minLength: 12)
                } else {
                    Spacer(minLength: 20)
                }
            }
        }
        .frame(maxWidth: .infinity)
    }

    private var title: Text {
        // a bot that only lost the role may take it again: nobody to replace
        if let departure, departure.reason != .unassigned, !bots.isEmpty { return Text("Who replaces \(departure.bot.name)?") }
        if bots.isEmpty { return Text("Duet starts with a bot") }
        if bots.count == 1, let only = bots.first, only.chiefOfStaff != true { return Text("\(only.name) will be your Primary Bot") }
        return Text("Choose your Primary Bot")
    }

    private var why: Text {
        if bots.isEmpty { return Text("Duet is a conversation with your Primary Bot. Create it, and Duet opens with it.") }
        switch departure?.reason {
        case .deleted?: return Text("Your former Primary Bot was deleted.")
        case .archived?: return Text("Your former Primary Bot is in the archives.\nIts messages are kept.")
        default: break
        }
        return bots.count == 1
            ? Text("Your main thread will be with this bot,\nand its face at the top of the screen.")
            : Text("Your main thread will be with this bot.\nIt coordinates your other bots.")
    }

    // MARK: The bot

    private var index: Int { bots.firstIndex { $0.id == picked?.id } ?? 0 }

    private var face: some View {
        ZStack {
            DuetLive { DuetRing(mood: .calm, phase: $0, radius: 90, reach: 5).opacity(0.55) }
            if let picked {
                DuetFace(bot: picked, size: Self.faceSize, animated: true)
                    .id(picked.id)
                    .transition(reduceMotion ? .opacity : .scale(scale: 0.8).combined(with: .opacity))
            }
        }
        .frame(width: Self.ringSize, height: Self.ringSize)
        .background(GeometryReader { geometry in
            Color.clear.preference(key: DuetStageKey.self, value: geometry.frame(in: .named(Self.space)))
        })
        .duetProbe("face")
        .overlay {
            ForEach([-1, 1], id: \.self) { step in
                if bots.indices.contains(index + step) {
                    let bot = bots[index + step]
                    Button { pick(bot) } label: { DuetFace(bot: bot, size: 70).contentShape(Rectangle()) }
                        .buttonStyle(DuetPress())
                        .opacity(0.72)
                        .duetProbe("neighbour \(step)")
                        .offset(x: CGFloat(step) * 144, y: 14)
                        .accessibilityHidden(true)
                }
            }
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .gesture(DragGesture(minimumDistance: 24).onEnded { drag in
            guard abs(drag.translation.width) > abs(drag.translation.height) else { return }
            let next = index + (drag.translation.width < 0 ? 1 : -1)
            if bots.indices.contains(next) { pick(bots[next]) }
        })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: picked?.name ?? ""))
        .accessibilityValue(Text("\(index + 1) of \(bots.count)"))
        .accessibilityAdjustableAction { direction in
            let next = index + (direction == .increment ? 1 : -1)
            if bots.indices.contains(next) { pick(bots[next]) }
        }
    }

    @ViewBuilder private var words: some View {
        if let picked {
            VStack(spacing: 5) {
                Text(verbatim: picked.name)
                    .font(palette.duetFont(23, .semibold))
                    .lineLimit(1).minimumScaleFactor(0.7)
                    .fixedSize(horizontal: false, vertical: true)
                Text(verbatim: DuetRules.duty(picked))
                    .font(palette.duetFont(15)).lineSpacing(1.5)
                    .foregroundStyle(palette.textSecondary.color)
                    .multilineTextAlignment(.center)
                    .lineLimit(2...)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 300)
            }
            .padding(.horizontal, 24)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("duet-primary-picked")
            .duetProbe("words")
        }
    }

    private var strip: some View {
        let row = HStack(spacing: 8) {
            ForEach(bots) { bot in
                Button { pick(bot) } label: {
                    DuetFace(bot: bot, size: 42)
                        .frame(width: 56, height: 56)
                        .overlay { if bot.id == picked?.id { Circle().strokeBorder(palette.textPrimary.color, lineWidth: 1.8) } }
                        .contentShape(Circle())
                }
                .buttonStyle(DuetPress())
                .id(bot.id)
                .accessibilityLabel(Text(verbatim: bot.name))
                .accessibilityAddTraits(bot.id == picked?.id ? .isSelected : [])
                .accessibilityIdentifier("duet-primary-choice.\(bot.name)")
            }
        }
        return Group {
            if bots.count > DuetRules.searchThreshold {
                ScrollViewReader { proxy in
                    ScrollView(.horizontal, showsIndicators: false) { row.padding(.horizontal, 24).frame(height: 60) }
                        .onAppear { DispatchQueue.main.async { proxy.scrollTo(picked?.id, anchor: .center) } }
                        .onValueChange(of: picked?.id) { id in withAnimation(.snappy(duration: 0.3)) { proxy.scrollTo(id, anchor: .center) } }
                }
                .mask {
                    HStack(spacing: 0) {
                        LinearGradient(colors: [.clear, .black], startPoint: .leading, endPoint: .trailing).frame(width: 46)
                        Color.black
                        LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing).frame(width: 46)
                    }
                }
            } else {
                row
            }
        }
        .frame(height: 60)
        .duetProbe("strip")
    }

    private func pick(_ bot: Bot) {
        guard bot.id != picked?.id else { return }
        Haptics.selection()
        failed = false
        withAnimation(reduceMotion ? .easeInOut(duration: 0.15) : .spring(response: 0.36, dampingFraction: 0.84)) { pickedId = bot.id }
    }

    // MARK: Search

    private var searchButton: some View {
        Button {
            Haptics.selection()
            withAnimation(.snappy(duration: 0.25)) { searching = true }
            searchFocused = true
        } label: {
            Image(systemName: "magnifyingglass").font(.system(size: 18)).foregroundStyle(palette.textPrimary.color)
                .frame(width: Duet.menuButton, height: Duet.menuButton).contentShape(Circle())
        }
        .buttonStyle(DuetPress())
        .duetGlass(Circle())
        .duetProbe("search")
        .accessibilityLabel(Text("Search for a bot"))
        .accessibilityIdentifier("duet-primary-search")
    }

    private var results: some View {
        let found = PrimaryBotRules.choices(session.state.bots, viewerId: gate.viewerId ?? "local-owner", currentId: nil, query: query)
        return VStack(spacing: 14) {
            HStack(spacing: 10) {
                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass").font(.system(size: 16)).foregroundStyle(palette.textSecondary.color).accessibilityHidden(true)
                    TextField(text: $query) { Text("Search for a bot").foregroundColor(palette.placeholder.color) }
                        .font(palette.duetFont(16))
                        .tint(palette.caret.color)
                        .autocorrectionDisabled()
                        .submitLabel(.search)
                        .focused($searchFocused)
                        .accessibilityIdentifier("duet-primary-search-field")
                }
                .padding(.horizontal, 16)
                .frame(minHeight: Duet.menuButton)
                .duetGlass(Capsule())
                Button(action: closeSearch) {
                    Image(systemName: "xmark").font(.system(size: 17)).foregroundStyle(palette.textPrimary.color)
                        .frame(width: Duet.menuButton, height: Duet.menuButton).contentShape(Circle())
                }
                .buttonStyle(DuetPress())
                .duetGlass(Circle())
                .accessibilityLabel(Text("Close"))
            }
            .padding(.horizontal, Duet.edge)
            ScrollView {
                LazyVStack(spacing: 0) {
                    if found.isEmpty {
                        Text("No bot has that name.").font(palette.duetFont(15)).foregroundStyle(palette.textSecondary.color).padding(.top, 40)
                    }
                    ForEach(found) { bot in
                        Button {
                            pick(bot)
                            closeSearch()
                        } label: {
                            HStack(spacing: 12) {
                                DuetFace(bot: bot, size: 42)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(verbatim: bot.name).font(palette.duetFont(15.5, .medium)).foregroundStyle(palette.textPrimary.color)
                                    if !bot.displayRole.isEmpty {
                                        Text(verbatim: bot.displayRole).font(palette.duetFont(13)).foregroundStyle(palette.textSecondary.color)
                                    }
                                }
                                .lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 24)
                            .frame(minHeight: 60)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(DuetPress())
                        .accessibilityElement(children: .combine)
                    }
                }
            }
            .scrollDismissesKeyboard(.immediately)
        }
    }

    private func closeSearch() {
        searchFocused = false
        withAnimation(.snappy(duration: 0.25)) { searching = false }
        query = ""
    }

    // MARK: Actions

    private var actions: some View {
        VStack(spacing: 6) {
            if failed {
                Text(request.purpose == .activate
                    ? "Your choice was not saved, and your look did not change. Check your connection."
                    : "Your choice was not saved. Check your connection.")
                    .font(palette.duetFont(13.5))
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 320)
                    .padding(.bottom, 8)
                    .accessibilityIdentifier("duet-primary-error")
                    .duetProbe("error")
            }
            DuetButton(title: actionTitle, filled: true, height: 50, busy: saving) {
                if let picked { confirm(picked) } else { withAnimation(.spring(response: 0.35, dampingFraction: 0.9)) { creating = true } }
            }
            .accessibilityIdentifier("duet-primary-confirm")
            .duetProbe("action")
            if replaces {
                HStack(spacing: 10) {
                    if let gone = departure, gone.reason == .archived, session.surfaceGate.allows(.archiveBot, bot: gone.bot) {
                        DuetButton(title: Text("Unarchive \(gone.bot.name)"), wide: false) { unarchive(gone.bot) }
                            .accessibilityIdentifier("duet-primary-unarchive")
                            .duetProbe("unarchive")
                    }
                    DuetButton(title: Text("Leave Duet"), wide: false) {
                        ThemeStore.shared.leaveDuet(client: session.settingsClient)
                        gate.close()
                    }
                    .accessibilityIdentifier("duet-primary-leave")
                    .duetProbe("leave")
                }
                .padding(.top, 6)
            } else {
                Button(action: cancel) {
                    Text("Not right now").font(palette.duetFont(15, .medium)).foregroundStyle(palette.textSecondary.color)
                        .padding(.horizontal, 20).frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(DuetPress())
                .accessibilityIdentifier("duet-primary-cancel")
                .duetProbe("not now")
            }
        }
        .padding(.horizontal, 24)
    }

    private var actionTitle: Text {
        guard let picked else { return Text("Create my bot") }
        if failed { return Text("Try again") }
        return request.purpose == .activate ? Text("Turn on Duet with \(picked.name)") : Text("Choose \(picked.name)")
    }

    // MARK: - What it does

    private func confirm(_ bot: Bot) {
        guard !saving else { return }
        if bot.chiefOfStaff == true {
            enter()
            return
        }
        saving = true
        Task {
            do {
                _ = try await PrimaryBotActions.take(bot.id, session: session)
                saving = false
                enter()
            } catch {
                saving = false
                withAnimation(.easeOut(duration: 0.2)) { failed = true }
                Haptics.notification(.warning)
            }
        }
    }

    private func unarchive(_ bot: Bot) {
        guard !saving else { return }
        saving = true
        Task {
            defer { saving = false }
            guard await session.setArchived(bot, archived: false) else { return }
            pickedId = bot.id
            guard let back = session.state.bot(bot.id) else { return }
            saving = false
            confirm(back)
        }
    }

    /// The role is saved: the look is worn, the conversation waits under the
    /// page, and the bot rises to its place.
    private func enter() {
        if request.purpose == .change {
            cancel()
            return
        }
        pickedId = picked?.id
        gate.travelling = true
        request.wear()
        entered()
        let motion: Animation = reduceMotion ? .easeInOut(duration: 0.25) : .spring(response: 0.62, dampingFraction: 0.88)
        // the conversation is drawn under the page before the way up starts:
        // its first drawing can last longer than the whole passage
        DuetCalm.wait {
            withAnimation(motion) { going = 1 }
            DispatchQueue.main.asyncAfter(deadline: .now() + (reduceMotion ? 0.3 : 0.72)) { gate.close() }
        }
    }

    private func cancel() {
        let motion: Animation = reduceMotion || request.origin == nil ? .easeInOut(duration: 0.22) : .spring(response: 0.46, dampingFraction: 0.92)
        withAnimation(motion) { opening = 0 }
        DispatchQueue.main.asyncAfter(deadline: .now() + (request.origin == nil ? 0.24 : 0.46)) { gate.close() }
    }
}

private struct DuetStageKey: PreferenceKey {
    static var defaultValue: CGRect = .zero
    static func reduce(value: inout CGRect, nextValue: () -> CGRect) { let next = nextValue(); if next != .zero { value = next } }
}
