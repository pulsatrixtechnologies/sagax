import CompanionCore
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

enum PersonaWardrobe {
    static func characterName(_ character: MascotCharacter) -> String {
        switch character {
        case .owl: AppStrings.localized("Owl")
        case .shape: AppStrings.localized("Shapes")
        case .trombi: AppStrings.localized("Trombi")
        case .bunbu: AppStrings.localized("Bunbu")
        case .shiba: AppStrings.localized("Shiba")
        case .grump: AppStrings.localized("Grump")
        case .ogre: AppStrings.localized("Ogre")
        case .frog: AppStrings.localized("Frog")
        case .crab: AppStrings.localized("Crab")
        }
    }

    static func tierName(_ tier: SkinTier) -> String {
        switch tier {
        case .common: AppStrings.localized("Common")
        case .rare: AppStrings.localized("Rare")
        case .epic: AppStrings.localized("Epic")
        case .legendary: AppStrings.localized("Legendary")
        }
    }

    /// A skin's name (the desktop's `*_SKIN_LABEL`).
    static func skinName(_ character: MascotCharacter, _ id: String) -> String {
        let table: [String: String]
        switch character {
        case .owl: table = PersonaMascotWords.owl
        case .shape: table = PersonaMascotWords.shapeSkin
        case .trombi: table = PersonaMascotWords.trombi
        case .bunbu: table = PersonaMascotWords.bunbu
        case .shiba: table = PersonaMascotWords.shiba
        case .grump: table = PersonaMascotWords.grump
        case .ogre: table = PersonaMascotWords.ogre
        case .frog: table = PersonaMascotWords.frog
        case .crab: table = PersonaMascotWords.crab
        }
        return table[id].map(AppStrings.localized) ?? id.capitalized
    }

    static func shapeName(_ shape: MascotShape) -> String {
        PersonaMascotWords.shape[shape.rawValue].map(AppStrings.localized) ?? shape.rawValue.capitalized
    }

    /// A person's own shape by its name, else "Your own shape" (`ownShapeName`).
    static func ownShapeName(_ def: MascotAvatarDef) -> String {
        let name: String? = switch def {
        case let .own(own): own.name
        case let .engine(engine): engine.name
        }
        return name.flatMap { $0.isEmpty ? nil : $0 } ?? AppStrings.localized("appearance.shape.own")
    }

    /// The bot page's Appearance row value (`appearanceRowValue`, #4162):
    /// Picture when a picture replaces the mascot, else the mascot's name
    /// (the shape's for Shapes).
    static func lookName(_ bot: Bot) -> String {
        let crop = bot.avatarCrop ?? .mascot
        if resolveBotAvatarOutcome(crop: crop, hasUrl: bot.avatarUrl != nil, imageDecoded: true, failed: false) == .flatImage {
            return AppStrings.localized("Picture")
        }
        let look = bot.resolvedMascotLook
        return look.character == .shape ? shapeName(look.shape) : characterName(look.character)
    }
}

