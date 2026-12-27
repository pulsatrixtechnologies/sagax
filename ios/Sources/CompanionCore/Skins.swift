// The phone's skins: every desktop skin (`src/lib/skins.ts`, the
// `[data-skin=…]` blocks of `src/styles.css`) plus the phone's own two
// references, Black (the visual-parity default) and Dim.
//
// This file holds only data and arithmetic: the desktop's tokens as hex, the
// mapping from those tokens to the phone's tokens, the choice of skin for a
// device appearance, and the WCAG contrast maths the tests run over every
// skin. The app turns a `SkinPalette` into SwiftUI colours (App/Theme.swift);
// the widgets and the share extension do the same from the app group
// (AppShared/SharedTheme.swift).
import Foundation

// MARK: - Colour

/// An sRGB colour: a 24-bit hex and an alpha.
public struct SkinColor: Equatable, Hashable, Sendable {
    public var hex: UInt32
    public var alpha: Double

    public init(_ hex: UInt32, alpha: Double = 1) {
        self.hex = hex
        self.alpha = alpha
    }

    public var red: Double { Double((hex >> 16) & 0xFF) / 255 }
    public var green: Double { Double((hex >> 8) & 0xFF) / 255 }
    public var blue: Double { Double(hex & 0xFF) / 255 }

    public func opacity(_ value: Double) -> SkinColor { SkinColor(hex, alpha: alpha * value) }

    /// This colour drawn over an opaque `ground`.
    public func over(_ ground: SkinColor) -> SkinColor {
        let a = alpha
        func mix(_ top: Double, _ bottom: Double) -> UInt32 {
            UInt32((top * a + bottom * (1 - a)) * 255 + 0.5)
        }
        return SkinColor(mix(red, ground.red) << 16 | mix(green, ground.green) << 8 | mix(blue, ground.blue))
    }

    /// WCAG 2.x relative luminance (alpha ignored: composite first).
    public var luminance: Double {
        func channel(_ c: Double) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
    }

    /// WCAG contrast ratio of `self` drawn on `ground` (alpha composited).
    public func contrast(on ground: SkinColor) -> Double {
        let base = ground.alpha < 1 ? ground.over(SkinColor(0x000000)) : ground
        let a = over(base).luminance
        let b = base.luminance
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }

    /// This colour, deepened (on a light ground) or lifted (on a dark one)
    /// just enough to read as text on `ground`: a bot colour such as cyan or
    /// yellow keeps its hue on a light skin and still clears `minimum`.
    public func readable(on ground: SkinColor, minimum: Double = 4.5) -> SkinColor {
        guard contrast(on: ground) < minimum else { return self }
        let target = ground.luminance > 0.4 ? SkinColor(0x000000) : SkinColor(0xFFFFFF)
        var step = 0.05
        while step <= 1 {
            let mixed = target.opacity(step).over(SkinColor(hex))
            if mixed.contrast(on: ground) >= minimum { return mixed }
            step += 0.05
        }
        return target
    }

    /// `#RRGGBB` or `#RRGGBBAA`.
    public init?(css: String) {
        var text = css.trimmingCharacters(in: .whitespaces)
        guard text.hasPrefix("#") else { return nil }
        text.removeFirst()
        guard text.count == 6 || text.count == 8, let value = UInt32(text, radix: 16) else { return nil }
        if text.count == 6 { self.init(value) } else { self.init(value >> 8, alpha: Double(value & 0xFF) / 255) }
    }
}

// MARK: - Skins

/// Every skin the phone can wear. The desktop ids are the desktop's own
/// (`SKIN_IDS`), so a choice read from the computer maps one to one.
public enum SkinID: String, CaseIterable, Identifiable, Sendable, Codable {
    case black, dim
    case sagaxDark = "sagax-dark"
    case sagaxLight = "sagax-light"
    case pulsatrix
    case pulsatrixLight = "pulsatrix-light"
    case midnight, atelier, foundry, lagoon, graphite, linen, dusk, daylight, retro98
    /// Duet, the iPhone's own layout (shared/desktop-appearance.ts
    /// APPEARANCE_PHONE_SKIN_IDS): the computer stores it and wears its default.
    case duetDark = "duet-dark"
    case duetLight = "duet-light"
    /// The reference layout: the desktop's own ids for that theme
    /// (`src/lib/skins.ts`), so the computer's choice is worn here as it is.
    case grokDark = "reference-dark"
    case grokLight = "reference-light"

    public var id: String { rawValue }

    public var name: String {
        switch self {
        case .black: "Black"
        case .dim: "Dim"
        case .sagaxDark: "Sagax"
        case .sagaxLight: "Sagax Light"
        case .pulsatrix: "Pulsatrix Blue"
        case .pulsatrixLight: "Pulsatrix Blue Light"
        case .midnight: "Midnight"
        case .atelier: "Atelier"
        case .foundry: "Foundry"
        case .lagoon: "Lagoon"
        case .graphite: "Graphite"
        case .linen: "Linen"
        case .dusk: "Dusk"
        case .daylight: "Daylight"
        case .retro98: "Hibou 98"
        case .duetDark, .duetLight: "Duet"
        case .grokDark, .grokLight: "Sand"
        }
    }

    /// One line under the name in the picker (the desktop's taglines, and two
    /// for the phone's own skins). English: the app localizes it.
    public var tagline: String {
        switch self {
        case .black: String(localized: "The phone's own look. Near-black, quiet greys.")
        case .dim: String(localized: "The phone's own look, lifted to a softer grey.")
        case .sagaxDark: String(localized: "Warm charcoal lit in amber, the colours of the Pulsatrix website.")
        case .sagaxLight: String(localized: "Linen and ochre, the colours of the Pulsatrix website by day.")
        case .pulsatrix: String(localized: "Pulsatrix blue. Deep navy with a soft glow from the top.")
        case .pulsatrixLight: String(localized: "Pulsatrix blue on a bright ice ground, with the same soft glow from the top.")
        case .midnight: String(localized: "The original. Cool and dark.")
        case .atelier: String(localized: "Daylight on paper, warm and quiet.")
        case .foundry: String(localized: "Night shift. Dark, warm, lit in brass.")
        case .lagoon: String(localized: "Cool daylight. Porcelain and deep teal.")
        case .graphite: String(localized: "Quiet charcoal and softened steel blue.")
        case .linen: String(localized: "Clean daylight with a restrained navy accent.")
        case .dusk: String(localized: "Muted plum after dark, calm and low-key.")
        case .daylight: String(localized: "Midnight in reverse. Near-white, ink-black bubbles.")
        case .retro98: String(localized: "Bevelled grey windows on a teal desktop, straight out of the late 90s.")
        case .duetDark, .duetLight: String(localized: "One thread, with your Primary Bot.")
        case .grokDark, .grokLight: String(localized: "Quiet greys, and your messages in the bot's color.")
        }
    }

