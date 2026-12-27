// Settings > Appearance: the skin families, with a small live preview like
// the desktop's picker (name, tagline, a miniature drawn in the family's
// current variant), the variants as swatches in the desktop's rows (Colour,
// Duo-tone, Mood, Edition), Intensity, Texture, Light, Dark or Auto (follows
// the phone), "Same as my computer", and the font
// (CompanionCore/SkinFamilies.swift and SkinVariants.swift, 2026-10-19).
import SwiftUI
import CompanionCore

struct AppearanceSettingsView: View {
    @Environment(\.themePalette) var themePalette
    @EnvironmentObject private var session: Session
    @ObservedObject private var themes = ThemeStore.shared
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @ObservedObject private var duet = DuetGate.shared
    /// Where the Duet card stands, for the page that opens out of it.
    @State private var cards = DuetCardPlace()

    /// The skin in effect (a DEBUG launch override included).
    private var selection: ThemeSelection { themes.effective }
    private var client: CompanionClient? { session.settingsClient }

    var body: some View {
        let tiles = Theme.isGrok ? prefs.uiLayout.visible(.appearanceChoices) : []
        SettingsPage(title: "Appearance") {
            if !tiles.isEmpty {
                let state = current
                GrokAppearanceTiles(mode: state.mode, offers: { offers($0, state.place.variant) }) { wear(state.place.variant, mode: $0) }
            }
            // Skin families (2026-10-19, the desktop's model): the family,
            // its variant (swatches) and Light, Dark or Auto, in one place.
            // "Same as my computer" is where the choice comes from, not a
            // second light or dark switch.
            SettingsCard {
                SettingsRow(
                    title: "Same as my computer",
                    subtitle: "The skin and font chosen on the computer. A skin picked here is saved there too.",
                    accessory: .toggle(Binding(get: { selection.mode == .computer }, set: { setComputer($0) })),
                    identifier: "theme.mode.computer"
                )
            }
            if selection.mode == .computer, let error = themes.computerError {
                SettingsFooter(text: LocalizedStringKey(error))
            }

            SettingsSectionLabel(text: "Skin")
            familyGrid
            if current.place.family.id == .duet { duetBotRow }
            SettingsSpacer(SettingsMetrics.cardGap)
            SettingsCard {
                let offered = current.place.family.variants(for: current.place.scheme, keeping: current.place.variant)
                if offered.count > 1 {
                    // one row per group the family has, as the desktop's SkinPicker
                    ForEach(SkinVariantGroup.allCases, id: \.self) { group in
                        let variants = offered.filter { $0.group == group }
                        if !variants.isEmpty {
                            variantRow(group: group, variants: variants)
                            CardHairline(leadingInset: SettingsMetrics.rowInset)
                        }
                    }
                }
                if current.place.variant.hasDepth {
                    depthRow
                    CardHairline(leadingInset: SettingsMetrics.rowInset)
                }
                if current.place.family.id != .retro98, current.place.family.id != .duet {
                    textureRow
                    if !tiles.contains("skinMode") { CardHairline(leadingInset: SettingsMetrics.rowInset) }
                }
                if !tiles.contains("skinMode") { modeRow }
            }

            SettingsSectionLabel(text: "Font")
            SettingsCard {
                fontRow(.skin, title: "Skin default")
                CardHairline(leadingInset: SettingsMetrics.rowInset)
                fontRow(.system, title: "System")
                CardHairline(leadingInset: SettingsMetrics.rowInset)
                fontRow(.serif, title: "Serif")
            }
            SettingsFooter(text: "Black is the phone's own look. The other skins are the computer's, with the same colours.")

            // the desktop's App icon row
            AppIconSettingsCard()

            // the thread switch and what is hidden from the home (WP6)
            SidebarAppearanceSettings()

            // list density, activity and home chrome (this phone's display)
            DisplaySettingsCard()

            // the run card moved to Developer, as on the desktop (#2729)
            SettingsSectionLabel(text: "Chat")
            SettingsCard {
                if !tiles.contains("botAccent") {
                    SettingsRow(
                        title: "Use bot color as accent",
                        subtitle: "The accent follows the open bot's color.",
                        accessory: .toggle(Binding(get: { prefs.botAccent }, set: { prefs.setBotAccent(session, $0) })),
                        identifier: "settings.botAccent"
                    )
                    CardHairline(leadingInset: SettingsMetrics.rowInset)
                }
                SettingsRow(
                    title: "Show bot replies in bubbles",
                    subtitle: "Off draws a bot's replies as plain text, without the bubble.",
                    accessory: .toggle(Binding(get: { prefs.botReplyBubbles }, set: { prefs.setBotReplyBubbles(session, $0) })),
                    identifier: "settings.botReplyBubbles"
                )
                CardHairline(leadingInset: SettingsMetrics.rowInset)
                SettingsRow(
                    title: "Accent on bot bubbles",
                    subtitle: "A bot's reply bubbles take a soft tint of the accent. Off leaves them in the skin's grey.",
                    accessory: .toggle(Binding(get: { prefs.botBubble }, set: { prefs.setBotBubble(session, $0) })),
                    identifier: "settings.botBubble"
                )
                CardHairline(leadingInset: SettingsMetrics.rowInset)
                SettingsRow(
                    title: "Show replies as they are written",
                    subtitle: "Show a bot reply word by word while it is written, instead of all at once when it is finished",
                    accessory: .toggle(Binding(get: { prefs.streamReplies }, set: { prefs.setStreamReplies(session, $0) })),
                    identifier: "settings.streamReplies"
                )
                CardHairline(leadingInset: SettingsMetrics.rowInset)
                UILayoutSettingsRow(panel: false)
                CardHairline(leadingInset: SettingsMetrics.rowInset)
                UILayoutSettingsRow(panel: true)
            }

            // Settings > Appearance > Mascots (src/lib/hd-mascots-preference.ts)
            SettingsSectionLabel(text: "Mascots")
            SettingsCard {
                SettingsRow(
                    title: "HD mascots",
                    subtitle: "Detailed art for the characters that have it. Colors and skins apply to the classic look.",
                    accessory: .toggle(Binding(get: { prefs.hdMascots }, set: { prefs.setHdMascots(session, $0) })),
                    identifier: "settings.hdMascots"
                )
            }
#if DEBUG
            // Parity captures: -paritySettingsRoute appearance -parityScrollEnd YES
            if ParityLaunch.current != nil, UserDefaults.standard.bool(forKey: "parityScrollEnd") {
                ScrollOffsetSetter(offset: 100_000)
            }
#endif
        }
        .task(id: selection.mode) {
            if selection.mode == .computer { await themes.refreshFromComputer(client: client) }
        }
        // a personal computer's HD mascots switch (an organization server's comes with the preferences)
        .task { await prefs.readComputerHdMascots(session) }
    }

