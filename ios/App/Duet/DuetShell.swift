// The first screen of Duet (#9616): the Primary Bot's conversation, with the
// drawer of the person's other bots and groups behind its left edge.
import CompanionCore
import SwiftUI

/// How far the drawer is open, 0 to 1. Only the shell observes it: a finger
/// that drags the conversation never draws the conversation again.
@MainActor
final class DuetDrawerModel: ObservableObject {
    @Published private(set) var progress: CGFloat = 0
    /// The drawer is drawn: from before it opens until it is wholly shut, so
    /// both ways show its names under the moving conversation.
    @Published private(set) var drawn = false
    private var closing = 0

    private var spring: Animation {
        UIAccessibility.isReduceMotionEnabled ? .easeInOut(duration: 0.2) : .spring(response: 0.38, dampingFraction: 0.86)
    }

    func open() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        closing += 1
        guard !drawn else { return withAnimation(spring) { progress = 1 } }
        drawn = true
        // drawn shut once, so its first frame moves with the conversation
        DispatchQueue.main.async { withAnimation(self.spring) { self.progress = 1 } }
    }

    /// A finger holds the edge.
    func drag(to place: CGFloat) {
        closing += 1
        if !drawn { drawn = true }
        progress = min(1, max(0.0001, place))
    }

    func close() {
        guard progress != 0 else { return }
        closing += 1
        let turn = closing
        withAnimation(spring) { progress = 0 }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { if turn == self.closing { self.drawn = false } }
    }
}

struct DuetShell: View {
    @Environment(\.themePalette) private var palette
    @ObservedObject var drawer: DuetDrawerModel
    let chat: AnyView
    let menu: AnyView
    @State private var insets = EdgeInsets()
    /// Where the drawer stood when the finger came down.
    @State private var pull = DuetDrawerPull()
    /// True while a finger pulls. The system puts it back also when it takes
    /// the gesture away (a call, the app switcher), where `onEnded` never comes.
    @GestureState private var pulling = false

    var body: some View {
        // One stack of siblings: nothing but the slide itself is wrapped around
        // the conversation, since each overlay or background on it is one more
        // level between the window and a row (#5159).
        ZStack(alignment: .topLeading) {
            palette.bg.color.ignoresSafeArea()
            GeometryReader { geometry in
                Color.clear
                    .onAppear { insets = geometry.safeAreaInsets }
                    .onValueChange(of: geometry.safeAreaInsets) { insets = $0 }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onValueChange(of: pulling) { on in if !on { settle(pull.interrupted(at: Double(drawer.progress))) } }
            if drawer.drawn {
                menu
                    .frame(width: Duet.drawerWidth - 8)
                    .frame(maxHeight: .infinity)
                    .modifier(DuetDrawerReveal(progress: drawer.progress))
                    .allowsHitTesting(drawer.progress > 0)
                    .accessibilityHidden(drawer.progress == 0)
                    .accessibilityAction(.escape) { drawer.close() }
                    .transition(.identity)
            }
            // the ground and its shadow are one plain shape: the conversation itself casts none
            DuetSlideLayer(progress: drawer.progress, insets: insets, front: false)
            // the conversation fills the screen (`DuetDetached`): its outline is its own bounds
            chat
                .accessibilityHidden(drawer.progress > 0.5)
                .modifier(DuetSlide(progress: drawer.progress, insets: insets))
                // the move is not known to the layout: to a finger the
                // conversation and its ground would still lie over the drawer
                .allowsHitTesting(drawer.progress == 0)
            // the dim and the edge of the slab, over the conversation
            DuetSlideLayer(progress: drawer.progress, insets: insets, front: true)
            if drawer.progress > 0 {
                Color.clear.contentShape(Rectangle()).ignoresSafeArea()
                    .onTapGesture { drawer.close() }
                    .gesture(drag)
                    .offset(x: Duet.drawerWidth * drawer.progress)
                    .accessibilityElement()
                    .accessibilityLabel(Text("Back to the conversation"))
                    .accessibilityAddTraits(.isButton)
                    .accessibilityAction { drawer.close() }
                    .accessibilityIdentifier("duet-drawer-close")
            }
            // the left edge pulls the drawer out, as the system's back swipe does elsewhere
            if drawer.progress == 0 || pull.active {
                Color.clear.frame(width: 18).frame(maxHeight: .infinity).contentShape(Rectangle()).gesture(drag).accessibilityHidden(true)
            }
        }
        .duetReport("home")
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 8, coordinateSpace: .global)
            .updating($pulling) { _, on, _ in on = true }
            .onChanged { value in
                drawer.drag(to: CGFloat(pull.moved(by: Double(value.translation.width / Duet.drawerWidth), from: Double(drawer.progress))))
            }
            .onEnded { value in
                settle(pull.ended(by: Double(value.predictedEndTranslation.width / Duet.drawerWidth)))
            }
    }