    /// A secret skin: listed only once this device (or the computer) unlocked it.
    public var secret: Bool { self == .retro98 }

    /// True for the phone's own references (not on the desktop).
    public var phoneOnly: Bool { self == .black || self == .dim }

    /// The Duet layout: one conversation with the Primary Bot, on the iPhone.
    public var isDuet: Bool { self == .duetDark || self == .duetLight }

    /// The reference layout: the ordinary home and conversation, dressed and
    /// placed as that app does (#9671). On the iPhone and on the iPad.
    public var isGrok: Bool { self == .grokDark || self == .grokLight }

    /// The skin a surface without the Duet layout wears for it (the iPad), the
    /// computer's own rule (`PHONE_SKINS`, src/lib/skin-families.ts).
    public var withoutDuet: SkinID { self == .duetDark ? .sagaxDark : self == .duetLight ? .sagaxLight : self }

    public var isDark: Bool { palette.isDark }

    public var palette: SkinPalette { SkinPalette.of(self) }

    /// The skins a picker lists on iOS: the public ones. Hibou 98 is a
    /// desktop-only easter egg, never listed here, even unlocked or worn.
    /// The legacy skins (Graphite, Linen, Dusk, Lagoon) are worn as a base
    /// skin and a colour now (SkinVariants.legacy), so they are not listed.
    public static func visible(retroUnlocked: Bool, active: SkinID? = nil) -> [SkinID] {
        allCases.filter { !$0.secret && !$0.isLegacy }
    }

    /// A skin no desktop variant lists any more (LEGACY_SKINS).
    public var isLegacy: Bool { SkinVariants.legacy[rawValue] != nil }
}

/// How the interface font is chosen (`omb-font`, `src/lib/fonts.ts`). The
/// phone bundles no Inter, Poppins or Geist: those read as the system face.
public enum SkinFontChoice: String, CaseIterable, Identifiable, Sendable {
    case skin, system, inter, poppins, serif
    public var id: String { rawValue }
}

/// The face a palette draws its text with.
public enum SkinTypeface: String, Sendable {
    /// SF Pro.
    case system
    /// New York.
    case serif
    /// Schibsted Grotesk, the face of the Duet layout.
    case duet
    /// The system's own face whatever the app bundles (the reference layout).
    case native
    /// The Hibou 98 fallback for MS Sans Serif / Tahoma (Verdana on iOS).
    case retro

    public static func resolve(skin: SkinID, font: SkinFontChoice) -> SkinTypeface {
        switch font {
        case .serif: return .serif
        case .system, .inter, .poppins: return skin == .retro98 ? .retro : .system
        case .skin: return skin.palette.typeface
        }
    }
}

// MARK: - The desktop's tokens

/// One `[data-skin]` block of `src/styles.css`, the tokens the phone uses.
public struct DesktopSkinTokens: Sendable {
    public var app, panel, raised, raisedHover, card, menu, inset, control, hairline: SkinColor
    public var ink, inkSecondary, inkTertiary: SkinColor
    public var accent, accentBorder, accentText, focus, accentInk: SkinColor
    public var bubbleUser, bubbleUserInk, bubbleBot: SkinColor
    public var success, danger, dangerInk, successInk, warning: SkinColor
    public var composer: SkinColor
    /// `--color-unread` (#182): the skin's accent in a chromatic skin,
    /// Pulsatrix blue in the grey ones, so the unread dot is never white.
    public var unread: SkinColor
    public var dark: Bool
}

// MARK: - The phone's tokens

/// Every colour the phone draws with, for one skin. `App/Theme.swift` reads
/// these through `Theme.*`; the names match the parity tokens there.
public struct SkinPalette: Equatable, Sendable {
    public var id: SkinID
    public var isDark: Bool
    public var typeface: SkinTypeface = .system
    /// Square corners and bevels (Hibou 98).
    public var bevelled = false
    /// The variant laid over the base skin (SkinVariants.swift); nil for the family's own look.
    public var tint: SkinTint? = nil
    public var depth: SkinDepth = .accent
    /// The texture over the ground of the chat and the list (none under Hibou 98).
    public var texture: SkinTexture = .none
    /// The accent's gradient stops where it is filled (duo-tones, moods); empty for a flat accent.
    public var accentGradient: [SkinColor] = []
    /// The open bot's colour as the accent (BotAccent.swift), nil for the skin's own.
    public var botAccent: BotAccentColors? = nil
    /// How much the person's text size enlarges the face (Duet only, 1 elsewhere).
    /// Part of the palette so a new size redraws every view, as a new skin does.
    public var textScale: Double = 1

    // surfaces
    public var bg, card, cardRaised, hairline, tabHairline: SkinColor
    public var glassFill, glassRimLight, glassRimDark: SkinColor
    public var chip, chipText, pill, pillBorder, menuGlass: SkinColor
    public var disabledCapsule, disabledCapsuleText: SkinColor
    /// The filled call to action ("Next", "Create", Send): white on Black.
    public var primaryFill, primaryInk: SkinColor
    /// Code, quoted output and sunken fields.
    public var inset: SkinColor
    /// The desktop surface behind everything (teal on Hibou 98, = bg elsewhere).
    public var desktop: SkinColor

    // text
    public var textPrimary, textSecondary, textSecondaryHome, textTertiary, textDisabled: SkinColor
    public var placeholder, chevron, iconGrey, addedText, showMore: SkinColor

    // accents and states
    public var accent, accentText, accentInk, unreadDot, caret, focus: SkinColor
    public var toggleOn, toggleOff, toggleKnob: SkinColor
    public var destructive, destructiveMenu: SkinColor
    public var danger, dangerInk, success, successInk, warning: SkinColor
    public var routineActive, routinePaused, selectionRing: SkinColor

