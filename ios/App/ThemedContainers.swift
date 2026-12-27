// The skin on what SwiftUI draws by itself, once for the whole app.
//
// `ThemeRoot` publishes the skin in the environment, but the system paints a
// good part of a screen without asking it: the white ground of a sheet and
// of the navigation stack in it, the grey ground of a Form or a List, San
// Francisco on every text style, the system's switch, the grey of a
// section's header and footer. Each screen had to repaint them one by one,
// and those that forgot came out half themed (#10146).
//
// So `Section` and the text styles (`.body`, `.footnote`, `.system(size:)`)
// stand here under the system's names, and a sheet, a cover, a list and a
// form have one dressed version each:
// - `themedSheet` and `themedFullScreenCover` take the skin's ground, face,
//   switch and light or dark;
// - a section's header and footer read in the skin's quiet ink;
// - a text style is set in the skin's face, at the same Dynamic Type size.
// A screen that sets its own ground, font or style still wins: the values
// here are the outermost ones. `ThemedList` and `ThemedForm` are in
// SettingsComponents.swift; `ThemeCoverageTests` refuses the bare versions.
import CompanionCore
import SwiftUI

// MARK: - Presentations

/// What every sheet and cover wears.
private struct ThemedPresentation: ViewModifier {
    @Environment(\.themePalette) var themePalette

    func body(content: Content) -> some View {
        let ground = Theme.bg
        return Group {
            if #available(iOS 16.4, *) {
                content.presentationBackground(ground)
            } else {
                content.background(ground.ignoresSafeArea())
            }
        }
        .themedDefaults()
        // The presentation's own light or dark. Without one, a screen pushed
        // in a cover that asks for dark (the bot's computer) left the status
        // bar white on every light page after it. Beside the content, not
        // around it: a page's own choice still comes first.
        .overlay {
            Color.clear
                .allowsHitTesting(false)
                .accessibilityHidden(true)
                .preferredColorScheme(themePalette.isDark ? .dark : .light)
        }
    }
}

extension View {
    fileprivate func themedPresentation() -> some View { modifier(ThemedPresentation()) }

    /// The defaults SwiftUI does not carry into a presentation, or draws in
    /// the system's look: the ground of lists and text editors, the face of
    /// a text with no font of its own, the switch. Not the ink: an inherited
    /// foreground style takes the accent off every button, "Done" included.
    /// Applied by `ThemeRoot` and by every presentation.
    func themedDefaults() -> some View {
        scrollContentBackground(.hidden)
            .font(.body)
            .toggleStyle(ThemedToggleStyle())
    }

    /// The app's sheet. `ThemeCoverageTests` refuses the bare `.sheet`.
    func themedSheet<Content: View>(isPresented: Binding<Bool>, onDismiss: (() -> Void)? = nil, @ViewBuilder content: @escaping () -> Content) -> some View {
        sheet(isPresented: isPresented, onDismiss: onDismiss) { content().themedPresentation() }
    }

    func themedSheet<Item: Identifiable, Content: View>(item: Binding<Item?>, onDismiss: (() -> Void)? = nil, @ViewBuilder content: @escaping (Item) -> Content) -> some View {
        sheet(item: item, onDismiss: onDismiss) { value in content(value).themedPresentation() }
    }

    /// The app's full-screen cover, dressed the same way.
    func themedFullScreenCover<Content: View>(isPresented: Binding<Bool>, onDismiss: (() -> Void)? = nil, @ViewBuilder content: @escaping () -> Content) -> some View {
        fullScreenCover(isPresented: isPresented, onDismiss: onDismiss) { content().themedPresentation() }
    }

    func themedFullScreenCover<Item: Identifiable, Content: View>(item: Binding<Item?>, onDismiss: (() -> Void)? = nil, @ViewBuilder content: @escaping (Item) -> Content) -> some View {
        fullScreenCover(item: item, onDismiss: onDismiss) { value in content(value).themedPresentation() }
    }
}

// MARK: - Sections