    private func fontRow(_ font: SkinFontChoice, title: LocalizedStringKey) -> some View {
        let current = selection.mode == .computer ? (selection.computerFont ?? .skin) : selection.font
        let selected = current == font || (font == .system && (current == .inter || current == .poppins))
        return SettingsRow(title: title, accessory: selected ? .check : .none, identifier: "theme.font.\(font.rawValue)") {
            themes.chooseFont(font, client: client)
        }
    }

    /// The phone's own appearance, not the window's (a pinned skin forces the window's).
    private var deviceDark: Bool { UIScreen.main.traitCollection.userInterfaceStyle == .dark }

    /// The family, variant and mode the picker shows: from the computer's
    /// skin in computer mode, else from this phone's selection.
    private var current: (place: SkinPlace, mode: SkinModeChoice) {
        if selection.mode == .computer {
            let place = SkinPlace.of(selection.computerSkin ?? .pulsatrix, tint: selection.computerTint)
            return (place, place.scheme == .light ? .light : .dark)
        }
        return selection.skinChoice(deviceDark: deviceDark)
    }

    /// The computer has no Black family; Auto is the phone's own; Hibou 98 only when worn.
    private var families: [SkinFamily] {
        let wornFamily = current.place.family.id
        let scheme = current.place.scheme
        return SkinFamily.all.filter { family in
            if selection.mode == .computer && family.id == .phone { return false }
            // the iPhone's own layout
            if family.id == .duet { return ThemeStore.offersDuet }
            // a family with no look in the scheme worn now is not offered (the worn one stays)
            if family.id != wornFamily && family.variants(for: scheme).isEmpty { return false }
            // Hibou 98 stays hidden until it is worn
            return family.id != .retro98 || wornFamily == .retro98
        }
    }

    private func wear(_ variant: SkinVariant, mode: SkinModeChoice) {
        if selection.mode == .computer {
            let scheme: SkinScheme = mode == .light ? .light : .dark
            themes.choose(variant.skin(scheme), tint: variant.tint, client: client)
        } else {
            themes.update { $0 = $0.choosing(variant, mode: mode) }
        }
    }

