// What Duet's places share: what stands around a place (the layout's own
// header and its bar of places, given by the conversation that holds them),
// the top of a page that opens over everything, the ground the rows dissolve
// into under it, and the card that says there is nothing, that it is on its
// way, or that it could not be read.
import CompanionCore
import SwiftUI

/// What stands around a place: Duet's own header with the place's name, and
/// the bar of places with that place lit. The conversation that holds the
/// places builds both (`ChatView.duetPlaceFrame`), so a place draws the same
/// header and the same bar as the conversation, never a copy of them. Nil in
/// a preview: the place then stands alone.
struct DuetPlaceFrame {
    let top: (LocalizedStringKey) -> AnyView
    /// `fold`: 0 open, 1 folded into the round. `back`: what the round does.
    let places: (_ selected: String, _ fold: CGFloat, _ back: @escaping () -> Void) -> AnyView
}

/// Whether a software keyboard is on screen: what a place moves for it (its
/// bar of places leaves, its field comes down to the keyboard). The keyboard
/// itself is read, as under the conversation, never the focus: a field kept
/// the focus after its keyboard had left, and the bar stayed away. A hardware
/// keyboard covers nothing and moves nothing.
struct DuetKeyboardWatch: ViewModifier {
    @Binding var up: Bool

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in if !up { up = true } }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in if up { up = false } }
    }
}

/// The top of a page that opens over everything (the computers, one of them
/// at rest): a round on each side and the page's name, as the reference
/// draws them. A place of the bar (Tasks, Pages) keeps Duet's own header.
struct DuetPlaceTop<Leading: View, Trailing: View>: View {
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    let title: LocalizedStringKey
    let identifier: String
    var customize: (() -> Void)?
    @ViewBuilder var leading: () -> Leading
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        ZStack {
            HStack(spacing: 8) {
                leading()
                Spacer(minLength: 0)
                trailing()
            }
            if prefs.uiLayout.shows("placeTitle", in: .duetPlaceParts) {
                DuetPlaceTitle(title: title, identifier: identifier)
                    .contentShape(Rectangle())
                    .contextMenu { if let customize { Button(action: customize) { Label("Customize", systemImage: "slider.horizontal.3") } } }
                    .padding(.horizontal, 104)
            }
        }
        .frame(height: Duet.round)
        .padding(.horizontal, Duet.edge)
        .padding(.top, Duet.headerTop)
        .frame(maxWidth: .infinity)
        .background(alignment: .top) { DuetPlaceGround() }
    }
}

/// Whole behind the clock and the buttons, gone a few points under them.
struct DuetPlaceGround: View {
    @Environment(\.themePalette) private var palette

    var body: some View {
        VStack(spacing: 0) {
            palette.bg.color
            LinearGradient(colors: [palette.bg.color, palette.bg.color.opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(height: 16)
                .padding(.bottom, -16)
        }
        .ignoresSafeArea(edges: .top)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// One round glass button of a place's top.
struct DuetRoundButton: View {
    @Environment(\.themePalette) private var palette
    let symbol: String
    let label: LocalizedStringKey
    let identifier: String
    var side: CGFloat = 44
    var turning = false
    let action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var turns = 0.0

    var body: some View {
        Button {
            Haptics.selection()
            if turning, !reduceMotion { withAnimation(.easeInOut(duration: 0.6)) { turns += 360 } }
            action()
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .regular))
                .foregroundStyle(palette.textPrimary.color)
                .rotationEffect(.degrees(turns))
                .frame(width: side, height: side)
                .contentShape(Circle())
        }
        .buttonStyle(DuetPress())
        .duetGlass(Circle())
        .accessibilityLabel(Text(label))
        .accessibilityIdentifier(identifier)
    }
}

/// A dashed card: a drawing, a line, a sentence and what to do about it.
struct DuetPlaceNote<Art: View>: View {
    @Environment(\.themePalette) private var palette
    let title: Text
    let words: Text
    var action: (title: LocalizedStringKey, run: () -> Void)?
    let identifier: String
    @ViewBuilder var art: () -> Art

    var body: some View {
        VStack(spacing: 0) {
            art().padding(.bottom, 14)
            title
                .font(palette.duetFont(15, .medium))
                .foregroundStyle(palette.textPrimary.color)
            words
                .font(palette.duetFont(13))
                .foregroundStyle(palette.textSecondary.color)
                .padding(.top, 3)
            if let action {
                DuetButton(title: Text(action.title), height: 42, wide: false, action: action.run)
                    .padding(.top, 14)
                    .accessibilityIdentifier("\(identifier)-action")
            }
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 24)
        .padding(.vertical, 26)
        .frame(maxWidth: .infinity)
        .overlay {
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .strokeBorder(palette.hairline.color, style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}

/// The shape of rows on their way, breathing slowly.
struct DuetWaitingRows: View {
    @Environment(\.themePalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var picture = CGSize(width: 96, height: 51)
    var count = 4
    let label: LocalizedStringKey
    @State private var faint = false

    var body: some View {
        VStack(spacing: 21) {
            ForEach(0..<count, id: \.self) { row in
                HStack(spacing: 12) {
                    RoundedRectangle(cornerRadius: 11, style: .continuous).frame(width: picture.width, height: picture.height)
                    VStack(alignment: .leading, spacing: 9) {
                        Capsule().frame(width: row % 2 == 0 ? 168 : 128, height: 11)
                        Capsule().frame(width: 96, height: 9)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
        .foregroundStyle(palette.card.color)
        .opacity(faint ? 0.5 : 1)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { faint = true }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(label))
    }
}

/// The editor of a place's own parts, from the place itself.
struct DuetPlaceCustomize: ViewModifier {
    @Binding var open: Bool
    let zones: [UILayout.Zone]

    func body(content: Content) -> some View {
        content.themedSheet(isPresented: $open) {
            UILayoutEditor(zones: zones) { open = false }
        }
    }
}

enum DuetWords {
    /// "4 days ago", in the interface's language.
    static func ago(_ at: Double, now: Date = Date()) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .full
        formatter.locale = Locale(identifier: Bundle.main.preferredLocalizations.first ?? "en")
        let date = Date(timeIntervalSince1970: at / 1000)
        return formatter.localizedString(for: min(date, now.addingTimeInterval(-1)), relativeTo: now)
    }
}
