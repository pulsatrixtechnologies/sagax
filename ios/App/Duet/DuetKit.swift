// The parts of the Duet layout (#9616): its face, its glass, its buttons.
// They read the palette from the environment, never from `Theme`: the page
// that asks for a Primary Bot is drawn in Duet while the app under it still
// wears the look the person has.
import CompanionCore
import CoreText
import SwiftUI
import UIKit

/// Schibsted Grotesk Variable (Desktop/Fonts, OFL-1.1), registered through
/// `UIAppFonts`. Each weight is the `wght` axis set on a descriptor.
enum DuetFont {
    private static var cache: [String: Font] = [:]
    private static let available = UIFont(name: "SchibstedGrotesk-Regular", size: 12) != nil

    static func font(_ size: CGFloat, _ weight: Font.Weight = .regular, scale: Double = 1) -> Font {
        let points = (size * CGFloat(scale) * 2).rounded() / 2
        guard available else { return .system(size: points, weight: weight) }
        let value: Double = switch weight {
        case .medium: 500
        case .semibold: 600
        case .bold, .heavy, .black: 700
        default: 400
        }
        let key = "\(points)-\(value)"
        if let hit = cache[key] { return hit }
        let variation = UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String)
        let descriptor = UIFontDescriptor(fontAttributes: [
            .name: "SchibstedGrotesk-Regular",
            variation: [0x7767_6874 as NSNumber: value as NSNumber],
        ])
        let font = Font(UIFont(descriptor: descriptor, size: points) as CTFont)
        cache[key] = font
        return font
    }

    /// How much the person's text size enlarges the layout. Bounded: past the
    /// largest ordinary sizes the layout's one-line rows would stop holding a name.
    static func scale(_ size: DynamicTypeSize) -> Double {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
        let value = Double(UIFontMetrics(forTextStyle: .body).scaledValue(for: 100, compatibleWith: traits)) / 100
        return min(1.6, max(0.85, value))
    }
}

extension SkinPalette {
    func duetFont(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { DuetFont.font(size, weight, scale: textScale) }

    /// Duet's palette for an appearance, whatever the app wears now.
    static func duet(_ scheme: ColorScheme, _ size: DynamicTypeSize) -> SkinPalette {
        var palette = scheme == .dark ? duetDark : duetLight
        palette.textScale = DuetFont.scale(size)
        return palette
    }
}

/// The layout's measures, in points on a 402 pt wide screen.
enum Duet {
    static let edge: CGFloat = 16
    static let menuButton: CGFloat = 48
    /// The round the Primary Bot stands in.
    static let round: CGFloat = 64
    /// From the safe area to the header's row, and the row itself.
    static let headerTop: CGFloat = 2
    /// The room the header takes from the conversation at rest.
    static let headerHeight: CGFloat = 70
    static let drawerWidth: CGFloat = 326
}

// MARK: - Glass

private struct DuetGlass<S: InsettableShape>: ViewModifier {
    @Environment(\.themePalette) private var palette
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    let shape: S

    func body(content: Content) -> some View {
        let dark = palette.isDark
        Group {
            if reduceTransparency {
                content.background(palette.glassFill.color, in: shape)
            } else {
                content.modifier(GlassSurface(shape: shape, interactive: false, tint: dark ? Color(hex: 0x2B2B2B, opacity: 0.62) : Color(hex: 0xFFFFFF, opacity: 0.55)))
            }
        }
        .overlay {
            shape.strokeBorder(
                LinearGradient(
                    colors: dark
                        ? [Color.white.opacity(0.20), Color.white.opacity(0.05), Color.white.opacity(0.13)]
                        : [Color.black.opacity(0.07), Color.black.opacity(0.10), Color.black.opacity(0.16)],
                    startPoint: .top, endPoint: .bottom
                ),
                lineWidth: 0.6
            )
            .allowsHitTesting(false)
        }
    }
}

extension View {
    /// The app's one glass, with the layout's fine rim.
    func duetGlass<S: InsettableShape>(_ shape: S) -> some View { modifier(DuetGlass(shape: shape)) }
}

// MARK: - Buttons

struct DuetPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.snappy(duration: 0.16), value: configuration.isPressed)
    }
}

/// A capsule that names its action: filled for the main one, outlined for the others.
struct DuetButton: View {
    @Environment(\.themePalette) private var palette
    let title: Text
    var filled = false
    var height: CGFloat = 44
    var wide = true
    var busy = false
    let action: () -> Void

    var body: some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            ZStack {
                title.lineLimit(1).minimumScaleFactor(0.75).opacity(busy ? 0 : 1)
                if busy { ProgressView().tint((filled ? palette.primaryInk : palette.textPrimary).color) }
            }
            .font(palette.duetFont(15, .semibold))
            .foregroundStyle((filled ? palette.primaryInk : palette.textPrimary).color)
            .padding(.horizontal, 18)
            .frame(maxWidth: wide ? .infinity : nil)
            .frame(minHeight: height)
            .background { if filled { Capsule().fill(palette.primaryFill.color) } }
            .overlay { if !filled { Capsule().strokeBorder(palette.hairline.color, lineWidth: 1) } }
            .contentShape(Capsule())
        }
        .buttonStyle(DuetPress())
        .disabled(busy)
    }
}

/// Three lines, the last one short: the drawer.
struct DuetMenuGlyph: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 5.2) {
            ForEach(0..<3, id: \.self) { line in
                Capsule().frame(width: line == 2 ? 11 : 18.5, height: 1.7)
            }
        }
        .frame(width: 19, alignment: .leading)
        .accessibilityHidden(true)
    }
}

/// 0 before `from`, 1 after `to`, straight between.
func duetSpan(_ value: CGFloat, _ from: CGFloat, _ to: CGFloat) -> CGFloat { min(1, max(0, (value - from) / (to - from))) }

/// The way from `a` to `b` at `t`.
func duetMix(_ a: CGFloat, _ b: CGFloat, _ t: CGFloat) -> CGFloat { a + (b - a) * t }

/// Hands every step of an animated progress to `content`, so what is drawn
/// follows the progress itself, never a blend of its two ends.
struct DuetProgress<Content: View>: View, Animatable {
    var progress: CGFloat
    @ViewBuilder let content: (CGFloat) -> Content
    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }
    var body: some View { content(progress) }
}

/// Waits for the screen to keep its pace again, so a passage is not spent
/// while the page under it is still being drawn.
@MainActor
final class DuetCalm: NSObject {
    private static var waiting: Set<DuetCalm> = []
    private let then: () -> Void
    private let limit = CACurrentMediaTime() + 1.2
    private var link: CADisplayLink?
    private var last: CFTimeInterval?
    private var steady = 0

    private init(_ then: @escaping () -> Void) { self.then = then }

    static func wait(_ then: @escaping () -> Void) {
        let wait = DuetCalm(then)
        waiting.insert(wait)
        // after this change of the page is on its way to the screen
        DispatchQueue.main.async {
            let link = CADisplayLink(target: wait, selector: #selector(tick))
            wait.link = link
            link.add(to: .main, forMode: .common)
        }
    }

    @objc private func tick() {
        let now = CACurrentMediaTime()
        steady = last.map { now - $0 < 0.034 } == true ? steady + 1 : 0
        last = now
        guard steady >= 4 || now > limit else { return }
        link?.invalidate()
        Self.waiting.remove(self)
        then()
    }
}
