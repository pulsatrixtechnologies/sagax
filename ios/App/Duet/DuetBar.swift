// The bottom of Duet (#9616): the message bar over a bar of places. Reading
// back folds the places into one round and the message bar comes down beside
// it; the end of the conversation opens them again. The room both take never
// changes, so the text does not move while the bars do.
import CompanionCore
import SwiftUI

enum DuetBarMetrics {
    static let field: CGFloat = 51
    static let places: CGFloat = 60
    static let gap: CGFloat = 13
    /// From the screen's bottom edge to the lowest bar.
    static let bottom: CGFloat = 34
    /// How far the message bar comes down once the places are folded.
    static let descent: CGFloat = places + gap
    static let jump: CGFloat = 38
}

/// The app's line icons for the places, drawn in one weight.
struct DuetGlyph: View {
    enum Kind { case chat, tasks, pages, laptop }
    let kind: Kind
    var filled = false
    var size: CGFloat = 25

    private var paths: [String] {
        switch kind {
        case .chat: ["M7.9 20A9 9 0 1 0 4 16.1L2.6 21.4Z"]
        case .tasks: ["M2.6 6.2 4.8 8.4 9 4", "M8.4 17.2A2.7 2.7 0 1 1 3 17.2A2.7 2.7 0 1 1 8.4 17.2Z", "M13 6.4H22", "M13 17.2H22"]
        case .pages: ["M12.4 3.2 18.9 4.3A2 2 0 0 1 20.6 6.6L18.9 16.9A2 2 0 0 1 16.6 18.5L10.7 17.5A2 2 0 0 1 9 15.2L10.1 4.9A2 2 0 0 1 12.4 3.2Z", "M9.6 7 5.4 7.8A2 2 0 0 0 3.8 10.1L5.4 19A2 2 0 0 0 7.7 20.6L13.4 19.5"]
        case .laptop: ["M5 15.6V7A2 2 0 0 1 7 5H17A2 2 0 0 1 19 7V15.6", "M2.6 15.8H21.4V17A2 2 0 0 1 19.4 19H4.6A2 2 0 0 1 2.6 17Z"]
        }
    }