    /// All the way open or shut; nil: this pull was already settled.
    private func settle(_ opens: Bool?) {
        guard let opens else { return }
        if opens { drawer.open() } else { drawer.close() }
    }
}

/// The conversation slides aside, a little smaller, with round corners: out of
/// focus and dimmed, so no word is left to be cut by its edge.
private struct DuetSlide: ViewModifier, Animatable {
    @Environment(\.themePalette) private var palette
    var progress: CGFloat
    let insets: EdgeInsets
    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func body(content: Content) -> some View {
        let away = duetSpan(progress, 0, 0.35)
        // the conversation is laid out over the whole screen, its ground and its
        // dim inside the safe area: one outline, turned around one point
        let slab = DuetSlab(radius: 55 * min(1, progress * 5), insets: EdgeInsets(), bleed: progress > 0 ? 0 : 200)
        content
            .blur(radius: 14 * away)
            .opacity(1 - 0.2 * Double(away))
            .clipShape(slab)
            // a move the layout does not see: the message bar keeps its place at the bottom
            .modifier(DuetAside(progress: progress, insets: insets).ignoredByLayout())
    }
}

/// What stands behind the sliding conversation (its ground and shadow) and
/// over it (the dim and the slab's edge), moved exactly as it is. Siblings of
/// the conversation, not layers on it.
private struct DuetSlideLayer: View, Animatable {
    @Environment(\.themePalette) private var palette
    var progress: CGFloat
    let insets: EdgeInsets
    let front: Bool
    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        let slab = DuetSlab(radius: 55 * min(1, progress * 5), insets: insets, bleed: progress > 0 ? 0 : 200)
        ZStack {
            if front {
                slab.fill(Color.black.opacity((palette.isDark ? 0.2 : 0.05) * Double(progress)))
                slab.stroke(palette.textPrimary.color.opacity(0.12 * Double(min(1, progress * 3))), lineWidth: 0.7)
            } else {
                slab.fill(palette.bg.color)
                    .shadow(color: .black.opacity(0.28 * Double(progress)), radius: 26, x: -8)
                    .opacity(progress > 0 ? 1 : 0)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .modifier(DuetAside(progress: progress).ignoredByLayout())
    }
}

private struct DuetAside: GeometryEffect {
    var progress: CGFloat
    /// The safe area a view laid out over the whole screen stands around: it
    /// turns around the middle of that area, as the views laid out in it do.
    var insets = EdgeInsets()
    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        let scale = 1 - 0.05 * progress
        let middle = CGPoint(x: (size.width + insets.leading - insets.trailing) / 2, y: (size.height + insets.top - insets.bottom) / 2)
        return ProjectionTransform(CGAffineTransform(
            a: scale, b: 0, c: 0, d: scale,
            tx: middle.x * (1 - scale) + Duet.drawerWidth * progress, ty: middle.y * (1 - scale)))
    }
}

/// The screen's own outline around a view laid out in the safe area.
private struct DuetSlab: Shape {
    var radius: CGFloat
    var insets: EdgeInsets
    var bleed: CGFloat

