// Settings > Appearance: which skin the phone wears, and the one modifier
// that applies it everywhere (`ThemeRoot`).
//
// The choice is per device (UserDefaults). "Same as my computer" reads the
// computer's omb-skin, omb-skin-tint, omb-skin-depth, omb-skin-texture and
// omb-font (CompanionClient.computerAppearance) and,
// while it is on, a skin picked here is written back to the computer.
import SwiftUI
import UIKit
import CompanionCore
import WidgetKit

/// The palette the `Theme` tokens answer with. Set by `ThemeRoot` before its
/// content is drawn; read on the main thread only.
enum ThemeRuntime {
    static var palette: SkinPalette = .black
    static var typeface: SkinTypeface = .system
    /// iPad: the skin's desktop face (Geist on Pulsatrix) for the system
    /// typeface, so the phone surfaces the iPad shows read like the desktop.
    /// Always false on the iPhone.
    static var desktopFace = false
}

private struct ThemePaletteKey: EnvironmentKey {
    static let defaultValue = SkinPalette.black
}

extension EnvironmentValues {
    /// The active skin. Every view declares it, so a skin change redraws the
    /// whole tree and the `Theme` tokens resolve to the new skin.
    var themePalette: SkinPalette {
        get { self[ThemePaletteKey.self] }
        set { self[ThemePaletteKey.self] = newValue }
    }
}

extension PrefKey {
    static let themeMode = "companion.prefs.theme.mode"
    static let themeFixed = "companion.prefs.theme.fixed"
    static let themeLight = "companion.prefs.theme.light"
    static let themeDark = "companion.prefs.theme.dark"
    static let themeFont = "companion.prefs.theme.font"
    static let themeComputerSkin = "companion.prefs.theme.computerSkin"
    static let themeComputerFont = "companion.prefs.theme.computerFont"
    /// The variant over this phone's skin (fixed and system modes), its intensity and texture.
    static let themeTint = "companion.prefs.theme.tint"
    static let themeDepth = "companion.prefs.theme.depth"
    static let themeTexture = "companion.prefs.theme.texture"
    /// The computer's, as last read (computer mode).
    static let themeComputerTint = "companion.prefs.theme.computerTint"
    static let themeComputerDepth = "companion.prefs.theme.computerDepth"
    static let themeComputerTexture = "companion.prefs.theme.computerTexture"
    /// Hibou 98 found on this phone (or on the computer).
    static let themeRetroUnlocked = "companion.prefs.theme.retroUnlocked"
    /// The look worn before Duet, which leaving Duet brings back.
    static let themeBeforeDuet = "companion.prefs.theme.beforeDuet"
}

@MainActor
final class ThemeStore: ObservableObject {
    static let shared = ThemeStore()

    @Published private(set) var selection: ThemeSelection
    @Published private(set) var retroUnlocked: Bool
    /// The computer's skin follows its system (`omb-skin-mode`), as last read.
    private var computerAuto = false
    /// Where the computer keeps its look, once read; nil before or when it has none.
    @Published private(set) var computerSource: ComputerAppearanceSource?
    @Published private(set) var computerError: String?