    var body: some View {
        Canvas { context, canvas in
            let scale = canvas.width / 24
            context.scaleBy(x: scale, y: scale)
            let line = StrokeStyle(lineWidth: 1.7, lineCap: .round, lineJoin: .round)
            if filled, kind == .pages, paths.count == 2 {
                // lit: two full sheets, the one behind cut clear of the one in
                // front, as the reference draws them (filled alone, they were one blot)
                let front = Path(SVGPath.cached(paths[0])), back = Path(SVGPath.cached(paths[1]))
                context.drawLayer { layer in
                    layer.fill(back, with: .foreground)
                    layer.stroke(back, with: .foreground, style: line)
                    layer.blendMode = .destinationOut
                    layer.fill(front, with: .color(.black))
                    layer.stroke(front, with: .color(.black), style: StrokeStyle(lineWidth: 4.6, lineCap: .round, lineJoin: .round))
                    layer.blendMode = .normal
                    layer.fill(front, with: .foreground)
                    layer.stroke(front, with: .foreground, style: line)
                }
                return
            }
            for d in paths {
                let path = Path(SVGPath.cached(d))
                // lit: the closed shapes fill (the tick and the lines of Tasks stay lines)
                if filled, d.hasSuffix("Z") { context.fill(path, with: .foreground) }
                context.stroke(path, with: .foreground, style: line)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// The message bar on its way: the places fold first, then it comes down
/// into the room they left.
struct DuetFieldFold: ViewModifier, Animatable {
    var progress: CGFloat
    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func body(content: Content) -> some View {
        let down = duetSpan(progress, 0.4, 1)
        content
            .padding(.leading, DuetBarMetrics.places * duetSpan(down, 0, 0.34))
            .offset(y: DuetBarMetrics.descent * down)
    }
}

/// Whether the reader is away from the end, for the bars alone: the
/// conversation, which can be long, is not drawn again when it turns.
@MainActor
final class DuetReading: ObservableObject {
    @Published var away = false
}

private extension View {
    func duetFolds(_ progress: CGFloat, still: Bool) -> some View {
        animation(still ? .easeInOut(duration: 0.2) : .spring(response: 0.38, dampingFraction: 0.86), value: progress)
    }
}

/// Draws the places for how far they are folded, 0 or 1, and moves between
/// the two.
struct DuetFolding<Folded: View>: View {
    @ObservedObject var reading: DuetReading
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ViewBuilder let folded: (CGFloat) -> Folded

    var body: some View {
        let progress: CGFloat = reading.away ? 1 : 0
        folded(progress).duetFolds(progress, still: reduceMotion)
    }
}

/// What follows the fold: the message bar comes down beside the round, with
/// the way back to the end over it, in the room the bar left.
struct DuetFoldMove: ViewModifier {
    @ObservedObject var reading: DuetReading
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The places are on screen: without them nothing folds.
    let on: Bool
    let jump: () -> Void

    func body(content: Content) -> some View {
        let progress: CGFloat = on && reading.away ? 1 : 0
        content
            .overlay(alignment: .topTrailing) {
                if progress == 1 {
                    DuetJumpButton(action: jump).padding(.trailing, -3).offset(y: -(DuetBarMetrics.jump + DuetBarMetrics.gap + 3))
                }
            }
            .modifier(DuetFieldFold(progress: progress))
            .duetFolds(progress, still: reduceMotion)
    }
}

/// One place of Duet's bottom bar.
struct DuetPlace: Identifiable {
    let id: String
    let title: LocalizedStringKey
    let glyph: DuetGlyph.Kind
    var dot = false
    let open: () -> Void
}

/// The places of Duet, in the person's order: the last one stands in a round
/// of its own, the others in one bar. The place on screen is lit, and it is
/// the one the folded round keeps.
struct DuetPlaces: View, Animatable {
    @Environment(\.themePalette) private var palette
    /// 0 open, 1 folded into the round.
    var progress: CGFloat
    let places: [DuetPlace]
    /// The place on screen.
    var selected = "conversation"
    /// What the folded round does: back to where the place starts (the end
    /// of the conversation, the top of a list).
    let conversation: () -> Void
    let customize: () -> Void

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    private typealias M = DuetBarMetrics

    // Use the same safe-area width as the composer, also after a rotation.
    // Leave room for the round, its gap and the capsule's two insets.
    var body: some View {
        GeometryReader { geometry in
            placesBar(step: max(0, geometry.size.width - M.places - 8 - 10) / 3)
        }
        .frame(height: M.places)
        .padding(.horizontal, Duet.edge)
    }

    private func placesBar(step: CGFloat) -> some View {
        let c = duetSpan(progress, 0, 0.6)
        let folded = progress >= 0.5
        let bar = Array(places.dropLast())
        let full = bar.isEmpty ? 0 : 10 + step * CGFloat(bar.count)
        // the lit place's mark slides to the middle of the round
        let home = bar.firstIndex { $0.id == selected }
        let lit = places.first { $0.id == selected }
        let mark = lit?.glyph ?? .chat
        // the middle of the lit place, whatever the places' width
        let start = home.map { step / 2 - 7.5 + step * CGFloat($0) } ?? 13
        return HStack(alignment: .bottom, spacing: bar.isEmpty ? 8 * c : 8) {
            ZStack(alignment: .leading) {
                HStack(spacing: 0) { ForEach(bar) { place($0) } }
                    .padding(5)
                    .frame(width: full, height: M.places)
                    .opacity(Double(max(0, 1 - c * 6)))
                    .allowsHitTesting(!folded)
                    .accessibilityHidden(folded)
                    .fixedSize()
                ZStack {
                    DuetGlyph(kind: mark, filled: true).opacity(home == nil ? 0 : Double(1 - duetSpan(c, 0.3, 0.8)))
                    DuetGlyph(kind: mark).opacity(home == nil ? Double(c) : 1)
                }
                .foregroundStyle(palette.textPrimary.color)
                .compositingGroup()
                .offset(x: duetMix(start, 13, c))
                .allowsHitTesting(false)
            }
            .frame(width: duetMix(full, M.field, c), height: duetMix(M.places, M.field, c), alignment: .leading)
            .clipShape(Capsule())
            .contentShape(Capsule())
            .overlay {
                if folded {
                    Button(action: conversation) { Color.clear.contentShape(Circle()) }
                        .accessibilityLabel(Text(lit?.title ?? "Conversation"))
                        .accessibilityHint(selected == "conversation" ? Text("Jump to latest messages") : Text(verbatim: ""))
                        .accessibilityIdentifier("duet-place-folded")
                }
            }
            .duetGlass(Capsule())
            .opacity(bar.isEmpty ? Double(c) : 1)
            .duetProbe("tabs", kind: .float)
            .contextMenu { customizeButton }
            if let last = places.last {
                Button {
                    Haptics.selection()
                    last.open()
                } label: {
                    DuetGlyph(kind: last.glyph, filled: last.id == selected, size: 26)
                        .foregroundStyle(palette.textPrimary.color)
                        .frame(width: M.places, height: M.places)
                        .contentShape(Circle())
                }
                .buttonStyle(DuetPress())
                .duetGlass(Circle())
                .overlay(alignment: .topTrailing) { if last.dot, last.id != selected { dot.offset(x: -9, y: 9) } }
                .contentShape(.contextMenuPreview, Circle())
                .contextMenu { customizeButton }
                .scaleEffect(1 - 0.35 * c)
                .opacity(Double(1 - min(1, c * 1.6)))
                .allowsHitTesting(!folded)
                .accessibilityHidden(folded)
                .accessibilityLabel(Text(last.title))
                .accessibilityIdentifier("duet-place-\(last.id)")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
    }

    private var customizeButton: some View {
        Button("Customize", systemImage: "slider.horizontal.3", action: customize)
    }

    private var dot: some View {
        Circle().fill(palette.unreadDot.color).frame(width: 8, height: 8).allowsHitTesting(false)
    }

    private func place(_ item: DuetPlace) -> some View {
        let on = item.id == selected
        // the place on screen says itself what waits there: no dot on it
        let dotted = item.dot && !on
        return Button {
            Haptics.selection()
            item.open()
        } label: {
            Group {
                // the lit place's own mark is drawn over the bar: it slides
                if on { Color.clear.frame(width: 25, height: 25) } else { DuetGlyph(kind: item.glyph) }
            }
            .foregroundStyle(palette.textPrimary.color)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background {
                if on {
                    Capsule().fill(palette.isDark ? Color.white.opacity(0.13) : Color.black.opacity(0.07))
                        .overlay(Capsule().strokeBorder(palette.textPrimary.color.opacity(0.10), lineWidth: 0.6))
                }
            }
            .overlay(alignment: .topTrailing) { if dotted { dot.offset(x: -30, y: 6) } }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(item.title))
        .accessibilityValue(dotted ? Text("Waiting on you") : Text(verbatim: ""))
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("duet-place-\(item.id)")
    }
}

/// The + menu grows out of its button: small in the corner, then whole.
struct DuetUnfold: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var open: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .modifier(Drawn(progress: reduceMotion ? 1 : open))
            .onAppear { withAnimation(.spring(response: 0.38, dampingFraction: 0.82)) { open = 1 } }
    }

    private struct Drawn: ViewModifier, Animatable {
        var progress: CGFloat
        var animatableData: CGFloat {
            get { progress }
            set { progress = newValue }
        }

        func body(content: Content) -> some View {
            content
                .scaleEffect(0.35 + 0.65 * progress, anchor: .bottomLeading)
                .opacity(Double(duetSpan(progress, 0, 0.3)))
        }
    }
}

/// Back to the newest message: a glass round over the message bar.
struct DuetJumpButton: View {
    @Environment(\.themePalette) private var palette
    let action: () -> Void

    var body: some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            Image(systemName: "arrow.down").font(.system(size: 16)).foregroundStyle(palette.textPrimary.color)
                .frame(width: DuetBarMetrics.jump, height: DuetBarMetrics.jump)
                .duetGlass(Circle())
                // a finger's room around the round
                .padding(3)
                .contentShape(Circle())
        }
        .buttonStyle(DuetPress())
        .accessibilityLabel(Text("Jump to latest messages"))
        .accessibilityIdentifier("jump-to-latest")
        .transition(.scale(scale: 0.6).combined(with: .opacity))
    }
}

/// What scrolls leaves before it meets the bars: a wash of the page's own
/// colour, over the last lines only.
struct DuetBottomFade: View {
    @Environment(\.themePalette) private var palette

    var body: some View {
        LinearGradient(colors: [palette.bg.color.opacity(0), palette.bg.color], startPoint: .top, endPoint: .bottom)
            .frame(height: 34)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// What Duet watches in a conversation: the tap that brings the end back, the
/// message bar taking the keyboard, and the keyboard itself (an answer typed
/// in a card). One clear view beside the scroll (`observeBeside`): none of it
/// is a level between the window and a row (#5159).
struct DuetThreadObservers: View {
    let jump: Int
    let focused: Bool
    let toEnd: () -> Void
    let keepEnd: () -> Void
    let typing: (Bool) -> Void

    var body: some View {
        Color.clear
            .onValueChange(of: jump) { _ in toEnd() }
            .onValueChange(of: focused) { focused in if focused { keepEnd() } }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in typing(true) }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in typing(false) }
    }
}

// MARK: - In the conversation

// Hardware keyboards do not post a software keyboard notification.
struct DuetAnswerFocus: PreferenceKey {
    static let defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) {
        let focused = nextValue()
        value = value || focused
    }
}

extension ChatView {
    /// The places stand under this conversation: Duet's first screen, while
    /// nothing is being typed.
    var showsDuetPlaces: Bool { duetHome != nil && !composerFocused && !duetTyping && openPage == nil && !showsDuetCall && !sidebarPrefs.uiLayout.visible(.duetPlaces).isEmpty }