    // chat
    public var bubbleAssistant, bubbleAssistantText, bubbleUser, bubbleUserText: SkinColor
    public var chatTimestamp, bulletDot, composerPlaceholder, composerMic: SkinColor
    /// The approval / question card ("Approval needed").
    public var attentionSurface, attentionBorder, attentionText, attentionSecondary: SkinColor

    public static func of(_ id: SkinID) -> SkinPalette {
        switch id {
        case .black: return black
        case .dim: return dim
        case .retro98: return retro98
        case .duetDark: return duetDark
        case .duetLight: return duetLight
        case .grokDark: return grokDark
        case .grokLight: return grokLight
        default: return derived(id, DesktopSkins.tokens(id)!)
        }
    }

    /// The parity reference: every value measured from the 21 screenshots.
    /// Black is the Grok look (2026-11-01): its bubbles stay Grok's neutral
    /// greys (`BubbleColors.keepsNeutralBubbles`), the person's a step
    /// lighter than the bot's, never the accent or the bot's colour.
    public static let black: SkinPalette = blackBase
    private static let blackBase = SkinPalette(
        id: .black, isDark: true,
        bg: SkinColor(0x141414), card: SkinColor(0x202020), cardRaised: SkinColor(0x2E2E30),
        hairline: SkinColor(0x313131), tabHairline: SkinColor(0x262626),
        glassFill: SkinColor(0x333333), glassRimLight: SkinColor(0x7A7A7A), glassRimDark: SkinColor(0x060606),
        chip: SkinColor(0x252527), chipText: SkinColor(0x9E9EA4), pill: SkinColor(0x2B2B2D), pillBorder: SkinColor(0x363537),
        menuGlass: SkinColor(0x3B3A3B),
        disabledCapsule: SkinColor(0x999999), disabledCapsuleText: SkinColor(0x2D2D2D),
        primaryFill: SkinColor(0xFFFFFF), primaryInk: SkinColor(0x000000),
        inset: SkinColor(0x191919), desktop: SkinColor(0x141414),
        textPrimary: SkinColor(0xFFFFFF), textSecondary: SkinColor(0x9C9BA1), textSecondaryHome: SkinColor(0x97969D),
        textTertiary: SkinColor(0x575659), textDisabled: SkinColor(0x5F5E62),
        placeholder: SkinColor(0x6B6A6C), chevron: SkinColor(0x6B6A6D), iconGrey: SkinColor(0x9B9BA1),
        addedText: SkinColor(0x818183), showMore: SkinColor(0x97959C),
        accent: SkinColor(0x2D6DE7), accentText: SkinColor(0x2F6CE7), accentInk: SkinColor(0xFFFFFF),
        unreadDot: SkinColor(0x2D6BE3), caret: SkinColor(0x4C69EA), focus: SkinColor(0x4C69EA),
        toggleOn: SkinColor(0x68CE67), toggleOff: SkinColor(0x39393D), toggleKnob: SkinColor(0xFFFFFF),
        destructive: SkinColor(0xF49A96), destructiveMenu: SkinColor(0xFF7876),
        danger: SkinColor(0xFF5667), dangerInk: SkinColor(0xFFFFFF), success: SkinColor(0x38D591), successInk: SkinColor(0x072114),
        warning: SkinColor(0xFF9800),
        routineActive: SkinColor(0x5DA16B), routinePaused: SkinColor(0xD65555), selectionRing: SkinColor(0x545356),
        bubbleAssistant: SkinColor(0x202020), bubbleAssistantText: SkinColor(0xFFFFFF),
        bubbleUser: SkinColor(0x2E2E30), bubbleUserText: SkinColor(0xFFFFFF),
        chatTimestamp: SkinColor(0x555557), bulletDot: SkinColor(0x5F5E61),
        composerPlaceholder: SkinColor(0x6B6B6E), composerMic: SkinColor(0xA3A2AA),
        attentionSurface: SkinColor(0x202020), attentionBorder: SkinColor(0x2D6DE7, alpha: 0.4),
        attentionText: SkinColor(0xFFFFFF), attentionSecondary: SkinColor(0x9C9BA1)
    )

    /// Black lifted one step: the same family on the iOS grouped greys.
    public static let dim: SkinPalette = {
        var p = blackBase
        p.id = .dim
        p.bg = SkinColor(0x1C1C1E)
        p.desktop = p.bg
        p.card = SkinColor(0x2C2C2E)
        p.cardRaised = SkinColor(0x3A3A3C)
        p.hairline = SkinColor(0x3A3A3C)
        p.tabHairline = SkinColor(0x303032)
        p.inset = SkinColor(0x232325)
        p.glassFill = SkinColor(0x3A3A3C)
        p.chip = SkinColor(0x323234)
        p.pill = SkinColor(0x333335)
        p.pillBorder = SkinColor(0x3E3D3F)
        p.menuGlass = SkinColor(0x444345)
        p.attentionSurface = SkinColor(0x2C2C2E)
        p.textTertiary = SkinColor(0x6E6D72)
        p.chatTimestamp = SkinColor(0x6A6A6E)
        p.textSecondary = SkinColor(0xA3A2A8)
        p.attentionSecondary = SkinColor(0xA3A2A8)
        // #2F6CE7 measures 2.9:1 on the lifted card; one step brighter clears 3:1
        p.accentText = SkinColor(0x4A85F2)
        return p.bubbled()
    }()

