import CompanionCore
import SwiftUI

enum WatchCardTokens {
    static let canvas = Color.black
    static let ink = Color.white
    static let inkMuted = Color(SkinColor(0x8E8E93))
    private static let surfaceColor = SkinColor(0x222222)
    static let surface = Color(surfaceColor)

    static func choiceInk(_ palette: SkinPalette) -> Color {
        Color(palette.accentText.readable(on: surfaceColor, minimum: 5))
    }
    static let received = Color.white
    static let receivedInk = Color.black
    static let receivedMuted = Color(SkinColor(0x58585D))
    static let radius: CGFloat = 22
    static let compactSpace: CGFloat = 4
    static let smallSpace: CGFloat = 8
    static let space: CGFloat = 12
    static let inset: CGFloat = 16
    static let controlTarget: CGFloat = 44

    /// Plan sizes for this stack. Rounded, and tight on the giant title.
    static let title = Font.system(size: 34, weight: .bold, design: .rounded)
    static let body = Font.system(size: 17, weight: .semibold, design: .rounded)
    static let indicator = Font.system(size: 6)
    static let caption = Font.system(size: 13, weight: .medium, design: .rounded)

    static func palette(for bot: Bot) -> SkinPalette { palette(forAccent: bot.color) }

    static func palette(forAccent color: String?) -> SkinPalette {
        SkinID.black.palette.withBotAccent(
            color.flatMap(MausColors.hex(for:)).flatMap(SkinColor.init(css:)),
            panel: SkinColor(0x000000)
        )
    }
}

extension Color {
    init(_ value: SkinColor) {
        self.init(.sRGB, red: value.red, green: value.green, blue: value.blue, opacity: value.alpha)
    }
}

struct WatchCardControlStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    let fill: Color
    var ink = WatchCardTokens.ink

    func makeBody(configuration: Configuration) -> some View {
        // Cap the radius so multiline choices keep their inset at every height.
        let shape = RoundedRectangle(cornerRadius: WatchCardTokens.radius, style: .circular)
        return configuration.label
            .font(WatchCardTokens.caption)
            .foregroundStyle(ink)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, WatchCardTokens.space)
            .padding(.vertical, WatchCardTokens.smallSpace)
            .frame(maxWidth: .infinity, minHeight: WatchCardTokens.controlTarget)
            .background(fill.opacity(configuration.isPressed ? 0.75 : 1), in: shape)
            .contentShape(shape)
            .opacity(isEnabled ? 1 : 0.5)
    }
}