    private func setComputer(_ on: Bool) {
        if on {
            themes.update { $0.mode = .computer }
        } else {
            // back to this phone: its own pair, never the computer's skin
            themes.update { $0.mode = .system }
        }
    }

    /// Two family cards a row, each drawn in its variant for this phone now.
    private var familyGrid: some View {
        let shown = families
        let rows = stride(from: 0, to: shown.count, by: 2).map { Array(shown[$0..<min($0 + 2, shown.count)]) }
        let state = current
        return VStack(spacing: 10) {
            ForEach(rows, id: \.first?.id) { row in
                HStack(alignment: .top, spacing: 10) {
                    ForEach(row) { family in
                        let selected = family.id == state.place.family.id
                        let variant = selected ? state.place.variant
                            : (family.variants.first { $0.schemes.contains(state.place.scheme) } ?? family.variants[0])
                        SkinPreviewCard(
                            skin: selected ? state.place.variant.skin(state.place.scheme) : variant.skin(state.place.scheme),
                            look: (selected ? state.place.variant : variant).look(state.place.scheme, depth: depth, texture: texture),
                            title: family.name,
                            tagline: family.tagline,
                            selected: selected,
                            identifier: "skin.family.\(family.id.rawValue)"
                        ) {
                            guard !selected else { return }
                            let mode = ThemeSelection.carry(state.mode, to: variant, worn: state.place.scheme)
                            // Duet needs a Primary Bot: with none, its page asks first and nothing changes before
                            if family.id == .duet { duet.choose(session, from: cards.duet) { wear(variant, mode: mode) } } else { wear(variant, mode: mode) }
                        }
                        .background { if family.id == .duet { DuetCardProbe(cards: cards) } }
                    }
                    if row.count == 1 { Color.clear.frame(maxWidth: .infinity) }
                }
            }
        }
        .padding(.horizontal, 23.17)
    }