    func path(in rect: CGRect) -> Path {
        let screen = CGRect(x: rect.minX - insets.leading - bleed, y: rect.minY - insets.top - bleed,
                            width: rect.width + insets.leading + insets.trailing + 2 * bleed,
                            height: rect.height + insets.top + insets.bottom + 2 * bleed)
        return Path(roundedRect: screen, cornerRadius: radius, style: .continuous)
    }
}

/// The drawer is uncovered from its edge; its names dissolve where the
/// conversation still stands.
private struct DuetDrawerReveal: ViewModifier, Animatable {
    var progress: CGFloat
    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func body(content: Content) -> some View {
        content
            .offset(x: -24 * (1 - progress))
            .opacity(0.5 + 0.5 * Double(duetSpan(progress, 0, 0.4)))
            .mask(alignment: .leading) {
                HStack(spacing: 0) {
                    Color.black.frame(width: max(0, Duet.drawerWidth * progress - 90 * (1 - progress)))
                    LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing).frame(width: 90 * (1 - progress))
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .ignoresSafeArea()
            }
    }
}

/// The Primary Bot's conversation as the first screen; before the fleet is
/// read, its header and where the connection stands.
struct DuetConversation: View {
    @Environment(\.themePalette) private var palette
    @EnvironmentObject private var session: Session
    let primary: DuetPrimary
    let home: DuetHome

    var body: some View {
        if case let .ready(bot) = primary {
            ChatView(chat: session.conversationOrRestored(.bot(bot)))
                .id(bot.id)
                .environment(\.duetHome, home)
                .onAppear { session.landOnBot(session.conversationOrRestored(.bot(bot))) }
        } else {
            VStack(spacing: 0) {
                DuetHeader(home: home, bot: primary.bot)
                Spacer()
                StatusBanner()
                if case .waiting = primary, session.status == .live || session.status == .connecting { ProgressView().tint(palette.textSecondary.color) }
                Spacer()
            }
            .frame(maxWidth: .infinity)
            .background(palette.bg.color.ignoresSafeArea())
        }
    }
}

/// Duet's first screen in a hosting controller of its own.
///
/// Drawn inside the home's tree, the conversation had every level of the home
/// and of this shell between the window and one of its rows, and its first
/// frame was laid out inside the first reading the navigation stack makes of
/// its root: 13 nested updates more than a conversation pushed on that stack
/// (#5159). A hosting controller lays its content out from its own view, as a
/// pushed screen does, so a row stands no deeper here than there.
///
/// The environment does not cross a hosting controller. The caller sets the
/// objects on `content`; the skin, the language and the scene's phase are
/// read where this stands and set again inside.
struct DuetDetached<Content: View>: UIViewControllerRepresentable {
    let content: Content

    func makeUIViewController(context: Context) -> UIHostingController<DuetDetachedRoot<Content>> {
        let host = UIHostingController(rootView: DuetDetachedRoot(content: content, outside: context.environment))
        host.view.backgroundColor = .clear
        return host
    }

    func updateUIViewController(_ host: UIHostingController<DuetDetachedRoot<Content>>, context: Context) {
        host.rootView = DuetDetachedRoot(content: content, outside: context.environment)
    }

    /// The place it is given, whole: its content is never measured from the
    /// tree around it.
    func sizeThatFits(_ proposal: ProposedViewSize, uiViewController: UIHostingController<DuetDetachedRoot<Content>>, context: Context) -> CGSize? {
        proposal.replacingUnspecifiedDimensions()
    }
}

struct DuetDetachedRoot<Content: View>: View {
    let content: Content
    let outside: EnvironmentValues

    var body: some View {
        content
            .themeCarried(from: outside)
            .environment(\.locale, outside.locale)
            .environment(\.scenePhase, outside.scenePhase)
            .environment(\.sidebarShowsThreads, outside.sidebarShowsThreads)
            .duetReport("conversation")
    }
}