    /// Duet, dark: near-black page, warm greys, one clay accent.
    public static let duetDark: SkinPalette = {
        var p = blackBase
        p.id = .duetDark
        p.typeface = .duet
        p.bg = SkinColor(0x0B0B0B)
        p.desktop = p.bg
        p.card = SkinColor(0x232323)
        p.cardRaised = SkinColor(0x3C3C3C)
        p.hairline = SkinColor(0x3B3B3B)
        p.tabHairline = SkinColor(0x2A2A29)
        p.inset = SkinColor(0x252523)
        p.chip = SkinColor(0x2C2C2C)
        p.chipText = SkinColor(0xC2C0B6)
        p.pill = SkinColor(0x232323)
        p.pillBorder = SkinColor(0x3B3B3B)
        p.glassFill = SkinColor(0x262626)
        p.menuGlass = SkinColor(0x2B2B2A)
        p.primaryFill = SkinColor(0xF9F9F7)
        p.primaryInk = SkinColor(0x0B0B0B)
        p.textPrimary = SkinColor(0xF9F9F7)
        p.textSecondary = SkinColor(0xC2C0B6)
        p.textSecondaryHome = p.textSecondary
        p.textTertiary = SkinColor(0x8C8B85)
        p.textDisabled = SkinColor(0x6B6A66)
        p.placeholder = SkinColor(0x9C9A92)
        p.chevron = SkinColor(0x8C8B85)
        p.iconGrey = SkinColor(0xC2C0B6)
        p.accent = SkinColor(0xCC785C)
        p.accentText = SkinColor(0x7AA7EC)
        // the page's near-black: white on the clay is 3.3 to 1, under what a
        // filled button's words need (ThemeCoverageTests)
        p.accentInk = SkinColor(0x0B0B0B)
        p.unreadDot = SkinColor(0xC4694A)
        p.caret = p.textPrimary
        p.focus = p.textPrimary
        p.toggleOn = p.accent
        p.warning = SkinColor(0xD1A446)
        p.success = SkinColor(0x8EBC3F)
        p.bubbleAssistant = p.card
        p.bubbleAssistantText = p.textPrimary
        p.bubbleUser = SkinColor(0x4E2716)
        p.bubbleUserText = p.textPrimary
        p.chatTimestamp = SkinColor(0xB5B3AA)
        p.bulletDot = p.textPrimary
        p.composerPlaceholder = SkinColor(0x9C9A92)
        p.composerMic = p.textPrimary
        p.attentionSurface = SkinColor(0x20201E)
        p.attentionBorder = SkinColor(0x2E2E2C)
        p.attentionText = p.textPrimary
        p.attentionSecondary = p.textSecondary
        return p
    }()

    /// Duet, light: grey cards on off-white, the same clay.
    public static let duetLight: SkinPalette = {
        var p = duetDark
        p.id = .duetLight
        p.isDark = false
        p.bg = SkinColor(0xF9F9F7)
        p.desktop = p.bg
        p.card = SkinColor(0xEDEDEB)
        p.cardRaised = SkinColor(0xFFFFFF)
        p.hairline = SkinColor(0xCBCBC7)
        p.tabHairline = SkinColor(0xDCDCD8)
        p.inset = SkinColor(0xFBFBF9)
        p.chip = SkinColor(0xE4E4E1)
        p.chipText = SkinColor(0x55544F)
        p.pill = p.card
        p.pillBorder = SkinColor(0xCBCBC7)
        p.glassFill = SkinColor(0xFBFBF9)
        p.glassRimLight = SkinColor(0xFFFFFF)
        p.glassRimDark = SkinColor(0xDCDCD8)
        p.menuGlass = SkinColor(0xFBFBF9)
        p.primaryFill = SkinColor(0x0B0B0B)
        p.primaryInk = SkinColor(0xFFFFFF)
        p.textPrimary = SkinColor(0x0B0B0B)
        p.textSecondary = SkinColor(0x55544F)
        p.textSecondaryHome = p.textSecondary
        p.textTertiary = SkinColor(0x6B6A65)
        p.textDisabled = SkinColor(0x9A9993)
        p.placeholder = SkinColor(0x6B6A65)
        p.chevron = SkinColor(0x6B6A65)
        p.iconGrey = SkinColor(0x55544F)
        p.addedText = p.textSecondary
        p.showMore = p.textSecondary
        p.accentText = SkinColor(0x06438E)
        p.caret = p.textPrimary
        p.focus = p.textPrimary
        p.destructive = SkinColor(0xB3261E)
        p.destructiveMenu = SkinColor(0xB3261E)
        p.danger = SkinColor(0xB3261E)
        p.warning = SkinColor(0x8A5A00)
        p.success = SkinColor(0x3F6B14)
        p.successInk = SkinColor(0xFFFFFF)
        p.bubbleAssistant = p.card
        p.bubbleAssistantText = p.textPrimary
        p.chatTimestamp = SkinColor(0x6B6A65)
        p.bulletDot = p.textPrimary
        p.composerPlaceholder = SkinColor(0x6B6A65)
        p.composerMic = p.textPrimary
        p.attentionSurface = p.card
        p.attentionBorder = SkinColor(0xDCDCD8)
        p.attentionText = p.textPrimary
        p.attentionSecondary = p.textSecondary
        return p
    }()

    /// The reference layout, dark: Black's own measures (the same app, an
    /// earlier version) with what its current one changed: the cards and the
    /// bot's bubble one step darker, the round fills, and quiet text that
    /// still reads (4.5:1).
    public static let grokDark: SkinPalette = {
        var p = blackBase
        p.id = .grokDark
        p.typeface = .native
        p.card = SkinColor(0x1F1F1F)
        p.cardRaised = SkinColor(0x2D2D2F)
        p.hairline = SkinColor(0x313131)
        p.pill = SkinColor(0x444446)
        p.menuGlass = SkinColor(0x333335)
        p.textTertiary = SkinColor(0x8E8E93)
        p.chatTimestamp = SkinColor(0x8E8E93)
        p.placeholder = SkinColor(0x98989D)
        p.composerPlaceholder = SkinColor(0x98989D)
        p.composerMic = SkinColor(0xC7C7CC)
        p.accentText = SkinColor(0x7CB5FF)
        p.unreadDot = SkinColor(0x1884FC)
        p.bubbleAssistant = p.card
        // a room's own bubble; with one bot it is the bot's colour
        p.bubbleUser = SkinColor(0x3B3B3B)
        p.attentionSurface = p.card
        p.attentionBorder = p.hairline
        return p
    }()