/// The desktop's label keys for the skins and the shapes (`MascotLookEditor.tsx`).
enum PersonaMascotWords {
    // generated from MascotLookEditor.tsx's label maps (id: desktop key)
    static let shape: [String: String] = ["circle": "mascot.shape.circle", "bean": "mascot.shape.pebble", "squircle": "mascot.shape.squircle", "pill": "mascot.shape.capsule", "pick": "mascot.shape.triangle", "hexagon": "mascot.shape.hexagon", "cloud": "mascot.shape.cloud", "drop": "mascot.shape.droplet", "pumpkin": "mascot.shape.pumpkin", "egg": "mascot.shape.egg", "gem": "mascot.shape.gem", "wedge": "mascot.shape.wedge", "diamond": "mascot.shape.diamond", "star": "mascot.shape.star", "clover": "mascot.shape.clover", "flower": "mascot.shape.flower", "blossom": "mascot.shape.blossom", "cat": "mascot.shape.cat", "ghost": "mascot.shape.ghost", "jellyfish": "mascot.shape.jellyfish", "axolotl": "mascot.shape.axolotl", "puff": "mascot.shape.puff", "pin": "mascot.shape.pin", "marker": "mascot.shape.marker", "sprite": "mascot.shape.sprite", "flask": "mascot.shape.flask", "tube": "mascot.shape.tube", "potion": "mascot.shape.potion", "chomp": "mascot.shape.chomp", "nibble": "mascot.shape.nibble", "shield": "mascot.shape.shield", "bubble": "mascot.shape.bubble", "pad": "mascot.shape.pad", "cup": "mascot.shape.cup", "bulb": "mascot.shape.bulb", "say": "mascot.shape.say", "sprout": "mascot.shape.sprout", "tin": "mascot.shape.tin", "tome": "mascot.shape.tome", "ship": "mascot.shape.ship", "brain": "mascot.shape.brain", "bull": "mascot.shape.bull", "bunny": "mascot.shape.bunny", "camera": "mascot.shape.camera", "magnifier": "mascot.shape.magnifier", "paint-brush": "mascot.shape.paint-brush", "palette": "mascot.shape.palette", "witch-hat": "mascot.shape.witch-hat", "barbell": "mascot.shape.barbell", "watering-can": "mascot.shape.watering-can"]
    static let shapeSkin: [String: String] = ["plain": "mascot.shapeSkin.clay", "pastel": "mascot.shapeSkin.pastel", "glossy": "mascot.shapeSkin.glossy", "night": "mascot.shapeSkin.night", "outline": "mascot.shapeSkin.outline", "gold": "mascot.shapeSkin.gold", "neon": "mascot.shapeSkin.neon", "chrome": "mascot.shapeSkin.chrome", "crystal": "mascot.shapeSkin.crystal", "circuit": "mascot.shapeSkin.circuit", "holo": "mascot.shapeSkin.holo", "molten": "mascot.shapeSkin.molten", "galaxy": "mascot.shapeSkin.galaxy"]
    static let trombi: [String: String] = ["classic": "mascot.trombiSkin.classic", "retro98": "mascot.trombiSkin.retro98", "gold": "mascot.trombiSkin.gold", "neon": "mascot.trombiSkin.neon", "chrome": "mascot.trombiSkin.chrome", "glitch": "mascot.trombiSkin.glitch", "holo": "mascot.trombiSkin.holo", "molten": "mascot.trombiSkin.molten"]
    static let bunbu: [String: String] = ["plain": "mascot.bunbuSkin.plain", "pastel": "mascot.bunbuSkin.pastel", "night": "mascot.bunbuSkin.night", "plush": "mascot.bunbuSkin.plush", "velvet": "mascot.bunbuSkin.velvet", "gold": "mascot.bunbuSkin.gold", "neon": "mascot.bunbuSkin.neon", "chrome": "mascot.bunbuSkin.chrome", "crystal": "mascot.bunbuSkin.crystal", "holo": "mascot.bunbuSkin.holo", "galaxy": "mascot.bunbuSkin.galaxy", "molten": "mascot.bunbuSkin.molten"]
    static let shiba: [String: String] = ["plain": "mascot.shibaSkin.plain", "cream": "mascot.shibaSkin.cream", "blacktan": "mascot.shibaSkin.blacktan", "red": "mascot.shibaSkin.red", "sesame": "mascot.shibaSkin.sesame", "white": "mascot.shibaSkin.white", "retro98": "mascot.shibaSkin.retro98", "gold": "mascot.shibaSkin.gold", "neon": "mascot.shibaSkin.neon", "chrome": "mascot.shibaSkin.chrome", "glitch": "mascot.shibaSkin.glitch", "holo": "mascot.shibaSkin.holo", "molten": "mascot.shibaSkin.molten"]
    static let grump: [String: String] = ["plain": "mascot.grumpSkin.plain", "tuxedo": "mascot.grumpSkin.tuxedo", "calico": "mascot.grumpSkin.calico", "tabby": "mascot.grumpSkin.tabby", "siamese": "mascot.grumpSkin.siamese", "retro98": "mascot.grumpSkin.retro98", "gold": "mascot.grumpSkin.gold", "void": "mascot.grumpSkin.void", "neon": "mascot.grumpSkin.neon", "chrome": "mascot.grumpSkin.chrome", "glitch": "mascot.grumpSkin.glitch", "holo": "mascot.grumpSkin.holo", "molten": "mascot.grumpSkin.molten"]
    static let ogre: [String: String] = ["plain": "mascot.ogreSkin.plain", "swamp": "mascot.ogreSkin.swamp", "moss": "mascot.ogreSkin.moss", "stone": "mascot.ogreSkin.stone", "lava": "mascot.ogreSkin.lava", "armor": "mascot.ogreSkin.armor", "retro98": "mascot.ogreSkin.retro98", "gold": "mascot.ogreSkin.gold", "neon": "mascot.ogreSkin.neon", "chrome": "mascot.ogreSkin.chrome", "glitch": "mascot.ogreSkin.glitch", "holo": "mascot.ogreSkin.holo", "molten": "mascot.ogreSkin.molten"]
    static let frog: [String: String] = ["plain": "mascot.frogSkin.plain", "leaf": "mascot.frogSkin.leaf", "tree": "mascot.frogSkin.tree", "poison": "mascot.frogSkin.poison", "bullfrog": "mascot.frogSkin.bullfrog", "ghost": "mascot.frogSkin.ghost", "retro98": "mascot.frogSkin.retro98", "gold": "mascot.frogSkin.gold", "neon": "mascot.frogSkin.neon", "chrome": "mascot.frogSkin.chrome", "glitch": "mascot.frogSkin.glitch", "holo": "mascot.frogSkin.holo", "molten": "mascot.frogSkin.molten"]
    static let crab: [String: String] = ["plain": "mascot.crabSkin.plain", "coral": "mascot.crabSkin.coral", "sand": "mascot.crabSkin.sand", "ink": "mascot.crabSkin.ink", "mint": "mascot.crabSkin.mint", "gold": "mascot.crabSkin.gold", "pearl": "mascot.crabSkin.pearl", "neon": "mascot.crabSkin.neon", "chrome": "mascot.crabSkin.chrome", "crystal": "mascot.crabSkin.crystal", "circuit": "mascot.crabSkin.circuit", "holo": "mascot.crabSkin.holo", "molten": "mascot.crabSkin.molten", "galaxy": "mascot.crabSkin.galaxy"]
    static let owl: [String: String] = ["none": "mascot.skin.classic", "snowy": "mascot.skin.snowy", "barn": "mascot.skin.barn", "carbon": "mascot.skin.carbon", "gold": "mascot.skin.gold", "frost": "mascot.skin.frost", "neon": "mascot.skin.neon", "lightning": "mascot.skin.lightning", "chrome": "mascot.skin.chrome", "inferno": "mascot.skin.inferno", "holo": "mascot.skin.holo", "galaxy": "mascot.skin.galaxy", "spirit": "mascot.skin.spirit"]
}