    private let defaults: UserDefaults
    /// A DEBUG launch override (`-paritySkin <id|system>`), never saved.
    private var launchOverride: ThemeSelection?

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        func skin(_ key: String) -> SkinID? { defaults.string(forKey: key).flatMap(SkinID.init(rawValue:)) }
        if let mode = defaults.string(forKey: PrefKey.themeMode).flatMap(ThemeMode.init(rawValue:)) {
            let stored = ThemeSelection(
                mode: mode,
                fixedSkin: skin(PrefKey.themeFixed) ?? .black,
                lightSkin: skin(PrefKey.themeLight) ?? .black,
                darkSkin: skin(PrefKey.themeDark) ?? .black,
                font: defaults.string(forKey: PrefKey.themeFont).flatMap(SkinFontChoice.init(rawValue:)) ?? .skin,
                computerSkin: skin(PrefKey.themeComputerSkin),
                computerFont: defaults.string(forKey: PrefKey.themeComputerFont).flatMap(SkinFontChoice.init(rawValue:)),
                tint: defaults.string(forKey: PrefKey.themeTint).flatMap(SkinTint.init(rawValue:)),
                depth: defaults.string(forKey: PrefKey.themeDepth).flatMap(SkinDepth.init(rawValue:)) ?? .accent,
                texture: defaults.string(forKey: PrefKey.themeTexture).flatMap(SkinTexture.init(rawValue:)) ?? .none,
                computerTint: defaults.string(forKey: PrefKey.themeComputerTint).flatMap(SkinTint.init(rawValue:)),
                computerDepth: defaults.string(forKey: PrefKey.themeComputerDepth).flatMap(SkinDepth.init(rawValue:)),
                computerTexture: defaults.string(forKey: PrefKey.themeComputerTexture).flatMap(SkinTexture.init(rawValue:))
            )
            selection = stored
        } else {
            // The earlier System / Dark and Black / Dim, carried over once;
            // a device that never chose wears the default pair.
            selection = ThemeSelection.migrating(
                appearanceMode: defaults.string(forKey: PrefKey.appearanceMode),
                tone: defaults.string(forKey: PrefKey.appearanceTone)
            )
        }
        retroUnlocked = defaults.bool(forKey: PrefKey.themeRetroUnlocked)
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        if let index = arguments.firstIndex(of: "-paritySkin"), index + 1 < arguments.count {
            let value = arguments[index + 1]
            if value == "system" {
                launchOverride = ThemeSelection(mode: .system, lightSkin: ThemeSelection.suggestedLight, darkSkin: .black)
            } else if let skin = SkinID(rawValue: value) {
                launchOverride = ThemeSelection(mode: .fixed, fixedSkin: skin)
                if skin.secret { retroUnlocked = true }
            }
        }
        // `-paritySkinTint red`, `-paritySkinDepth full`, `-paritySkinTexture grid`: the variant over it
        func argument(_ name: String) -> String? {
            guard let index = arguments.firstIndex(of: name), index + 1 < arguments.count else { return nil }
            return arguments[index + 1]
        }
        if let tint = argument("-paritySkinTint").flatMap(SkinTint.init(rawValue:)) {
            launchOverride = launchOverride ?? selection
            launchOverride?.tint = tint
        }
        if let depth = argument("-paritySkinDepth").flatMap(SkinDepth.init(rawValue:)) {
            launchOverride = launchOverride ?? selection
            launchOverride?.depth = depth
        }
        if let texture = argument("-paritySkinTexture").flatMap(SkinTexture.init(rawValue:)) {
            launchOverride = launchOverride ?? selection
            launchOverride?.texture = texture
        }
        #endif
        writeShared(reload: false)
    }

    /// What decides the look now (a launch override wins in DEBUG). Duet is
    /// the iPhone's own layout: an iPad wears what the computer wears for it.
    var effective: ThemeSelection {
        let chosen = launchOverride ?? selection
        return Self.offersDuet ? chosen : chosen.withoutDuet
    }

    /// The iPad keeps its own layout (#8713).
    static let offersDuet = UIDevice.current.userInterfaceIdiom == .phone

    /// The open bot's colour (a bot chat on screen), for "Use bot color as
    /// accent" (src/lib/bot-accent.ts); nil when no bot is open.
    @Published private(set) var openBotColor: String?

    func palette(deviceDark: Bool) -> SkinPalette { effective.look(deviceDark: deviceDark).palette }

    /// The palette with the open bot's colour as the accent, when the
    /// person turned that on.
    func palette(deviceDark: Bool, botAccent: Bool) -> SkinPalette {
        let base = palette(deviceDark: deviceDark)
        guard botAccent, let name = openBotColor, let hex = MausColors.hex(for: name), let color = SkinColor(css: hex) else { return base }
        let look = SkinLook(skin: base.id, tint: base.tint, depth: base.depth, texture: base.texture)
        let panel = SkinVariants.tokens(look).flatMap { DesktopSkins.tokens(from: $0) }?.panel
        return base.withBotAccent(color, panel: panel)
    }

    /// A bot chat came on screen (its colour) or left it (nil, with the colour it had).
    func setOpenBot(_ color: String?, leaving: String? = nil) {
        if color == nil, let leaving, openBotColor != leaving { return }
        guard openBotColor != color else { return }
        openBotColor = color
    }

    func typeface(deviceDark: Bool) -> SkinTypeface {
        SkinTypeface.resolve(skin: effective.skin(deviceDark: deviceDark), font: effective.fontChoice())
    }

    /// The window's forced appearance: the pinned skin's own, or nil to
    /// follow the phone.
    var pinnedScheme: ColorScheme? {
        effective.pinsAppearance ? (effective.skin(deviceDark: true).isDark ? .dark : .light) : nil
    }

    func update(_ change: (inout ThemeSelection) -> Void) {
        var next = selection
        change(&next)
        guard next != selection else { return }
        if next.wearsDuet, !selection.wearsDuet { defaults.set(selection.encodedLook, forKey: PrefKey.themeBeforeDuet) }
        selection = next
        launchOverride = nil
        save()
    }

    /// Back to the look worn before Duet; the default when none was kept
    /// (Duet came from the computer's own choice).
    func leaveDuet(client: CompanionClient?) {
        let before = defaults.data(forKey: PrefKey.themeBeforeDuet).flatMap(ThemeSelection.init(encodedLook:)) ?? ThemeSelection()
        update { $0 = $0.wearing(before) }
        guard selection.mode == .computer else { return }
        computerAuto = false
        writeBack(client: client)
    }

    /// Picks the skin for a slot. With "Same as my computer" on, the choice
    /// becomes the computer's too. `tint` is the variant laid over it (nil:
    /// the family's own look).
    func choose(_ skin: SkinID, tint: SkinTint? = nil, client: CompanionClient?) {
        switch selection.mode {
        case .fixed: update { $0.fixedSkin = skin; $0.tint = tint }
        case .system: update { skin.isDark ? ($0.darkSkin = skin) : ($0.lightSkin = skin); $0.tint = tint }
        case .computer:
            update { $0.computerSkin = skin; $0.computerTint = tint }
            // a skin picked here is a fixed choice on the computer: its Auto ends
            computerAuto = false
            writeBack(client: client)
        }
    }

    func chooseFont(_ font: SkinFontChoice, client: CompanionClient?) {
        if selection.mode == .computer {
            update { $0.computerFont = font }
            // a font change keeps the computer's Auto
            writeBack(client: client)
        } else {
            update { $0.font = font }
        }
    }

    /// Intensity (Accent or Full). With "Same as my computer" on, it is the computer's too.
    func chooseDepth(_ depth: SkinDepth, client: CompanionClient?) {
        if selection.mode == .computer {
            update { $0.computerDepth = depth }
            writeBack(client: client)
        } else {
            update { $0.depth = depth }
        }
    }

    /// The texture over the ground. With "Same as my computer" on, it is the computer's too.
    func chooseTexture(_ texture: SkinTexture, client: CompanionClient?) {
        if selection.mode == .computer {
            update { $0.computerTexture = texture }
            writeBack(client: client)
        } else {
            update { $0.texture = texture }
        }
    }

    func unlockRetro() {
        retroUnlocked = true
        defaults.set(true, forKey: PrefKey.themeRetroUnlocked)
    }

    /// The hidden composer line toggles Hibou 98, as on the desktop
    /// (src/lib/retro98.ts). Off goes back to the phone's pair.
    func toggleRetro(client: CompanionClient?) {
        unlockRetro()
        // That same line summons Trombi (AchievementToaster.tsx, Composer.tsx).
        AchievementStore.shared.report(.trombiSummoned)
        if effective.skin(deviceDark: true) == .retro98 {
            update { $0.mode = $0.mode == .computer ? .computer : .system; if $0.computerSkin == .retro98 { $0.computerSkin = .sagaxDark } }
        } else if selection.mode == .computer {
            update { $0.computerSkin = .retro98 }
        } else {
            update { $0.mode = .fixed; $0.fixedSkin = .retro98 }
        }
        if selection.mode == .computer { writeBack(client: client) }
    }

    // MARK: The computer

    /// Reads the computer's look (computer mode, or to know whether it can be offered).
    func refreshFromComputer(client: CompanionClient?) async {
        guard let client else { return }
        do {
            guard let record = try await client.computerAppearance() else {
                computerSource = nil
                computerError = String(localized: "This computer does not share its appearance yet.")
                return
            }
            computerSource = record.source
            computerError = nil
            if record.appearance.retroUnlocked { unlockRetro() }
            computerAuto = record.appearance.auto
            if selection.mode == .computer {
                apply(record.appearance)
            }
        } catch {
            computerError = String(localized: "Could not reach the computer to read its appearance.")
        }
    }

    private func apply(_ appearance: ComputerAppearance) {
        update {
            $0.computerSkin = appearance.skin
            $0.computerFont = appearance.font
            $0.computerTint = appearance.tint
            $0.computerDepth = appearance.depth
            $0.computerTexture = appearance.texture
        }
    }

    /// The person's record as a device just saved it (the `preferences`
    /// frame, organization servers): the computer's look follows live.
    func receive(_ record: UserPreferences) {
        guard computerSource == .organization else { return }
        let appearance = ComputerAppearance(preferences: record.preferences, personRecord: true)
        if appearance.retroUnlocked { unlockRetro() }
        computerAuto = appearance.auto
        if selection.mode == .computer { apply(appearance) }
    }

    private func writeBack(client: CompanionClient?) {
        guard let client, let source = computerSource, let skin = selection.computerSkin else { return }
        let values = ComputerAppearance.preferences(
            skin: skin, font: selection.computerFont ?? .skin, retroUnlocked: retroUnlocked, auto: computerAuto,
            tint: selection.computerTint, depth: selection.computerDepth ?? .accent, texture: selection.computerTexture ?? .none
        )
        Task {
            do { try await client.saveComputerAppearance(values, to: source) } catch {
                computerError = String(localized: "Could not save the appearance on the computer.")
            }
        }
    }

    // MARK: Storage

    private func save() {
        let s = selection
        defaults.set(s.mode.rawValue, forKey: PrefKey.themeMode)
        defaults.set(s.fixedSkin.rawValue, forKey: PrefKey.themeFixed)
        defaults.set(s.lightSkin.rawValue, forKey: PrefKey.themeLight)
        defaults.set(s.darkSkin.rawValue, forKey: PrefKey.themeDark)
        defaults.set(s.font.rawValue, forKey: PrefKey.themeFont)
        defaults.set(s.computerSkin?.rawValue, forKey: PrefKey.themeComputerSkin)
        defaults.set(s.computerFont?.rawValue, forKey: PrefKey.themeComputerFont)
        defaults.set(s.tint?.rawValue, forKey: PrefKey.themeTint)
        defaults.set(s.depth.rawValue, forKey: PrefKey.themeDepth)
        defaults.set(s.texture.rawValue, forKey: PrefKey.themeTexture)
        defaults.set(s.computerTint?.rawValue, forKey: PrefKey.themeComputerTint)
        defaults.set(s.computerDepth?.rawValue, forKey: PrefKey.themeComputerDepth)
        defaults.set(s.computerTexture?.rawValue, forKey: PrefKey.themeComputerTexture)
        writeShared()
    }

    /// The widgets, the Live Activity and the share extension read this.
    /// At launch it is only written (the widgets already drew with it);
    /// a change also asks WidgetKit to draw them again.
    private func writeShared(reload: Bool = true) {
        let e = effective
        SharedThemeKeys.write(e, resolvedFixed: e.pinsAppearance ? e.skin(deviceDark: true) : nil, to: SagaxSharedConfiguration.sharedDefaults)
        if reload { WidgetCenter.shared.reloadAllTimelines() }
    }
}