    /// The space under the message bar.
    var composerBottomSpace: CGFloat {
        guard Theme.isDuet else { return composerFocused ? 8 : Theme.Chat.composerBottom }
        if composerFocused || duetTyping { return 8 }
        return DuetBarMetrics.bottom + (showsDuetPlaces ? DuetBarMetrics.descent : 0)
    }

    var composerSide: CGFloat {
        guard Theme.isDuet else { return Theme.isGrok ? GrokLook.composerMargin : Theme.Chat.composerMargin }
        return composerFocused || duetTyping ? 8 : Duet.edge
    }

    /// The room the thread has on a phone, in every layout: what the scroll
    /// view takes on screen (`approvalViewport`), less what the top keeps of
    /// it (the header, a confidential band, the pinned banner, the call bar).
    ///
    /// The thread is laid out at least that tall, its rows at the foot of
    /// it, so a thread shorter than its room is no longer one the scroll view
    /// holds down itself. On each new drawing of the screen, the scroll view
    /// put such a thread (a lazy stack) back with the free room above it
    /// counted twice: once in its own top inset, once more in the offset. The
    /// thread came down by that free room, its end under the message bar,
    /// until something scrolled to the end again. Duet and the reference
    /// layout were held first. The ordinary layout does the same (#10908).
    var duetThreadRoom: CGFloat? {
        let layout: PhoneLayout = Theme.isDuet ? .duet : Theme.isGrok ? .reference : .ordinary
        guard ShortTranscriptRoom.pinsToFoot(
            layout: layout, onPhone: desktopChat == nil, viewportHeight: approvalViewport.height
        ) else { return nil }
        return ShortTranscriptRoom.height(
            viewport: approvalViewport.height,
            header: barHeight,
            confidentialBand: confidentialBandInset,
            underHeader: roomUnderHeader
        )
    }