// MARK: - Picker

struct PersonaAppearancePane: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    let bot: Bot
    let resumed: BotAppearanceSnapshot?
    let requestImport: (MascotAppearanceImport, BotAppearanceSnapshot) -> Void
    @Binding var photo: PhotosPickerItem?
    @Binding var document: URL?
    @Binding var frameEdit: BotProfileEdit?

    private enum Tab: String, CaseIterable {
        case bot, characters, generate, upload
    }

    @State private var tab: Tab?
    @State private var opened: BotAppearanceSnapshot?
    @State private var unlocks: MascotUnlocks = .lockedUntilLoaded
    @State private var config: ConfigStatus?
    @State private var busy = false
    @State private var skinsOpen = false
    @State private var pendingColor: Color?
    @State private var direction = ""
    @State private var definition = ""
    @State private var generated: MascotAvatarDef?

    private static let palette = [
        ["white", "brown", "red", "orange", "amber", "yellow"],
        ["green", "teal", "blue", "violet", "pink", "grey"]
    ]

    private var current: Bot { session.state.bot(bot.id) ?? bot }
    private var look: CompleteMascotLook { current.resolvedMascotLook }
    private var skin: MascotSkin { current.resolvedMascotSkin }
    private var color: String { look.engine?.bodyColor ?? current.color }
    private var picture: Bool { current.avatarUrl != nil && (current.avatarCrop ?? .mascot) != .mascot }
    private var canGeneratePicture: Bool {
        session.surfaceGate.allows(.botAvatarGenerate, bot: current) && config?.imageGen?.configured == true
    }
    private var canGenerate: Bool { session.profileClient != nil }
    private var activeTab: Tab { tab ?? (look.character == .shape ? .bot : .characters) }
    private var shapesLocked: Bool { unlocks.characterLocked(.shape, current: look.character) }
    private var ownShape: MascotAvatarDef? {
        guard let definition = look.avatarDef, ShapeEngineStill.bakedShape(look.shape, avatarDef: definition) == nil else { return nil }
        return definition
    }

    var body: some View {
        VStack(spacing: 0) {
            if picture { pictureNotice }
            tabRow
            tabContent
        }
        .frame(idealWidth: 400, maxWidth: 400)
        .background(theme.raised)
        .disabled(busy)
        .overlay(alignment: .bottomTrailing) {
            if busy { ProgressView().padding(8).allowsHitTesting(false) }
        }
        .onAppear {
            if opened == nil {
                opened = resumed ?? BotAppearanceSnapshot(bot: current)
                if resumed != nil { tab = .upload }
            }
        }
        .task {
            if session.isDemo {
                unlocks = .demo
            } else if !session.surfaceGate.allows(.characterExtras) {
                unlocks = .nothingLocked
            } else if session.surfaceGate.allows(.achievements), let client = session.profileClient,
                      let earned = try? await client.mascotUnlocks() {
                unlocks = earned
            }
            config = await session.configStatus()
        }
        .task(id: photo) {
            guard let item = photo else { return }
            run { await upload(item) }
        }
        .task(id: document) {
            guard let url = document else { return }
            document = nil
            importDefinition(url)
        }
        .task(id: frameEdit) {
            guard let change = frameEdit else { return }
            frameEdit = nil
            save(change)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("persona-appearance")
    }

    @ViewBuilder private var tabContent: some View {
        switch activeTab {
        case .bot, .characters:
            tiles
            Divider()
            finishes
            if look.character != .trombi {
                Divider()
                colors
            }
        case .generate:
            ScrollView { generateForm.padding(12) }
                .frame(height: 250)
        case .upload:
            ScrollView { uploadForm.padding(12) }
                .frame(height: 250)
        }
    }

    private var tabRow: some View {
        HStack(spacing: 2) {
            ForEach(Tab.allCases.filter { $0 != .generate || canGenerate }, id: \.self) { item in
                pill(tabName(item), selected: item == activeTab) {
                    tab = item
                    skinsOpen = false
                }
                .accessibilityIdentifier("persona-appearance.tab.\(item.rawValue)")
            }
            Spacer(minLength: 0)
            pill(AppStrings.localized("Reset")) {
                guard let opened else { return }
                save(opened.restoration(from: current))
            }
            .disabled(opened == nil || opened == BotAppearanceSnapshot(bot: current))
            .accessibilityIdentifier("persona-appearance.reset")
        }
        .padding(.horizontal, 8)
    }

    private func tabName(_ tab: Tab) -> String {
        switch tab {
        case .bot: AppStrings.localized("Bot")
        case .characters: AppStrings.localized("mascotPicker.tab.characters")
        case .generate: AppStrings.localized("mascotPicker.tab.generate")
        case .upload: AppStrings.localized("mascotPicker.tab.upload")
        }
    }

    private var pictureNotice: some View {
        HStack(spacing: 8) {
            Text(verbatim: AppStrings.localized("This bot shows a picture instead of its mascot."))
                .font(theme.font(12))
                .foregroundStyle(theme.inkSecondary)
            Spacer(minLength: 0)
            pill(AppStrings.localized("Use the mascot")) { save(BotProfileEdit(avatarCrop: .mascot)) }
                .accessibilityIdentifier("persona-appearance.use-mascot")
        }
        .padding(.horizontal, 12)
    }

    private var tiles: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(minimum: 44), spacing: 3), count: 5), spacing: 3) {
                    if activeTab == .bot {
                        ForEach(MascotShape.allCases, id: \.self) { shape in
                            let next = shapeLook(shape)
                            tile(look: next, title: PersonaWardrobe.shapeName(shape),
                                 id: "shape.\(shape.rawValue)",
                                 selected: look.character == .shape && ownShape == nil && look.shape == shape,
                                 locked: shapesLocked) {
                                let pumpkin = shape == .pumpkin && (look.character != .shape || look.shape != shape)
                                    && [.plain, .pastel, .glossy, .outline, .crystal].contains(look.shapeSkin)
                                save(BotProfileEdit(color: pumpkin ? "orange" : nil, mascotLook: next.stored))
                            }
                        }
                        if let ownShape {
                            let next = shapeLook(look.shape, definition: ownShape)
                            tile(look: next, title: PersonaWardrobe.ownShapeName(ownShape), id: "shape.own",
                                 selected: look.character == .shape, locked: shapesLocked) {
                                save(BotProfileEdit(mascotLook: next.stored))
                            }
                        }
                    } else {
                        ForEach(unlocks.listedCharacters(current: look.character).filter { $0 != .shape }, id: \.self) { character in
                            let next = characterLook(character)
                            tile(look: next, title: PersonaWardrobe.characterName(character), id: "character.\(character.rawValue)",
                                 selected: look.character == character,
                                 locked: unlocks.characterLocked(character, current: look.character)) {
                                save(BotProfileEdit(mascotLook: next.stored))
                            }
                        }
                    }
                }
                .padding(8)
            }
            .frame(height: activeTab == .bot ? 222 : 128)
            .task(id: activeTab) {
                if activeTab == .bot, look.character == .shape {
                    reader.scrollTo(ownShape == nil ? "shape.\(look.shape.rawValue)" : "shape.own", anchor: .center)
                }
            }
        }
    }

    private func tile(look preview: CompleteMascotLook, title: String, id: String, selected: Bool,
                      locked: Bool, action: @escaping () -> Void) -> some View {
        Button {
            guard !locked && !selected else { return }
            action()
        } label: {
            MascotCharacterView(look: preview, color: current.color, skin: skin, size: 49, hd: false)
                .grayscale(locked ? 1 : 0)
                .opacity(locked ? 0.55 : 1)
                .frame(maxWidth: .infinity)
                .frame(height: 54)
                .background(selected ? theme.control : .clear, in: RoundedRectangle(cornerRadius: 10))
                .overlay(alignment: .topTrailing) {
                    if locked {
                        Image(systemName: "lock.fill")
                            .font(theme.font(9))
                            .foregroundStyle(theme.inkSecondary)
                            .padding(4)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: title))
        .accessibilityHint(Text(verbatim: locked ? lockHint(preview.character) : ""))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("persona-appearance.\(id)")
        .id(id)
    }

    private var finishes: some View {
        HStack(spacing: 2) {
            if look.character == .shape {
                ForEach(["flat", "fluffy", "glass"], id: \.self) { material in
                    pill(AppStrings.localized("appearance.material.\(material)"), selected: (look.engine?.material ?? "flat") == material) {
                        editEngine { $0.material = material == "flat" ? nil : material }
                    }
                    .accessibilityIdentifier("persona-appearance.material.\(material)")
                }
            }
            pill(AppStrings.localized("mascotPicker.skins"), selected: skinsOpen) { skinsOpen.toggle() }
                .accessibilityIdentifier("persona-appearance.skins")
                .popover(isPresented: $skinsOpen, arrowEdge: .top) {
                    skinList
                        .desktopPopoverOnCompact()
                }
            Spacer(minLength: 0)
            if look.character == .shape {
                mood("neutral", symbol: "eyes")
                mood("happy", symbol: "face.smiling")
            }
        }
        .padding(.horizontal, 8)
    }

    private func mood(_ value: String, symbol: String) -> some View {
        Button {
            editEngine { $0.mood = value == "neutral" ? nil : value }
        } label: {
            Image(systemName: symbol)
                .font(theme.font(15))
                .foregroundStyle(theme.ink)
                .frame(width: 44, height: 44)
                .background((look.engine?.mood ?? "neutral") == value ? theme.control : .clear, in: Capsule())
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: AppStrings.localized("appearance.mood.\(value)")))
        .accessibilityAddTraits((look.engine?.mood ?? "neutral") == value ? .isSelected : [])
        .accessibilityIdentifier("persona-appearance.mood.\(value)")
    }

    private var skinList: some View {
        let character = look.character
        let selected = character == .owl ? skin.rawValue : look.skinID(character) ?? ""
        let ids = CompleteMascotLook.skinIDs(character)
        return ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(SkinTier.allCases, id: \.self) { tier in
                    let entries = ids.filter { MascotUnlocks.tier(character, skin: $0) == tier }
                    if !entries.isEmpty {
                        Text(verbatim: PersonaWardrobe.tierName(tier))
                            .font(theme.font(12, .medium))
                            .foregroundStyle(theme.inkSecondary)
                        ForEach(entries, id: \.self) { id in
                            skinRow(id, character: character, selected: selected)
                        }
                    }
                }
            }
            .padding(12)
        }
        .frame(idealWidth: 280, idealHeight: 270)
        .background(theme.raised)
    }

    private func skinRow(_ id: String, character: MascotCharacter, selected: String) -> some View {
        let locked = unlocks.skinLocked(character, skin: id, current: selected)
        var preview = look
        preview.setSkin(id, for: character)
        if character == .shape { preview.engine?.material = nil }
        let previewSkin = character == .owl ? (MascotSkin(rawValue: id) ?? .none) : skin
        return Button {
            guard !locked else { return }
            save(character == .owl ? BotProfileEdit(mascotSkin: previewSkin) : BotProfileEdit(mascotLook: preview.stored))
        } label: {
            HStack(spacing: 8) {
                MascotCharacterView(look: preview, color: current.color, skin: previewSkin, size: 32, hd: false)
                    .opacity(locked ? 0.55 : 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: PersonaWardrobe.skinName(character, id))
                        .font(theme.font(13))
                    if locked {
                        Text(verbatim: lockHint(character, skin: id))
                            .font(theme.font(11))
                            .foregroundStyle(theme.inkSecondary)
                    }
                }
                Spacer(minLength: 0)
                if locked || (id == selected && (look.engine?.material ?? "flat") == "flat") {
                    Image(systemName: locked ? "lock.fill" : "checkmark")
                }
            }
            .foregroundStyle(theme.ink)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("persona-appearance.skin.\(id)")
    }

    private var colors: some View {
        VStack(spacing: 0) {
            ForEach(Self.palette.indices, id: \.self) { row in
                HStack(spacing: 0) {
                    ForEach(Self.palette[row], id: \.self) { name in
                        swatch(name)
                    }
                    if row == 1 {
                        ColorPicker(selection: Binding(get: { MausPalette.color(color) }, set: pickCustomColor), supportsOpacity: false) {
                            Text(verbatim: AppStrings.localized("mascotPicker.color.custom"))
                        }
                        .labelsHidden()
                        .frame(width: 44, height: 44)
                        .accessibilityIdentifier("persona-appearance.color.custom")
                    }
                }
            }
        }
        .padding(.horizontal, 4)
    }

    private func swatch(_ name: String) -> some View {
        let selected = look.engine?.bodyColor == nil && current.color == name
        return Button {
            var next = look
            next.engine?.bodyColor = nil
            save(BotProfileEdit(color: name, mascotLook: look.engine?.bodyColor == nil ? nil : next.stored))
        } label: {
            Circle().fill(MausPalette.color(name))
                .frame(width: 22, height: 22)
                .overlay(Circle().strokeBorder(theme.hairlineWeak))
                .padding(3)
                .overlay(Circle().strokeBorder(selected ? theme.ink : .clear))
                .frame(minWidth: 40, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: AppStrings.localized("mascotPicker.color.\(name)")))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("persona-appearance.color.\(name)")
    }

    private func pickCustomColor(_ color: Color) {
        guard !busy else {
            pendingColor = color
            return
        }
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        guard UIColor(color).getRed(&red, green: &green, blue: &blue, alpha: &alpha) else { return }
        let rgb = [red, green, blue].map { Int((min(1, max(0, $0)) * 255).rounded()) }
        let hex = String(format: "#%02x%02x%02x", rgb[0], rgb[1], rgb[2])
        let named = MausColors.hex.keys.sorted().min { colorDistance(MausColors.hex[$0], rgb) < colorDistance(MausColors.hex[$1], rgb) }
        var next = look
        var engine = look.engine ?? MascotLook.EngineSettings()
        engine.bodyColor = (named.flatMap { MausColors.hex[$0]?.lowercased() } == hex) ? nil : hex
        next.engine = engine
        save(BotProfileEdit(color: named, mascotLook: next.stored))
    }

    private func colorDistance(_ hex: String?, _ rgb: [Int]) -> Int {
        guard let hex, let value = Int(hex.dropFirst(), radix: 16) else { return Int.max }
        let components = [value >> 16, (value >> 8) & 255, value & 255]
        return zip(components, rgb).reduce(0) { sum, pair in
            let delta = pair.0 - pair.1
            return sum + delta * delta
        }
    }

    private var generateForm: some View {
        VStack(alignment: .leading, spacing: 8) {
            field("mascotPicker.add.describe", text: $direction)
                .accessibilityIdentifier("avatar-generate-prompt")
            pill(AppStrings.localized("mascotPicker.tab.generate")) {
                guard let client = session.profileClient else { return }
                run {
                    do {
                        generated = try await client.generateShapeAvatar(botId: current.id, direction: direction)
                    } catch { session.actionError = error.localizedDescription }
                }
            }
            .disabled(shapesLocked || direction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            if let generated {
                HStack {
                    MascotCharacterView(look: shapeLook(look.shape, definition: generated), color: current.color, size: 52)
                    pill(AppStrings.localized("mascotPicker.add.keep")) { applyDefinition(generated) }
                }
            }
            if canGeneratePicture {
                pill(AppStrings.localized("Generate a picture")) {
                    run {
                        if await session.generateAvatar(prompt: String(direction.prefix(400)), for: current) != nil { tab = .upload }
                    }
                }
                .disabled(direction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityIdentifier("character-photo-generate")
            }
        }
    }

    private var uploadForm: some View {
        VStack(alignment: .leading, spacing: 8) {
            field("mascotPicker.add.definition", text: $definition)
            HStack {
                pill(AppStrings.localized("mascotPicker.add.import")) { applyDefinitionText(definition) }
                    .disabled(definition.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                pill(AppStrings.localized("mascotPicker.add.chooseFile")) { chooseSource(.definition) }
            }
            .disabled(shapesLocked)
            Divider()
            pill(AppStrings.localized("Choose a picture")) { chooseSource(.picture) }
            .accessibilityIdentifier("character-photo-upload")
            if current.avatarUrl != nil {
                HStack {
                    pill(AppStrings.localized("Frame")) { chooseSource(.framing) }
                        .accessibilityIdentifier("character-photo-frame")
                    pill(AppStrings.localized("Use the character")) {
                        save(BotProfileEdit(avatarCrop: .mascot, avatarUrl: .clear))
                    }
                    .accessibilityIdentifier("character-photo-remove")
                }
                Picker(String(localized: "Shape"), selection: Binding(get: { picture ? current.avatarCrop ?? .circle : .mascot }, set: {
                    save(BotProfileEdit(avatarCrop: $0))
                })) {
                    if !picture { Text("Mascot").tag(AvatarCrop.mascot) }
                    Text("Circle").tag(AvatarCrop.circle)
                    Text("Rounded").tag(AvatarCrop.rounded)
                    Text("Square").tag(AvatarCrop.square)
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("avatar-shape")
            }
        }
    }

    private func field(_ title: String, text: Binding<String>) -> some View {
        TextField(AppStrings.localized(title), text: text, axis: .vertical)
            .lineLimit(2...4)
            .font(theme.font(13))
            .padding(8)
            .background(theme.inset, in: RoundedRectangle(cornerRadius: 8))
    }

    private func pill(_ title: String, selected: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(verbatim: title)
                .font(theme.font(13, .medium))
                .lineLimit(1)
                .minimumScaleFactor(0.72)
                .foregroundStyle(selected ? theme.ink : theme.inkSecondary)
                .padding(.horizontal, 5)
                .frame(minHeight: 32)
                .background(selected ? theme.control : .clear, in: Capsule())
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func characterLook(_ character: MascotCharacter) -> CompleteMascotLook {
        var next = look
        next.character = character
        return next
    }

    private func shapeLook(_ shape: MascotShape, definition: MascotAvatarDef? = nil) -> CompleteMascotLook {
        var next = characterLook(.shape)
        next.shape = shape
        next.avatarDef = definition
        return next
    }

    private func chooseSource(_ source: MascotAppearanceImport) {
        requestImport(source, opened ?? BotAppearanceSnapshot(bot: current))
    }

    private func importDefinition(_ url: URL) {
        do {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let file = try FileHandle(forReadingFrom: url)
            defer { try? file.close() }
            guard let data = try file.read(upToCount: 256 * 1024 + 1),
                  data.count <= 256 * 1024, let text = String(data: data, encoding: .utf8) else {
                session.actionError = AppStrings.localized("appearance.shape.pasteReason.json")
                return
            }
            applyDefinitionText(text)
        } catch {
            session.actionError = error.localizedDescription
        }
    }

    private func applyDefinitionText(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let json = trimmed.firstIndex(of: "{").flatMap { first in
            trimmed.lastIndex(of: "}").flatMap { last in last > first ? String(trimmed[first...last]) : nil }
        } ?? trimmed
        guard let parsed = try? JSONDecoder().decode(MascotAvatarDef.self, from: Data(json.utf8)) else {
            session.actionError = AppStrings.localized("appearance.shape.pasteReason.json")
            return
        }
        applyDefinition(parsed)
    }

    private func applyDefinition(_ definition: MascotAvatarDef) {
        run {
            if await edit(BotProfileEdit(mascotLook: shapeLook(look.shape, definition: definition).stored)) {
                tab = .bot
            }
        }
    }

    private func editEngine(_ mutate: (inout MascotLook.EngineSettings) -> Void) {
        var next = look
        var settings = next.engine ?? MascotLook.EngineSettings()
        mutate(&settings)
        next.engine = settings
        save(BotProfileEdit(mascotLook: next.stored))
    }

    private func lockHint(_ character: MascotCharacter, skin: String? = nil) -> String {
        guard let achievement = unlocks.lockAchievement(character, skin: skin) else { return "" }
        let name = achievement.hidden ? String(localized: "Secret achievement") : achievement.name.resolved(AchievementLanguage.current)
        return String(localized: "Unlock: \(name)")
    }

    private func run(_ operation: @escaping @MainActor () async -> Void) {
        guard !busy else { return }
        busy = true
        Task {
            await operation()
            busy = false
            if let next = pendingColor {
                pendingColor = nil
                pickCustomColor(next)
            }
        }
    }

    private func save(_ change: BotProfileEdit) {
        run { _ = await edit(change) }
    }

    private func edit(_ change: BotProfileEdit) async -> Bool {
        guard let client = session.profileClient else { return false }
        do {
            session.applyProfileBot(try await client.editBot(botId: bot.id, edit: change))
            return true
        } catch {
            session.actionError = error.localizedDescription
            return false
        }
    }

    private func upload(_ item: PhotosPickerItem) async {
        defer { photo = nil }
        guard let data = try? await item.loadTransferable(type: Data.self) else { return }
        guard let mime = avatarImageMIME(data) else {
            session.actionError = String(localized: "Choose a PNG, JPEG, GIF, or WebP image.")
            return
        }
        guard data.count <= 10 * 1_024 * 1_024 else {
            session.actionError = String(localized: "That image is larger than 10 MB.")
            return
        }
        let crop = picture ? (current.avatarCrop ?? .circle) : .circle
        _ = await session.uploadAvatar(data, mime: mime, for: current, crop: crop)
    }
}

enum MascotAppearanceImport { case picture, definition, framing }

private struct MascotAppearancePresenter: ViewModifier {
    @EnvironmentObject private var session: Session
    let bot: Bot
    @Binding var isPresented: Bool

    @State private var openingSnapshot: BotAppearanceSnapshot?
    @State private var choosingSource = false
    @State private var photosOpen = false
    @State private var filesOpen = false
    @State private var frameOpen = false
    @State private var photo: PhotosPickerItem?
    @State private var document: URL?
    @State private var frameEdit: BotProfileEdit?

    func body(content: Content) -> some View {
        content.popover(isPresented: $isPresented, attachmentAnchor: .rect(.bounds), arrowEdge: .top) {
            PersonaAppearancePane(bot: bot, resumed: openingSnapshot, requestImport: openSource,
                                  photo: $photo, document: $document, frameEdit: $frameEdit)
                .id(bot.id)
                .desktopPopoverOnCompact()
        }
        .photosPicker(isPresented: $photosOpen, selection: $photo, matching: .images)
        .fileImporter(isPresented: $filesOpen, allowedContentTypes: [.json]) { result in
            switch result {
            case let .success(url): document = url
            case let .failure(error): session.actionError = error.localizedDescription
            }
        }
        .themedSheet(isPresented: $frameOpen, onDismiss: resumePicker) {
            PictureFramingSheet(bot: session.state.bot(bot.id) ?? bot) { zoom, x, y in
                frameEdit = BotProfileEdit(avatarZoom: zoom, avatarFocusX: x, avatarFocusY: y)
            }
        }
        .onValueChange(of: photosOpen) { open in if !open { resumePicker() } }
        .onValueChange(of: filesOpen) { open in if !open { resumePicker() } }
        .onValueChange(of: isPresented) { open in
            if !open && !choosingSource { openingSnapshot = nil }
        }
    }

    /// The system pickers present from the mascot's host after the popover
    /// has dismissed. The same opening snapshot follows the return to Upload.
    private func openSource(_ source: MascotAppearanceImport, snapshot: BotAppearanceSnapshot) {
        guard !choosingSource else { return }
        openingSnapshot = snapshot
        choosingSource = true
        isPresented = false
        Task {
            try? await Task.sleep(nanoseconds: 450_000_000)
            switch source {
            case .picture: photosOpen = true
            case .definition: filesOpen = true
            case .framing: frameOpen = true
            }
        }
    }

    private func resumePicker() {
        guard choosingSource else { return }
        Task {
            try? await Task.sleep(nanoseconds: 450_000_000)
            choosingSource = false
            isPresented = true
        }
    }
}

extension View {
    func mascotAppearancePopover(bot: Bot, isPresented: Binding<Bool>) -> some View {
        modifier(MascotAppearancePresenter(bot: bot, isPresented: isPresented))
    }
}