// MARK: - Root

/// Applied once at the root of every window: chooses the skin, publishes it
/// to the `Theme` tokens and the environment, pins the window's light or dark
/// when the skin does not follow the phone, and dresses UIKit to match.
struct ThemeRoot: ViewModifier {
    @ObservedObject private var store = ThemeStore.shared
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        let palette = sized(store.palette(deviceDark: scheme == .dark, botAccent: prefs.botAccent))
        let typeface = store.typeface(deviceDark: scheme == .dark)
        ThemeRuntime.palette = palette
        ThemeRuntime.typeface = typeface
        ThemeRuntime.desktopFace = UIDevice.current.userInterfaceIdiom == .pad
            && DesktopTheme.of(palette).face == .geist && DesktopFonts.available
        // Hibou 98 and its Windows editions: the wallpaper in the status bar
        // and the era's title bar above the app (RetroWindowChrome.swift);
        // one VStack whatever the skin, so a change keeps the app's state
        return VStack(spacing: 0) {
            RetroWindowTop(palette: palette)
            content
        }
            .themedDefaults()
            .environment(\.themePalette, palette)
            .environment(\.mascotShadow, palette.mascotShadow)
            .environment(\.hdMascotsEnabled, prefs.hdMascots)
            .modifier(ThemeTint(palette: palette))
            .background(palette.desktop.color.ignoresSafeArea())
            .preferredColorScheme(store.pinnedScheme)
            .onAppear { ThemeUIKit.apply(palette) }
            .onValueChange(of: palette) { ThemeUIKit.apply($0) }
    }

    /// Duet's face follows the person's text size.
    private func sized(_ palette: SkinPalette) -> SkinPalette {
        guard palette.id.isDuet else { return palette }
        var next = palette
        next.textScale = DuetFont.scale(typeSize)
        return next
    }
}