/// The system's section with its header and footer in the skin's quiet ink
/// and face. `ThemedListChrome` gives a list the skin's full ink, which the
/// header and the footer took too.
struct Section<Header: View, Content: View, Footer: View>: View {
    @Environment(\.themePalette) var themePalette
    private let header: Header
    private let content: Content
    private let footer: Footer

    init(@ViewBuilder content: () -> Content, @ViewBuilder header: () -> Header, @ViewBuilder footer: () -> Footer) {
        self.header = header()
        self.content = content()
        self.footer = footer()
    }

    /// A section without a header or a footer stays one: a styled empty view
    /// would still take the header's room.
    @ViewBuilder var body: some View {
        if Header.self == EmptyView.self, Footer.self == EmptyView.self {
            SwiftUI.Section { content }
        } else if Header.self == EmptyView.self {
            SwiftUI.Section { content } footer: { quiet(footer) }
        } else if Footer.self == EmptyView.self {
            SwiftUI.Section { content } header: { quiet(header) }
        } else {
            SwiftUI.Section { content } header: { quiet(header) } footer: { quiet(footer) }
        }
    }

    private func quiet(_ words: some View) -> some View {
        words.font(.footnote).foregroundStyle(Theme.textSecondary)
    }
}

extension Section where Header == EmptyView {
    init(@ViewBuilder content: () -> Content, @ViewBuilder footer: () -> Footer) {
        self.init(content: content, header: { EmptyView() }, footer: footer)
    }
}

extension Section where Footer == EmptyView {
    init(@ViewBuilder content: () -> Content, @ViewBuilder header: () -> Header) {
        self.init(content: content, header: header, footer: { EmptyView() })
    }

    init(header: Header, @ViewBuilder content: () -> Content) {
        self.init(content: content, header: { header }, footer: { EmptyView() })
    }
}

extension Section where Header == EmptyView, Footer == EmptyView {
    init(@ViewBuilder content: () -> Content) {
        self.init(content: content, header: { EmptyView() }, footer: { EmptyView() })
    }
}

extension Section where Header == Text, Footer == EmptyView {
    init(_ title: LocalizedStringKey, @ViewBuilder content: () -> Content) {
        self.init(content: content, header: { Text(title) }, footer: { EmptyView() })
    }

    @_disfavoredOverload
    init(_ title: some StringProtocol, @ViewBuilder content: () -> Content) {
        self.init(content: content, header: { Text(title) }, footer: { EmptyView() })
    }
}

// MARK: - Text styles

extension Font {
    // The system's text styles in the skin's face (`Theme.textStyle`).
    static var largeTitle: Font { Theme.textStyle(.largeTitle, 34) }
    static var title: Font { Theme.textStyle(.title, 28) }
    static var title2: Font { Theme.textStyle(.title2, 22) }
    static var title3: Font { Theme.textStyle(.title3, 20) }
    static var headline: Font { Theme.textStyle(.headline, 17, .semibold) }
    static var body: Font { Theme.textStyle(.body, 17) }
    static var callout: Font { Theme.textStyle(.callout, 16) }
    static var subheadline: Font { Theme.textStyle(.subheadline, 15) }
    static var footnote: Font { Theme.textStyle(.footnote, 13) }
    static var caption: Font { Theme.textStyle(.caption, 12) }
    static var caption2: Font { Theme.textStyle(.caption2, 11) }

    /// A fixed size in the skin's face. A call that names its `design`
    /// still gets the system's.
    static func system(size: CGFloat, weight: Font.Weight? = nil, design: Font.Design? = nil) -> Font {
        if let design { return .systemFace(size: size, weight: weight, design: design) }
        return Theme.fixedStyle(size, weight ?? .regular)
    }
}