    /// The reference layout, light: the desktop theme's greys
    /// (`src/styles/skins/reference.css`), read from that app itself.
    public static let grokLight: SkinPalette = {
        var p = grokDark
        p.id = .grokLight
        p.isDark = false
        p.bg = SkinColor(0xFCFCFC)
        p.desktop = p.bg
        p.card = SkinColor(0xEEEEEE)
        p.cardRaised = SkinColor(0xE4E4E4)
        p.hairline = SkinColor(0xD0D0D0)
        p.tabHairline = SkinColor(0xDCDCDC)
        p.inset = SkinColor(0xF4F4F4)
        p.chip = SkinColor(0xE6E6E6)
        p.chipText = SkinColor(0x55555A)
        p.pill = SkinColor(0xE6E6E6)
        p.pillBorder = SkinColor(0xD0D0D0)
        p.glassFill = SkinColor(0xF6F6F6)
        p.glassRimLight = SkinColor(0xFFFFFF)
        p.glassRimDark = SkinColor(0xD8D8D8)
        p.menuGlass = SkinColor(0xFAFAFA)
        p.disabledCapsule = SkinColor(0xD8D8D8)
        p.disabledCapsuleText = SkinColor(0x55555A)
        p.primaryFill = SkinColor(0x1C1C1C)
        p.primaryInk = SkinColor(0xFFFFFF)
        p.textPrimary = SkinColor(0x1C1C1C)
        p.textSecondary = SkinColor(0x5F5F64)
        p.textSecondaryHome = p.textSecondary
        p.textTertiary = SkinColor(0x66666B)
        p.textDisabled = SkinColor(0x9A9A9F)
        p.placeholder = SkinColor(0x66666B)
        p.chevron = SkinColor(0x808085)
        p.iconGrey = p.textSecondary
        p.addedText = p.textSecondary
        p.showMore = p.textSecondary
        p.accentText = SkinColor(0x0952AD)
        p.unreadDot = SkinColor(0x1680F3)
        p.destructive = SkinColor(0xAF2834)
        p.destructiveMenu = SkinColor(0xAF2834)
        p.danger = SkinColor(0xAF2834)
        p.success = SkinColor(0x1A6943)
        p.successInk = SkinColor(0xFFFFFF)
        p.warning = SkinColor(0x825400)
        p.selectionRing = SkinColor(0x9A9A9F)
        p.bubbleAssistant = p.card
        p.bubbleAssistantText = p.textPrimary
        p.bubbleUser = SkinColor(0x1C1C1C)
        p.bubbleUserText = SkinColor(0xFFFFFF)
        p.chatTimestamp = SkinColor(0x66666B)
        p.bulletDot = SkinColor(0x808085)
        p.composerPlaceholder = SkinColor(0x66666B)
        p.composerMic = SkinColor(0x48484C)
        p.attentionSurface = p.card
        p.attentionBorder = p.hairline
        p.attentionText = p.textPrimary
        p.attentionSecondary = p.textSecondary
        return p
    }()

    /// Hibou 98: grey 3D faces, white sunken fields, navy selection, and
    /// the teal desktop behind the window (desktop `retro98.css`).
    public static let retro98: SkinPalette = {
        var p = derived(.retro98, DesktopSkins.tokens(.retro98)!)
        p.typeface = .retro
        p.bevelled = true
        p.bg = SkinColor(0xC0C0C0)
        p.desktop = SkinColor(0x008080)
        p.card = SkinColor(0xFFFFFF)
        p.cardRaised = SkinColor(0xDFDFDF)
        p.hairline = SkinColor(0x808080)
        p.tabHairline = SkinColor(0x808080)
        p.inset = SkinColor(0xFFFFFF)
        p.glassFill = SkinColor(0xC0C0C0)
        p.glassRimLight = SkinColor(0xFFFFFF)
        p.glassRimDark = SkinColor(0x0A0A0A)
        p.chip = SkinColor(0xC0C0C0)
        p.pill = SkinColor(0xC0C0C0)
        p.menuGlass = SkinColor(0xC0C0C0)
        p.primaryFill = SkinColor(0xC0C0C0)
        p.primaryInk = SkinColor(0x000000)
        p.attentionSurface = SkinColor(0xFFFFFF)
        p.attentionBorder = SkinColor(0x000080)
        p.toggleOn = SkinColor(0x000080)
        p.toggleOff = SkinColor(0x808080)
        p.textTertiary = SkinColor(0x3C3C3C)
        p.chatTimestamp = SkinColor(0x3C3C3C)
        return p.bubbled()
    }()

    /// A desktop skin on the phone: the desktop's tokens, placed on the
    /// phone's surfaces by role.
    public static func derived(_ id: SkinID, _ t: DesktopSkinTokens) -> SkinPalette {
        let quiet = t.inkTertiary
        return SkinPalette(
            id: id, isDark: t.dark,
            typeface: .system,
            bg: t.app, card: t.card, cardRaised: t.raised,
            hairline: t.hairline, tabHairline: t.hairline,
            glassFill: t.raised, glassRimLight: t.dark ? t.hairline.opacity(1) : t.hairline,
            glassRimDark: t.dark ? t.inset : t.hairline,
            chip: t.dark ? t.raised : t.inset, chipText: t.inkSecondary,
            pill: t.raised, pillBorder: t.hairline, menuGlass: t.dark ? t.raised : t.menu,
            disabledCapsule: t.control, disabledCapsuleText: t.inkSecondary,
            primaryFill: t.accent, primaryInk: t.accentInk,
            inset: t.inset, desktop: t.app,
            textPrimary: t.ink, textSecondary: t.inkSecondary, textSecondaryHome: t.inkSecondary,
            textTertiary: quiet, textDisabled: quiet.opacity(0.7),
            placeholder: quiet, chevron: quiet, iconGrey: t.inkSecondary,
            addedText: t.inkSecondary, showMore: t.inkSecondary,
            accent: t.accent, accentText: t.accentText, accentInk: t.accentInk,
            unreadDot: t.unread, caret: t.focus, focus: t.focus,
            toggleOn: t.accent, toggleOff: t.control, toggleKnob: SkinColor(0xFFFFFF),
            destructive: t.danger, destructiveMenu: t.danger,
            danger: t.danger, dangerInk: t.dangerInk, success: t.success, successInk: t.successInk,
            warning: t.warning,
            // #188: on, paused and waiting read in the accent; green stays
            // for a real success, red for an error
            routineActive: t.accent, routinePaused: t.accentText, selectionRing: quiet,
            bubbleAssistant: t.bubbleBot, bubbleAssistantText: t.ink,
            bubbleUser: t.bubbleUser, bubbleUserText: t.bubbleUserInk,
            chatTimestamp: quiet, bulletDot: quiet,
            composerPlaceholder: quiet, composerMic: t.inkSecondary,
            attentionSurface: t.card, attentionBorder: t.accent.opacity(0.4),
            attentionText: t.ink, attentionSecondary: t.inkSecondary
        )
    }
}

// MARK: - The desktop's values

/// The desktop's tokens per skin. `table` is GENERATED from `src/styles.css`
/// (DesktopSkinsData.swift, by scripts/ios-skin-base-export.mjs), so the two
/// cannot drift; `SkinsTests.testDesktopTokensMatchStylesheet` still re-reads
/// the stylesheet when it is reachable.
public enum DesktopSkins {
    public static func tokens(_ id: SkinID) -> DesktopSkinTokens? {
        table[id.rawValue].flatMap(tokens(from:))
    }