/// Black keeps the system tint the references were measured with; every
/// other skin tints controls with its accent, as the desktop does. One
/// modifier with an optional tint, never an `if`: a branch here would give
/// the whole app a new identity on a skin change and drop every view's state
/// (the open settings sheet, the navigation stack).
private struct ThemeTint: ViewModifier {
    let palette: SkinPalette

    func body(content: Content) -> some View {
        content.tint((palette.id == .black || palette.id == .dim) && palette.botAccent == nil ? nil : palette.accent.color)
    }
}

/// For a window drawn above the app (the unlock banner's): the same skin in
/// the environment and the same tint, but no background, no pinned light or
/// dark and no UIKit dressing. The window stays transparent and the app
/// below stays visible.
struct ThemeOverlayRoot: ViewModifier {
    @ObservedObject private var store = ThemeStore.shared
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let palette = store.palette(deviceDark: scheme == .dark, botAccent: prefs.botAccent)
        return content
            .themedDefaults()
            .environment(\.themePalette, palette)
            .environment(\.mascotShadow, palette.mascotShadow)
            .modifier(ThemeTint(palette: palette))
            .preferredColorScheme(store.pinnedScheme)
    }
}

extension View {
    func themeRoot() -> some View { modifier(ThemeRoot()) }
    /// For a hosting controller inside the app (Duet's first screen): the skin
    /// `themeRoot` resolved, as it stands in the environment around that
    /// controller, and the same tint. Nothing is resolved again.
    func themeCarried(from outside: EnvironmentValues) -> some View {
        environment(\.themePalette, outside.themePalette)
            .environment(\.mascotShadow, outside.mascotShadow)
            .environment(\.hdMascotsEnabled, outside.hdMascotsEnabled)
            .modifier(ThemeTint(palette: outside.themePalette))
    }
    /// The skin for an overlay window: see `ThemeOverlayRoot`.
    func themeOverlay() -> some View { modifier(ThemeOverlayRoot()) }
}