    /// The places, each with what it opens (DuetPlaceHost.swift). The same
    /// list is drawn under the conversation and under a place: from a place,
    /// Conversation leads back.
    func duetPlaceItems(_ home: DuetHome) -> [DuetPlace] {
        // what waits on the person: an answer the bot needs, or one to read
        let waits = session.state.updates.contains { $0.kind == .needsYou || $0.kind == .toReview }
        return sidebarPrefs.uiLayout.visible(.duetPlaces).compactMap { id in
            switch id {
            case "conversation": DuetPlace(id: id, title: "Conversation", glyph: .chat) {
                if duetPlace == nil { jumpToEnd += 1 } else { closeDuetPlace() }
            }
            case "tasks": DuetPlace(id: id, title: "Tasks", glyph: .tasks, dot: waits) { openDuetPlace(.tasks) }
            case "pages": DuetPlace(id: id, title: "Pages", glyph: .pages) { openDuetPlace(.pages) }
            case "computer": DuetPlace(id: id, title: "Computer", glyph: .laptop, dot: current.busy) { openDuetComputer() }
            default: nil
            }
        }
    }

    @ViewBuilder
    var duetPlaces: some View {
        if showsDuetPlaces, let home = duetHome {
            Group {
                // Under a place the same bar is drawn by the place itself
                // (`duetPlaceLayer`), and this one is gone: nothing of it is
                // left to touch or to read. It stays until the place has
                // covered it, and is back before the place is gone, so the bar
                // never dims on the way.
                if duetPlace == nil {
                    DuetFolding(reading: follow.reading) { fold in
                        DuetPlaces(
                            progress: fold, places: duetPlaceItems(home),
                            conversation: { jumpToEnd += 1 }, customize: { customizingComposer = true }
                        )
                    }
                    .padding(.bottom, DuetBarMetrics.bottom)
                    .transition(.asymmetric(insertion: .identity, removal: .opacity.animation(.linear(duration: 0.01).delay(0.22))))
                }
            }
            .transition(.opacity)
        }
    }