    /// The token names read from each `[data-skin]` block.
    public static let keys = [
        "code-scheme", "app", "panel", "raised", "raised-hover", "card", "menu", "inset", "control", "hairline",
        "ink", "ink-secondary", "ink-tertiary", "accent", "accent-border", "accent-text", "focus", "accent-ink",
        "bubble-user", "bubble-user-ink", "success", "danger", "danger-ink", "success-ink", "warning", "composer",
        "unread",
    ]
}

// MARK: - Choosing the skin

/// Settings > Appearance: how the phone picks its skin.
public enum ThemeMode: String, CaseIterable, Identifiable, Sendable {
    /// A light skin and a dark skin, following the phone's appearance.
    case system
    /// One skin, whatever the phone's appearance.
    case fixed
    /// "Same as my computer": the computer's omb-skin and omb-font.
    case computer
    public var id: String { rawValue }
}

/// Everything the phone stores about its look, per device.
public struct ThemeSelection: Equatable, Sendable {
    public var mode: ThemeMode
    public var fixedSkin: SkinID
    public var lightSkin: SkinID
    public var darkSkin: SkinID
    public var font: SkinFontChoice
    /// The computer's choice, as last read (computer mode).
    public var computerSkin: SkinID?
    public var computerFont: SkinFontChoice?
    /// The variant laid over this phone's skin (fixed and system modes): a
    /// colour, a duo-tone, a mood or a Windows edition (`omb-skin-tint` on
    /// the computer). One tint for the pair, as the desktop's Auto.
    public var tint: SkinTint?
    public var depth: SkinDepth
    public var texture: SkinTexture
    /// The computer's tint, intensity and texture, as last read (computer mode).
    public var computerTint: SkinTint?
    public var computerDepth: SkinDepth?
    public var computerTexture: SkinTexture?

    /// The default pair is the website's palette, by day and by night,
    /// following the phone's own appearance. Black stays a choice.
    public static let defaultLight: SkinID = .sagaxLight
    public static let defaultDark: SkinID = .sagaxDark
    /// The light skin offered first when a person picks a light look.
    public static let suggestedLight: SkinID = .sagaxLight

    public init(
        mode: ThemeMode = .system,
        fixedSkin: SkinID = .black,
        lightSkin: SkinID = ThemeSelection.defaultLight,
        darkSkin: SkinID = ThemeSelection.defaultDark,
        font: SkinFontChoice = .skin,
        computerSkin: SkinID? = nil,
        computerFont: SkinFontChoice? = nil,
        tint: SkinTint? = nil,
        depth: SkinDepth = .accent,
        texture: SkinTexture = .none,
        computerTint: SkinTint? = nil,
        computerDepth: SkinDepth? = nil,
        computerTexture: SkinTexture? = nil
    ) {
        self.mode = mode
        self.fixedSkin = fixedSkin
        self.lightSkin = lightSkin
        self.darkSkin = darkSkin
        self.font = font
        self.computerSkin = computerSkin
        self.computerFont = computerFont
        self.tint = tint
        self.depth = depth
        self.texture = texture
        self.computerTint = computerTint
        self.computerDepth = computerDepth
        self.computerTexture = computerTexture
    }

    /// The look worn when the phone is in `deviceDark` appearance: the skin
    /// with its tint, intensity and texture, normalized (a legacy skin as its
    /// base and colour, a tint the skin lacks dropped).
    public func look(deviceDark: Bool) -> SkinLook {
        let skin = skin(deviceDark: deviceDark)
        if mode == .computer, computerSkin != nil {
            return SkinLook(skin: skin, tint: computerTint, depth: computerDepth ?? .accent, texture: computerTexture ?? .none).normalized
        }
        return SkinLook(skin: skin, tint: tint, depth: depth, texture: texture).normalized
    }

    /// The skin worn when the phone is in `deviceDark` appearance.
    public func skin(deviceDark: Bool) -> SkinID {
        switch mode {
        case .fixed: return fixedSkin
        case .computer: return computerSkin ?? (deviceDark ? darkSkin : lightSkin)
        case .system: return deviceDark ? darkSkin : lightSkin
        }
    }

    public func fontChoice() -> SkinFontChoice {
        mode == .computer ? (computerFont ?? font) : font
    }

    /// True when the skin does not depend on the phone's appearance: the
    /// window (status bar, keyboard) is then forced to that skin's own light
    /// or dark. A system pair that names the same skin twice (the default,
    /// Black and Black) pins too, so a light phone looks like a dark one.
    public var pinsAppearance: Bool {
        switch mode {
        case .fixed: return true
        case .system: return lightSkin == darkSkin
        case .computer: return computerSkin != nil || lightSkin == darkSkin
        }
    }

    /// The earlier Settings > Appearance (System / Dark and Black / Dim).
    /// That app had no light look: System and Dark both wore the tone, so the
    /// tone becomes both halves of the pair. Never chosen: the default.
    public static func migrating(appearanceMode: String?, tone: String?) -> ThemeSelection {
        if appearanceMode == nil, tone == nil { return ThemeSelection() }
        let shade: SkinID = tone == "dim" ? .dim : .black
        if appearanceMode == "dark" { return ThemeSelection(mode: .fixed, fixedSkin: shade, lightSkin: shade, darkSkin: shade) }
        return ThemeSelection(mode: .system, fixedSkin: shade, lightSkin: shade, darkSkin: shade)
    }
}

// MARK: - The computer's preferences

/// The desktop's appearance keys (shared/user-preferences.ts).
public enum DesktopAppearanceKeys {
    public static let skin = "omb-skin"
    public static let font = "omb-font"
    /// "auto": the computer follows its system between a variant's light
    /// and dark skins (src/lib/skin-families.ts); `skin` is the one worn now.
    public static let skinMode = "omb-skin-mode"
    /// The colour or Windows edition laid over `skin`; absent for the family's own look.
    public static let skinTint = "omb-skin-tint"
    /// "full": the colour reaches every surface; absent for the accent only.
    public static let skinDepth = "omb-skin-depth"
    /// A texture over the ground; absent for none.
    public static let skinTexture = "omb-skin-texture"
    /// The last variant picked per family, a JSON object (src/lib/skin-families.ts).
    public static let skinVariants = "omb-skin-variants"
    public static let retroOn = "omb.retro98.on"
    public static let retroUnlocked = "omb.retro98.unlocked"
    /// Settings > Appearance > Mascots > HD mascots ("on" | "off", absent is on):
    /// on a personal computer it rides with the look (shared/desktop-appearance.ts).
    public static let hdMascots = "sagax.hdMascots.v1"
}

