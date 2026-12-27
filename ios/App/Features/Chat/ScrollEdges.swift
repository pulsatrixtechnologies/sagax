// Where scrolling content meets what floats over it: under a floating
// header, above the message bar, and at the side of a strip or a table that
// goes on past the bubble. One rule for the three (ChatEdgeFade.tsx, #5137):
// content is gone before it reaches a control, never cut in the middle of a
// word nor readable around a button.
import CompanionCore
import SwiftUI

/// The page's own ground (its texture included) laid over the content that
/// scrolls at `edge`: opaque for `solid` points from the safe area's edge,
/// then fading out over `tail`. At the top it also covers the status bar.
/// It never takes a touch.
struct ScrollEdgeGround: View {
    @Environment(\.themePalette) var themePalette
    var edge: VerticalEdge = .top
    let solid: CGFloat
    let tail: CGFloat

    var body: some View {
        Color.clear
            .frame(height: solid + tail)
            .frame(maxWidth: .infinity)
            .background {
                ground.ignoresSafeArea(edges: edge == .top ? .top : [])
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private var ground: some View {
        if Theme.palette.texture == .none {
            bands(Theme.bg)
        } else {
            Theme.bg
                .skinTexture(Theme.palette.texture, ink: Theme.palette.textPrimary.uiColor)
                .mask { bands(.black) }
        }
    }

    private func bands(_ color: Color) -> some View {
        VStack(spacing: 0) {
            if edge == .top { color }
            LinearGradient(
                stops: Self.stops.map { .init(color: color.opacity($0.opacity), location: $0.location) },
                startPoint: edge == .top ? .top : .bottom, endPoint: edge == .top ? .bottom : .top
            )
            .frame(height: tail)
            if edge == .bottom { color }
        }
    }

    /// An eased fade: a straight ramp reads as a visible line where it ends.
    private static let stops: [(location: CGFloat, opacity: Double)] = [
        (0, 1), (0.25, 0.86), (0.5, 0.5), (0.75, 0.14), (1, 0),
    ]
}

/// A horizontal scroll that shows it goes on: the content fades out at a side
/// that hides more of it and, with `hint`, a small chevron points there. At
/// rest on content that fits, it draws nothing more than a plain scroll.
struct OverflowScroll<Content: View>: View {
    @Environment(\.themePalette) var themePalette
    /// The chevron over the trailing side, for content whose cut can fall
    /// between two columns, where a fade alone has nothing to fade.
    var hint = false
    @ViewBuilder let content: () -> Content

    struct Hidden: Equatable {
        var leading = false
        var trailing = false
    }

    @State private var hidden = Hidden()
    @State private var width: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private static var space: String { "overflow-scroll" }
    /// Shorter at the start: there, only what was already read is hidden.
    private static var leadingFade: CGFloat { 12 }
    private static var trailingFade: CGFloat { 28 }

    var body: some View {
        let width = width
        ScrollView(.horizontal, showsIndicators: false) {
            content()
                // two flags, never the offset: a scroll redraws nothing
                // until one of its ends is reached
                .onGeometryChange(for: Hidden.self) { proxy in
                    let frame = proxy.frame(in: .named(Self.space))
                    return Hidden(leading: frame.minX < -2, trailing: width > 0 && frame.maxX > width + 2)
                } action: { next in
                    withAnimation(Motion.animation(.easeOut(duration: 0.15), reduce: reduceMotion)) { hidden = next }
                }
        }
        .coordinateSpace(name: Self.space)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { self.width = $0 }
        .mask {
            HStack(spacing: 0) {
                LinearGradient(colors: [.black.opacity(hidden.leading ? 0 : 1), .black], startPoint: .leading, endPoint: .trailing)
                    .frame(width: Self.leadingFade)
                Rectangle()
                LinearGradient(colors: [.black, .black.opacity(hidden.trailing ? 0 : 1)], startPoint: .leading, endPoint: .trailing)
                    .frame(width: Self.trailingFade)
            }
        }
        .overlay(alignment: .topTrailing) {
            if hint, hidden.trailing {
                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.textSecondary)
                    .frame(width: 22, height: 22)
                    .background(Theme.cardRaised, in: Circle())
                    .overlay(Circle().strokeBorder(Theme.hairline.opacity(0.5), lineWidth: 0.5))
                    .padding(.top, 4)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                    .transition(.opacity)
            }
        }
    }
}