    // MARK: +

    /// Duet's +: it opens the layout's own card and turns into its close.
    /// The other layouts open the system's menu from theirs.
    var duetPlusButton: some View {
        Button {
            dictation.stop()
            composerFocused = false
            if !showingPlus { duetPlusMore = false }
            withAnimation(.snappy(duration: 0.28)) { showingPlus.toggle() }
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 20, weight: .regular))
                .foregroundStyle(Theme.textPrimary)
                .rotationEffect(.degrees(showingPlus ? 45 : 0))
                .frame(width: 32, height: 32)
                .frame(width: 44, height: DuetBarMetrics.field)
                .contentShape(Rectangle())
        }
        .contextMenu { customizeComposerButton }
    }

    /// Duet's + card over the conversation, above the message bar; a touch
    /// anywhere else, or the x the + became, puts it away.
    @ViewBuilder
    var duetPlusSheet: some View {
        if showingPlus, Theme.isDuet, desktopChat == nil {
            ZStack(alignment: .bottom) {
                Color.black.opacity(Theme.palette.isDark ? 0.35 : 0.2)
                    .ignoresSafeArea()
                    .onTapGesture { withAnimation(.snappy(duration: 0.28)) { showingPlus = false } }

                // Every action fits on a tall phone; on a shorter one (or with
                // larger text) the list scrolls instead of leaving the screen.
                ViewThatFits(in: .vertical) {
                    duetPlusList
                    ScrollView { duetPlusList }
                }
                .id(duetPlusMore)
                .transition(.asymmetric(insertion: .opacity, removal: .identity))
                .frame(maxWidth: duetPlusMore ? 300 : 252)
                .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
                // a ground of the glass's own colour over it: a bubble or a card's
                // button behind the menu no longer shows through its rows
                .background(Theme.glassFill.opacity(0.8), in: RoundedRectangle(cornerRadius: 28, style: .continuous))
                .duetGlass(RoundedRectangle(cornerRadius: 28, style: .continuous))
                .modifier(DuetUnfold())
                .padding(.top, 70)
                .frame(maxWidth: CompanionLayout.chatWidth, alignment: .leading)
                .padding(.horizontal, composerSide)
                // above the message bar
                .padding(.bottom, composerBottomSpace + DuetBarMetrics.field + 10 - DuetBarMetrics.descent * (showsDuetPlaces && follow.reading.away ? 1 : 0))
                .frame(maxWidth: .infinity, alignment: .leading)
                .transition(reduceMotion ? .opacity : .scale(scale: 0.6, anchor: .bottomLeading).combined(with: .opacity))
            }
            .transition(.opacity)
        }
    }

    /// The + menu of Duet: what goes with a message, then where the bot can
    /// go, and everything else one step further.
    @ViewBuilder
    var duetPlusList: some View {
        let actions = plusActions
        let attach = ["camera", "photos", "files"].compactMap { id in actions.first { $0.id == id } }
        let rest = actions.filter { !["camera", "photos", "files"].contains($0.id) }
        VStack(alignment: .leading, spacing: 0) {
            if duetPlusMore {
                duetPlusRow("chevron.left", "Back", quiet: true, id: "plus-back") { changePlusPage(false) }
                duetPlusRule
                ForEach(rest) { action in duetPlusRow(action) }
                if case .bot = current, let label = composerModelLabel {
                    duetPlusRule
                    duetPlusRow("brain", "Model", value: label, id: "plus-model") {
                        closeDuetPlus()
                        dictation.stop()
                        showingModelMenu = true
                    }
                }
            } else {
                ForEach(attach) { action in duetPlusRow(action) }
                duetPlusRule
                if let home = duetHome {
                    duetPlusRow("puzzlepiece.extension", "Connections", id: "plus-connections") {
                        closeDuetPlus()
                        home.openConnections()
                    }
                }
                if case .bot = current {
                    duetPlusRow("scroll", "Skills", id: "plus-skills") {
                        closeDuetPlus()
                        panelSection = .skills
                        showingPanel = true
                    }
                }
                duetPlusRule
                duetPlusRow("ellipsis", "More", quiet: true, chevron: true, id: "plus-more") { changePlusPage(true) }
            }
        }
        .padding(.vertical, 8)
    }

    // Replace the rows together. Animating both lists during the height
    // change leaves outgoing actions over the message bar.
    private func changePlusPage(_ more: Bool) {
        withAnimation(.easeOut(duration: 0.16)) { duetPlusMore = more }
    }

    private func closeDuetPlus() { withAnimation(.snappy(duration: 0.28)) { showingPlus = false } }

    private var duetPlusRule: some View {
        Rectangle().fill(Theme.textPrimary.opacity(0.13)).frame(height: 0.6).padding(.horizontal, 24).padding(.vertical, 6)
    }

    private func duetPlusRow(_ action: PlusAction) -> some View {
        duetPlusRow(action.systemImage, action.id == "task" ? "New session" : action.title, destructive: action.destructive, id: "plus-\(action.id)") {
            closeDuetPlus()
            action.run()
        }
        .disabled(action.disabled)
        .opacity(action.disabled ? 0.45 : 1)
        .accessibilityHint(Text(action.subtitle))
    }

    private func duetPlusRow(_ symbol: String, _ title: LocalizedStringKey, value: String? = nil, quiet: Bool = false, chevron: Bool = false,
                             destructive: Bool = false, id: String, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            HStack(spacing: 0) {
                Image(systemName: symbol).font(.system(size: 18)).frame(width: 26).padding(.leading, 23)
                Text(title).font(Theme.font(16.5))
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.vertical, 6)
                    .padding(.leading, 15).padding(.trailing, value == nil ? 18 : 0)
                Spacer(minLength: 6)
                if let value { Text(verbatim: value).font(Theme.font(14)).foregroundStyle(Theme.textSecondary).lineLimit(1).padding(.trailing, 20) }
                if chevron { Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).padding(.trailing, 20) }
            }
            .foregroundStyle(destructive ? Theme.destructiveMenu : quiet ? Theme.textSecondary : Theme.textPrimary)
            .frame(minHeight: 45)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(id)
    }
}