/// What the computer says about its look: from `/api/me/preferences`
/// (organization servers) or `/api/me/appearance` (a personal computer).
public struct ComputerAppearance: Equatable, Sendable {
    public var skin: SkinID?
    public var font: SkinFontChoice?
    public var retroUnlocked: Bool
    /// The computer's skin follows its system (Auto).
    public var auto: Bool
    public var tint: SkinTint?
    public var depth: SkinDepth
    public var texture: SkinTexture

    public init(skin: SkinID?, font: SkinFontChoice?, retroUnlocked: Bool, auto: Bool = false,
                tint: SkinTint? = nil, depth: SkinDepth = .accent, texture: SkinTexture = .none) {
        self.skin = skin
        self.font = font
        self.retroUnlocked = retroUnlocked
        self.auto = auto
        self.tint = tint
        self.depth = depth
        self.texture = texture
    }

    /// From the desktop's string preferences. An unknown or absent skin is
    /// the desktop's default (Sagax), as the desktop itself reads it.
    /// `personRecord`: a person's preferences on an organization server, which
    /// also hold what tells a default nobody chose from a pick; a personal
    /// computer says Auto itself.
    public init(preferences: [String: String], personRecord: Bool = false) {
        // a legacy skin (Meadow, Graphite…) is its base and colour, as the desktop wears it
        let read = SkinVariants.read(skin: preferences[DesktopAppearanceKeys.skin], tint: preferences[DesktopAppearanceKeys.skinTint])
        let worn = read.flatMap { $0.skin.phoneOnly ? nil : $0 }
        let look = SkinLook(
            skin: worn?.skin ?? .sagaxDark,
            tint: worn?.tint,
            depth: preferences[DesktopAppearanceKeys.skinDepth].flatMap(SkinDepth.init(rawValue:)) ?? .accent,
            texture: preferences[DesktopAppearanceKeys.skinTexture].flatMap(SkinTexture.init(rawValue:)) ?? .none
        ).normalized
        self.skin = look.skin
        self.tint = look.tint
        // kept as the computer stored them: Full and a texture are choices of their own there
        self.depth = preferences[DesktopAppearanceKeys.skinDepth] == SkinDepth.full.rawValue ? .full : .accent
        self.texture = preferences[DesktopAppearanceKeys.skinTexture].flatMap(SkinTexture.init(rawValue:)) ?? .none
        self.font = preferences[DesktopAppearanceKeys.font].flatMap(SkinFontChoice.init(rawValue:)) ?? .skin
        self.retroUnlocked = preferences[DesktopAppearanceKeys.retroUnlocked] == "1" || preferences[DesktopAppearanceKeys.retroOn] == "1"
        self.auto = preferences[DesktopAppearanceKeys.skinMode] == "auto" || (personRecord && Self.unchosenDefault(preferences))
    }

    /// The skins a desktop's first start writes by itself, and the family a
    /// pick remembers (src/lib/skin-families.ts DEFAULT_FAMILIES).
    static let defaultFamilies: [String: String] = ["pulsatrix": "pulsatrix", "sagax-dark": "sagax", "sagax-light": "sagax"]

    /// The last variant picked per family, as the desktop stores it.
    static func variants(_ stored: String?) -> [String: String] {
        stored.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: String] } ?? [:]
    }

    /// A default nobody chose follows the computer's system (src/lib/skin-families.ts followsSystem).
    static func unchosenDefault(_ preferences: [String: String]) -> Bool {
        guard preferences[DesktopAppearanceKeys.skinMode] == nil, preferences[DesktopAppearanceKeys.skinTint] == nil else { return false }
        guard let skin = preferences[DesktopAppearanceKeys.skin] else { return true }
        guard let family = defaultFamilies[skin] else { return false }
        return variants(preferences[DesktopAppearanceKeys.skinVariants])[family] == nil
    }

    /// The keys the phone writes back when it changes the computer's look.
    /// A phone-only skin (Black, Dim) has no desktop twin: it writes Midnight
    /// for Black and Graphite for Dim, the nearest the desktop has.
    /// `auto` keeps the computer's Auto (a font change); a skin picked on the
    /// phone is a fixed choice, so it is written without it.
    /// The tint, Full and the texture are written as the desktop stores them:
    /// absent for the family's own look, the accent only and no texture.
    public static func preferences(skin: SkinID, font: SkinFontChoice, retroUnlocked: Bool, auto: Bool = false,
                                   tint: SkinTint? = nil, depth: SkinDepth = .accent, texture: SkinTexture = .none) -> [String: String] {
        let desktop: SkinID = skin == .black ? .midnight : skin == .dim ? .graphite : skin
        var out = [DesktopAppearanceKeys.skin: desktop.rawValue, DesktopAppearanceKeys.font: font.rawValue]
        if auto { out[DesktopAppearanceKeys.skinMode] = "auto" }
        if !skin.phoneOnly, let tint, SkinVariants.offers(desktop, tint) { out[DesktopAppearanceKeys.skinTint] = tint.rawValue }
        if depth == .full { out[DesktopAppearanceKeys.skinDepth] = SkinDepth.full.rawValue }
        if texture != .none { out[DesktopAppearanceKeys.skinTexture] = texture.rawValue }
        if retroUnlocked { out[DesktopAppearanceKeys.retroUnlocked] = "1" }
        out[DesktopAppearanceKeys.retroOn] = skin == .retro98 ? "1" : nil
        return out
    }

    /// The computer's appearance keys once the phone's `values` are written
    /// over `stored`. What the phone did not change keeps the computer's own
    /// value: the phone cannot draw every choice made there (a custom duo-tone,
    /// a theme it does not have, a texture), and reads those as the
    /// nearest look it has, so writing back what it reads would erase them.
    static func written(_ values: [String: String], over stored: [String: String], personRecord: Bool) -> (values: [String: String], lookChanged: Bool) {
        typealias Keys = DesktopAppearanceKeys
        let read = ComputerAppearance(preferences: stored, personRecord: personRecord)
        let shown = preferences(skin: read.skin ?? .sagaxDark, font: read.font ?? .skin, retroUnlocked: read.retroUnlocked, auto: read.auto,
                                tint: read.tint, depth: read.depth, texture: read.texture)
        var out = values
        // the skin, its colour and Auto are one choice
        let look = [Keys.skin, Keys.skinTint, Keys.skinMode]
        let sameSkin = values[Keys.skin] == shown[Keys.skin] && values[Keys.skinTint] == shown[Keys.skinTint]
        let lookChanged = !sameSkin || values[Keys.skinMode] != shown[Keys.skinMode]
        if !lookChanged {
            for key in look { out[key] = stored[key] }
        } else if sameSkin {
            for key in [Keys.skin, Keys.skinTint] { out[key] = stored[key] ?? values[key] }
        } else if values[Keys.skinTint] == nil, let tint = stored[Keys.skinTint],
                  read.tint == nil || read.skin?.accentOnly == true,
                  SkinVariants.sameFamily(stored[Keys.skin], values[Keys.skin]) {
            // light to dark in one family: keep colours without a phone picker
            out[Keys.skinTint] = tint
        }
        for key in [Keys.skinDepth, Keys.skinTexture, Keys.font] where stored[key] != nil && values[key] == shown[key] {
            out[key] = stored[key]
        }
        return (out, lookChanged)
    }
}