/// The UIKit chrome SwiftUI does not reach: navigation and tab bars in the
/// legacy screens, switches, the window tint. Status bar and keyboard follow
/// the window's light or dark, which `ThemeRoot` pins to the skin (the
/// keyboard's appearance is not an appearance-proxy property: setting it on
/// UITextView.appearance() aborts).
enum ThemeUIKit {
    @MainActor
    static func apply(_ palette: SkinPalette) {
        let background = palette.bg.uiColor
        let text = palette.textPrimary.uiColor

        let nav = UINavigationBarAppearance()
        nav.configureWithOpaqueBackground()
        nav.backgroundColor = background
        nav.shadowColor = palette.hairline.uiColor
        nav.titleTextAttributes = [.foregroundColor: text, .font: Theme.uiFont(17, .semibold, relativeTo: .headline)]
        nav.largeTitleTextAttributes = [.foregroundColor: text, .font: Theme.uiFont(34, .bold, relativeTo: .largeTitle)]
        UINavigationBar.appearance().standardAppearance = nav
        UINavigationBar.appearance().scrollEdgeAppearance = nav
        UINavigationBar.appearance().compactAppearance = nav

        let tab = UITabBarAppearance()
        tab.configureWithOpaqueBackground()
        tab.backgroundColor = background
        UITabBar.appearance().standardAppearance = tab
        UITabBar.appearance().scrollEdgeAppearance = tab

        // Black and Dim keep the measured #68CE67; other skins use their accent.
        UISwitch.appearance().onTintColor = palette.switchColors.on.uiColor
        UITableView.appearance().backgroundColor = background

        // The segmented picker: the skin's track, thumb and face.
        let segmentFont = Theme.uiFont(13, .medium, relativeTo: .footnote)
        // on a dark page the thumb is lighter than the track the system
        // greys, or nothing but the words' ink says which one is on
        let thumb = (palette.isDark ? palette.textPrimary.opacity(0.24).over(palette.card) : palette.card).uiColor
        func dress(_ segments: UISegmentedControl) {
            segments.backgroundColor = palette.inset.uiColor
            segments.selectedSegmentTintColor = thumb
            segments.setTitleTextAttributes([.foregroundColor: palette.textSecondary.uiColor, .font: segmentFont], for: .normal)
            segments.setTitleTextAttributes([.foregroundColor: text, .font: segmentFont], for: .selected)
        }
        dress(UISegmentedControl.appearance())

        // The proxies above only reach what is made from now on. The bars and
        // pickers already on screen (a sheet open while the phone goes dark)
        // kept the former skin.
        func redress(_ view: UIView) {
            if let bar = view as? UINavigationBar {
                bar.standardAppearance = nav
                bar.scrollEdgeAppearance = nav
                bar.compactAppearance = nav
            } else if let segments = view as? UISegmentedControl {
                dress(segments)
            } else {
                view.subviews.forEach(redress)
            }
        }

        let tint: UIColor? = (palette.id == .black || palette.id == .dim) && palette.botAccent == nil ? nil : palette.accent.uiColor
        for scene in UIApplication.shared.connectedScenes {
            guard let windowScene = scene as? UIWindowScene else { continue }
            for window in windowScene.windows where ThemeUIKit.paints(window) {
                window.tintColor = tint
                window.backgroundColor = palette.desktop.uiColor
                redress(window)
            }
        }
    }

    /// Only the app's own window takes the skin: the one at the normal
    /// level. The scene also lists the system's keyboard windows (above the
    /// app, full screen, transparent) once the keyboard has been up; painted
    /// with the skin's desktop colour, they covered the whole app with one
    /// flat colour after Back from a chat where the person typed (TestFlight
    /// build 81, 2026-10-27). An overlay window (the unlock banner's) stays
    /// transparent too.
    static func paints(_ window: UIWindow) -> Bool {
        !(window is PassthroughWindow) && window.windowLevel == .normal
    }
}