    /// Duet's Primary Bot, under the skins: the same page changes it later.
    @ViewBuilder private var duetBotRow: some View {
        if let bot = duet.primary(session).bot {
            SettingsCard {
                Button {
                    Haptics.selection()
                    duet.change(session)
                } label: {
                    HStack(spacing: 12) {
                        DuetFace(bot: bot, size: 34)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Primary Bot").font(Theme.Font.body).foregroundStyle(Theme.textPrimary)
                            Text("Its face is at the top, in Duet").font(Theme.Font.label).foregroundStyle(Theme.textSecondary)
                        }
                        Spacer(minLength: 8)
                        Text(verbatim: bot.name).font(Theme.Font.body).foregroundStyle(Theme.textSecondary).lineLimit(1)
                        Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.textTertiary)
                    }
                    .padding(.horizontal, SettingsMetrics.rowInset)
                    .frame(minHeight: 62)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("duet.primary-bot")
            }
            .padding(.top, 14)
        }
    }

    /// The intensity and texture worn now: the computer's in computer mode, else this phone's.
    private var depth: SkinDepth { selection.mode == .computer ? (selection.computerDepth ?? .accent) : selection.depth }
    private var texture: SkinTexture { selection.mode == .computer ? (selection.computerTexture ?? .none) : selection.texture }

    /// One group of the family's variants as swatches (the desktop's rows:
    /// Colour, Duo-tone, Mood, Edition). The phone's own Black and Dim are
    /// its Variant row.
    private func variantRow(group: SkinVariantGroup, variants: [SkinVariant]) -> some View {
        let state = current
        let title: LocalizedStringKey = state.place.family.id == .phone ? "Variant" : LocalizedStringKey(group.name)
        return HStack(alignment: .center, spacing: 12) {
            Text(title)
                .font(Theme.Font.body)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize()
            Spacer(minLength: 8)
            SwatchFlow(spacing: 8) {
                ForEach(variants) { variant in
                    swatch(variant, state: state)
                }
            }
        }
        .padding(.horizontal, SettingsMetrics.rowInset)
        .padding(.vertical, 10)
        .frame(minHeight: 52)
    }

    private func swatch(_ variant: SkinVariant, state: (place: SkinPlace, mode: SkinModeChoice)) -> some View {
        let selected = variant == state.place.variant
        // the swatch shows the skin of the scheme worn now; only the worn variant can lack it
        let scheme = variant.schemes.contains(state.place.scheme) ? state.place.scheme : (variant.schemes.first ?? .dark)
        let look = variant.look(scheme)
        let palette = look.palette
        let gradient = palette.accentGradient
        let flat = SkinVariants.swatch(skin: look.skin, tint: look.tint) ?? palette.accent
        return Button {
            Haptics.selection()
            guard !selected else { return }
            wear(variant, mode: ThemeSelection.carry(state.mode, to: variant, worn: state.place.scheme))
        } label: {
            ZStack {
                Circle().fill(palette.bg.color)
                Circle().trim(from: 0, to: 0.5)
                    .fill(gradient.count > 1
                          ? AnyShapeStyle(LinearGradient(colors: gradient.map(\.color), startPoint: .topLeading, endPoint: .bottomTrailing))
                          : AnyShapeStyle(flat.color))
                    .rotationEffect(.degrees(-45))
            }
            .frame(width: 26, height: 26)
            .overlay(Circle().strokeBorder(selected ? Theme.accent : Theme.hairline, lineWidth: selected ? 2 : 1))
            .padding(2)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(LocalizedStringKey(variant.name)))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("skin.variant.\(variant.id)")
    }

    /// Intensity: the colour on the accent only, or on every surface (Full).
    private var depthRow: some View {
        pickerRow(title: LocalizedStringKey(SkinDepth.label), value: depth, options: SkinDepth.allCases, name: \.titleKey, identifier: "theme.depth") {
            themes.chooseDepth($0, client: client)
        }
    }

    /// A light texture over the ground of the chat and the list.
    private var textureRow: some View {
        pickerRow(title: LocalizedStringKey(SkinTexture.label), value: texture, options: SkinTexture.allCases, name: \.name, identifier: "theme.texture") {
            themes.chooseTexture($0, client: client)
        }
    }

    private func pickerRow<Value: Hashable & RawRepresentable>(
        title: LocalizedStringKey, value: Value, options: [Value], name: KeyPath<Value, String>, identifier: String,
        choose: @escaping (Value) -> Void
    ) -> some View where Value.RawValue == String {
        HStack(spacing: 12) {
            Text(title)
                .font(Theme.Font.body)
                .foregroundStyle(Theme.textPrimary)
            Spacer(minLength: 8)
            Menu {
                ForEach(options, id: \.self) { option in
                    MenuChoice(option == value, choose: {
                        Haptics.selection()
                        choose(option)
                    }) {
                        Text(LocalizedStringKey(option[keyPath: name]))
                    }
                    .accessibilityIdentifier("\(identifier).\(option.rawValue)")
                }
            } label: {
                HStack(spacing: 4) {
                    Text(LocalizedStringKey(value[keyPath: name]))
                    Image(systemName: "chevron.up.chevron.down").font(.system(size: 11, weight: .semibold))
                }
                .font(Theme.Font.body)
                .foregroundStyle(Theme.textSecondary)
            }
            .accessibilityIdentifier(identifier)
        }
        .padding(.horizontal, SettingsMetrics.rowInset)
        .frame(minHeight: 52)
    }

    /// Light, Dark or Auto, as Background effects' Intensity on the computer.
    /// A mode the variant lacks is disabled; Auto is the phone's own.
    private var modeRow: some View {
        let state = current
        let variant = state.place.variant
        let modes: [SkinModeChoice] = selection.mode == .computer ? [.light, .dark] : SkinModeChoice.allCases
        return HStack(spacing: 12) {
            Text("Mode")
                .font(Theme.Font.body)
                .foregroundStyle(Theme.textPrimary)
            Spacer(minLength: 8)
            Menu {
                ForEach(modes) { mode in
                    MenuChoice(mode == state.mode, choose: { wear(variant, mode: mode) }) {
                        Text(modeTitle(mode))
                    }
                    .disabled(!offers(mode, variant))
                    .accessibilityIdentifier("theme.mode.\(mode.rawValue)")
                }
            } label: {
                HStack(spacing: 4) {
                    Text(modeTitle(state.mode))
                    Image(systemName: "chevron.up.chevron.down").font(.system(size: 11, weight: .semibold))
                }
                .font(Theme.Font.body)
                .foregroundStyle(Theme.textSecondary)
            }
            .accessibilityIdentifier("theme.mode")
        }
        .padding(.horizontal, SettingsMetrics.rowInset)
        .frame(minHeight: 52)
    }

    private func offers(_ mode: SkinModeChoice, _ variant: SkinVariant) -> Bool {
        if mode == .auto { return selection.mode != .computer && variant.followsSystem }
        return variant.schemes.contains(mode == .light ? .light : .dark)
    }

    private func modeTitle(_ mode: SkinModeChoice) -> LocalizedStringKey {
        switch mode {
        case .light: "Light"
        case .dark: "Dark"
        case .auto: "Auto (follow the phone)"
        }
    }
}