extension Theme {
    /// A system text style in the skin's face: Geist, New York for the serif
    /// choice, Verdana on Hibou 98. `size` is the style's size at the default
    /// Dynamic Type setting; the text still grows with the person's.
    static func textStyle(_ style: SwiftUI.Font.TextStyle, _ size: CGFloat, _ weight: SwiftUI.Font.Weight? = nil) -> SwiftUI.Font {
        let face: SwiftUI.Font
        switch ThemeRuntime.typeface {
        case .serif: return .system(style, design: .serif)
        // Duet's face is set by its own screens (`DuetFont`); what the system
        // draws by itself keeps the system's face there, at its full text size.
        case .duet, .native: face = .system(style)
        case .retro: face = .custom("Verdana", size: size * 0.9, relativeTo: style)
        case .system:
            guard DesktopFonts.available else { return .system(style) }
            face = .custom("Geist-Regular", size: size, relativeTo: style)
        }
        return weight.map(face.weight) ?? face
    }

    /// A fixed size in the skin's face. The weight is laid on the font, not
    /// drawn into it (`Theme.font`), so an SF Symbol keeps it too.
    static func fixedStyle(_ size: CGFloat, _ weight: SwiftUI.Font.Weight) -> SwiftUI.Font {
        switch ThemeRuntime.typeface {
        case .serif: return .system(size: size, weight: weight, design: .serif)
        case .duet, .native: return .system(size: size, weight: weight, design: .default)
        case .retro: return .custom("Verdana", fixedSize: size * 0.9).weight(weight)
        case .system:
            guard DesktopFonts.available else { return .system(size: size, weight: weight, design: .default) }
            return .custom("Geist-Regular", fixedSize: size).weight(weight)
        }
    }

    /// The skin's face for the UIKit parts the system draws (a navigation
    /// title, a segmented picker), growing with the person's text size.
    static func uiFont(_ size: CGFloat, _ weight: SwiftUI.Font.Weight, relativeTo style: UIFont.TextStyle) -> UIFont {
        let heavy = weight == .semibold || weight == .bold
        let system = UIFont.systemFont(ofSize: size, weight: weight == .bold ? .bold : weight == .semibold ? .semibold : .medium)
        let face: UIFont
        switch ThemeRuntime.typeface {
        case .serif: face = system.fontDescriptor.withDesign(.serif).map { UIFont(descriptor: $0, size: size) } ?? system
        case .retro: face = UIFont(name: heavy ? "Verdana-Bold" : "Verdana", size: size * 0.9) ?? system
        case .duet, .native: face = system
        case .system: face = DesktopFonts.available ? DesktopFonts.uiGeist(size, weight) : system
        }
        return UIFontMetrics(forTextStyle: style).scaledFont(for: face)
    }

    /// A bar or a notice that covers what scrolls behind it. The system's
    /// materials are white and grey: over a coloured ground they read as a
    /// foreign strip.
    static var chrome: Color { palette.bg.color }

    /// The chosen one of a row of pills. On a dark skin a raised card is one
    /// step from the row's own ground and marks nothing.
    static var selectedPill: Color { palette.isDark ? textPrimary.opacity(0.16) : cardRaised }

    /// A shadow measured on a dark skin: the same black smears a light page,
    /// so it keeps a third of its weight there.
    static func shadow(_ opacity: Double) -> Color { Color.black.opacity(palette.isDark ? opacity : opacity * 0.33) }
}

/// Under a page's floating bar: the ground itself down to `height` (the
/// status bar included), then a short fade, so a row never shows through the
/// title or the round controls. Place it at the safe area's top.
struct ThemedTopBand: View {
    @Environment(\.themePalette) var themePalette
    let height: CGFloat
    static let tail: CGFloat = 16