// MARK: - Shared with the widgets

/// The app group keys the widgets, the Live Activity and the share
/// extension read to draw in the app's skin.
public enum SharedThemeKeys {
    public static let mode = "theme.mode"
    public static let fixed = "theme.fixed"
    public static let light = "theme.light"
    public static let dark = "theme.dark"
    public static let font = "theme.font"
    public static let tint = "theme.tint"
    public static let depth = "theme.depth"
    public static let texture = "theme.texture"

    /// The look to draw with: the skin, with the app's tint and intensity.
    public static func look(in defaults: UserDefaults?, deviceDark: Bool) -> SkinLook {
        let skin = skin(in: defaults, deviceDark: deviceDark)
        return SkinLook(
            skin: skin,
            tint: defaults?.string(forKey: Self.tint).flatMap(SkinTint.init(rawValue:)),
            depth: defaults?.string(forKey: Self.depth).flatMap(SkinDepth.init(rawValue:)) ?? .accent,
            texture: defaults?.string(forKey: Self.texture).flatMap(SkinTexture.init(rawValue:)) ?? .none
        ).normalized
    }

    /// The skin to draw with, from the shared defaults and the drawing
    /// context's appearance.
    public static func skin(in defaults: UserDefaults?, deviceDark: Bool) -> SkinID {
        guard let defaults else { return deviceDark ? ThemeSelection.defaultDark : ThemeSelection.defaultLight }
        let mode = defaults.string(forKey: Self.mode).flatMap(ThemeMode.init(rawValue:)) ?? .system
        let read = { (key: String, fallback: SkinID) in defaults.string(forKey: key).flatMap(SkinID.init(rawValue:)) ?? fallback }
        if mode != .system, let fixed = defaults.string(forKey: Self.fixed).flatMap(SkinID.init(rawValue:)) { return fixed }
        return deviceDark ? read(Self.dark, ThemeSelection.defaultDark) : read(Self.light, ThemeSelection.defaultLight)
    }

    public static func write(_ selection: ThemeSelection, resolvedFixed: SkinID?, to defaults: UserDefaults?) {
        guard let defaults else { return }
        defaults.set(resolvedFixed == nil ? ThemeMode.system.rawValue : ThemeMode.fixed.rawValue, forKey: Self.mode)
        defaults.set(resolvedFixed?.rawValue, forKey: Self.fixed)
        defaults.set(selection.lightSkin.rawValue, forKey: Self.light)
        defaults.set(selection.darkSkin.rawValue, forKey: Self.dark)
        defaults.set(selection.fontChoice().rawValue, forKey: Self.font)
        let worn = selection.mode == .computer && selection.computerSkin != nil
        defaults.set((worn ? selection.computerTint : selection.tint)?.rawValue, forKey: Self.tint)
        defaults.set((worn ? selection.computerDepth ?? .accent : selection.depth).rawValue, forKey: Self.depth)
        defaults.set((worn ? selection.computerTexture ?? .none : selection.texture).rawValue, forKey: Self.texture)
    }
}

// MARK: - Mascot shadow

/// The drop shadow a character wears on a light skin, so a white mascot
/// reads on a light surface (#186, #204): `--mascot-shadow-color` and
/// `--mascot-shadow-wide` in src/styles.css, drawn as the desktop's
/// `--mascot-filter` (three drop shadows following the silhouette). Dark
/// skins, and the phone's own Black and Dim, take none.
public struct MascotShadowTone: Equatable, Sendable {
    /// The tight shadow (0 0 1px, then 0 1px 2px).
    public var color: SkinColor
    /// The wide one under it (0 3px 8px).
    public var wide: SkinColor

    /// The three layers of `--mascot-filter`: offset y, blur (CSS px), and which tone.
    public static let layers: [(y: Double, blur: Double, wide: Bool)] = [(0, 1, false), (1, 2, false), (3, 8, true)]

    public static func of(_ id: SkinID) -> MascotShadowTone? {
        func rgba(_ r: UInt32, _ g: UInt32, _ b: UInt32) -> MascotShadowTone {
            let hex = r << 16 | g << 8 | b
            return MascotShadowTone(color: SkinColor(hex, alpha: 0.35), wide: SkinColor(hex, alpha: 0.18))
        }
        switch id {
        case .sagaxLight: return rgba(46, 34, 12)
        case .pulsatrixLight: return rgba(20, 24, 40)
        case .atelier: return rgba(40, 30, 16)
        case .lagoon: return rgba(12, 36, 34)
        case .linen: return rgba(20, 24, 36)
        case .daylight, .duetLight, .grokLight: return rgba(20, 20, 20)
        case .retro98: return rgba(0, 0, 0)
        case .black, .dim, .sagaxDark, .pulsatrix, .midnight, .foundry, .graphite, .dusk, .duetDark, .grokDark: return nil
        }
    }
}

public extension SkinPalette {
    /// The mascot's drop shadow on this skin; nil on a dark one.
    var mascotShadow: MascotShadowTone? { MascotShadowTone.of(id) }
}