/// One skin in the picker: a miniature in its own colours (a header bar, an
/// assistant and a user bubble, an accent button), then its name and tagline.
/// It draws from the skin's palette, never the active one, like the desktop's
/// live `[data-skin]` miniatures.
struct SkinPreviewCard: View {
    @Environment(\.themePalette) var themePalette
    let skin: SkinID
    /// The variant drawn (tint, intensity); nil: the skin's own look.
    var look: SkinLook? = nil
    var title: String? = nil
    var tagline: String? = nil
    let selected: Bool
    var identifier: String?
    let action: () -> Void

    var body: some View {
        let p = look?.palette ?? skin.palette
        Button {
            Haptics.selection()
            action()
        } label: {
            VStack(alignment: .leading, spacing: 0) {
                miniature(p)
                    .frame(height: 74)
                    .clipShape(RoundedRectangle(cornerRadius: Theme.Metric.cardRadius == 0 ? 0 : 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: Theme.Metric.cardRadius == 0 ? 0 : 10, style: .continuous)
                            .strokeBorder(selected ? Theme.accent : Theme.hairline, lineWidth: selected ? 2 : 1)
                    )
                HStack(spacing: 4) {
                    Text(verbatim: title ?? skin.name)
                        .font(Theme.Font.bodyMedium)
                        .foregroundStyle(Theme.textPrimary)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    if selected {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Theme.isDuet ? Theme.accent : Theme.accentText)
                    }
                }
                .padding(.top, 8)
                Text(LocalizedStringKey(tagline ?? skin.tagline))
                    .font(Theme.Font.label)
                    .foregroundStyle(Theme.textSecondary)
                    .lineLimit(6)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 2)
                Spacer(minLength: 0)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.Metric.cardRadius, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: title ?? skin.name))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(identifier ?? "skin.\(skin.rawValue)")
    }

    private func miniature(_ p: SkinPalette) -> some View {
        ZStack(alignment: .topLeading) {
            (p.bevelled ? p.desktop : p.bg).color
                .skinTexture(p.texture, ink: p.textPrimary.uiColor)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 4) {
                    Circle().fill(p.glassFill.color).frame(width: 10, height: 10)
                    Capsule().fill(p.textSecondary.color.opacity(0.6)).frame(width: 30, height: 4)
                    Spacer()
                    Circle()
                        .fill(p.accentGradient.count > 1
                              ? AnyShapeStyle(LinearGradient(colors: p.accentGradient.map(\.color), startPoint: .topLeading, endPoint: .bottomTrailing))
                              : AnyShapeStyle(p.accent.color))
                        .frame(width: 10, height: 10)
                }
                RoundedRectangle(cornerRadius: p.bevelled ? 0 : 6, style: .continuous)
                    .fill(p.bubbleAssistant.color)
                    .frame(width: 70, height: 16)
                    .overlay(alignment: .leading) {
                        Capsule().fill(p.bubbleAssistantText.color).frame(width: 46, height: 3).padding(.leading, 6)
                    }
                HStack {
                    Spacer()
                    RoundedRectangle(cornerRadius: p.bevelled ? 0 : 6, style: .continuous)
                        .fill(p.bubbleUser.color)
                        .frame(width: 52, height: 16)
                        .overlay(alignment: .leading) {
                            Capsule().fill(p.bubbleUserText.color).frame(width: 32, height: 3).padding(.leading, 6)
                        }
                }
            }
            .padding(8)
        }
    }
}

/// Swatches that wrap onto a second line when a row has more than fits
/// (the Colour row has six), right-aligned like the desktop's flex-wrap.
struct SwatchFlow: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let width = rows.map(\.width).max() ?? 0
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.maxX - row.width
            for index in row.items {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y), proposal: .unspecified)
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> [(items: [Int], width: CGFloat, height: CGFloat)] {
        var rows: [(items: [Int], width: CGFloat, height: CGFloat)] = []
        var current: (items: [Int], width: CGFloat, height: CGFloat) = ([], 0, 0)
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            let next = current.items.isEmpty ? size.width : current.width + spacing + size.width
            if next > width, !current.items.isEmpty {
                rows.append(current)
                current = ([index], size.width, size.height)
            } else {
                current = (current.items + [index], next, max(current.height, size.height))
            }
        }
        if !current.items.isEmpty { rows.append(current) }
        return rows
    }
}

private extension SkinDepth {
    /// "Full" is already a key with another sense; the intensity has its own ("Pleine").
    var titleKey: String { self == .full ? "Full (intensity)" : name }
}