    var body: some View {
        VStack(spacing: 0) {
            Theme.chrome
                .frame(height: height)
                .background(Theme.chrome.ignoresSafeArea(edges: .top))
            LinearGradient(colors: [Theme.chrome, Theme.chrome.opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(height: Self.tail)
        }
        .frame(maxWidth: .infinity)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

extension View {
    /// Rows cut by what stands above and below them fade into the ground
    /// instead of being sliced.
    func themedEdgeFades(top: CGFloat, bottom: CGFloat) -> some View {
        overlay(alignment: .top) { ThemedEdgeFade(edge: .top).frame(height: top) }
            .overlay(alignment: .bottom) { ThemedEdgeFade(edge: .bottom).frame(height: bottom) }
    }

    /// A header over scrolling rows: they fade out just under its lower edge.
    func themedHeaderTail(_ height: CGFloat = 14) -> some View {
        overlay(alignment: .bottom) { ThemedEdgeFade(edge: .top).frame(height: height).offset(y: height) }
            .zIndex(1)
    }

    /// The shadow of a floating panel, cast by its ground alone: laid on the
    /// panel itself, every row and glyph in it cast one too.
    func floatingShadow(corner: CGFloat, _ opacity: Double, radius: CGFloat, y: CGFloat) -> some View {
        background {
            RoundedRectangle(cornerRadius: corner, style: .continuous)
                .fill(Theme.bg)
                .shadow(color: Theme.shadow(opacity), radius: radius, y: y)
        }
    }

    /// A short notice floating over the content, on the skin's card.
    func themedNotice<S: InsettableShape>(in shape: S) -> some View { modifier(ThemedNotice(shape: shape)) }
}

private struct ThemedEdgeFade: View {
    @Environment(\.themePalette) var themePalette
    let edge: UnitPoint

    var body: some View {
        LinearGradient(colors: [Theme.chrome, Theme.chrome.opacity(0)], startPoint: edge, endPoint: edge == .top ? .bottom : .top)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

private struct ThemedNotice<S: InsettableShape>: ViewModifier {
    @Environment(\.themePalette) var themePalette
    let shape: S

    func body(content: Content) -> some View {
        content
            .background(Theme.card, in: shape)
            .overlay(shape.strokeBorder(Theme.hairline, lineWidth: 0.5))
    }
}

// MARK: - Controls

/// The app's switch at the end of its label, for every toggle that names no
/// style of its own. `.labelsHidden()` does not reach a custom style: a
/// toggle that hides its label asks for `.switchOnly`.
struct ThemedToggleStyle: ToggleStyle {
    var showsLabel = true

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 12) {
            if showsLabel { configuration.label.frame(maxWidth: .infinity, alignment: .leading) }
            ParitySwitch(configuration: configuration)
        }
        // still a switch for VoiceOver, with its label and its value
        .accessibilityRepresentation {
            Toggle(isOn: configuration.$isOn) { configuration.label }.toggleStyle(.switch)
        }
    }
}

extension ToggleStyle where Self == ThemedToggleStyle {
    static var switchOnly: ThemedToggleStyle { ThemedToggleStyle(showsLabel: false) }
}

/// The filled call to action with the skin's own ink on the accent. The
/// system's writes white on any tint: unreadable on a light amber.
struct ThemedProminentButtonStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View { Filled(configuration: configuration) }

    private struct Filled: View {
        @Environment(\.themePalette) var themePalette
        @Environment(\.isEnabled) private var isEnabled
        let configuration: PrimitiveButtonStyleConfiguration

        var body: some View {
            Button(configuration)
                .buttonStyle(.borderedProminent)
                .foregroundStyle(isEnabled ? (Theme.keepsReference ? Color.white : Theme.accentInk) : Theme.textTertiary)
        }
    }
}

extension PrimitiveButtonStyle where Self == ThemedProminentButtonStyle {
    static var themedProminent: ThemedProminentButtonStyle { ThemedProminentButtonStyle() }
}

/// A field with a visible edge on the skin's own ground; the system's
/// `.roundedBorder` is pure white, or black.
struct ThemedFieldStyle: TextFieldStyle {
    // swiftlint:disable:next identifier_name
    func _body(configuration: TextField<Self._Label>) -> some View {
        configuration
            .foregroundStyle(Theme.textPrimary)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(Theme.bg, in: RoundedRectangle(cornerRadius: Theme.palette.bevelled ? 0 : 8, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Theme.palette.bevelled ? 0 : 8, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
    }
}

extension TextFieldStyle where Self == ThemedFieldStyle {
    static var themedBorder: ThemedFieldStyle { ThemedFieldStyle() }
}
