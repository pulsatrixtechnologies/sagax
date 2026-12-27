// The app icons of Settings > Appearance > App icon: the desktop's choices
// (AppIconCatalog.swift, generated from src/lib/app-icon-choices.ts) and the
// desktop's lock rule for them (appIconLock, src/lib/achievements.ts).
// The person's Primary Bot and an uploaded picture are the two desktop
// choices iOS cannot offer: it only shows icons that ship in the app.

public struct AppIconChoice: Identifiable, Hashable, Sendable {
    /// The desktop's id (`sagax`, `owl:snowy`).
    public let id: String
    /// The desktop's locale key, read from the AppIcons string table.
    public let nameKey: String
    /// The alternate icon's name in the bundle; nil is the app's own icon.
    public let iconName: String?
    /// The picker's thumbnail in the asset catalog.
    public let previewName: String
    /// The mascot the icon draws, and its skin: locked while they are.
    public let character: MascotCharacter?
    public let skin: String?

    /// The choice the system shows now. A name no choice carries (a newer
    /// build's) reads as the default.
    public static func shown(iconName: String?) -> AppIconChoice {
        all.first { $0.iconName == iconName } ?? all[0]
    }

    /// Locked while an achievement rewards the icon and is not earned, or
    /// while the mascot or the skin it draws is locked.
    public func unlocked(_ unlocks: MascotUnlocks) -> Bool {
        let reward = "appIcon:\(id)"
        if unlocks.enforced, Self.rewarded.contains(reward), !unlocks.keys.contains(reward) { return false }
        guard let character else { return true }
        if unlocks.onlyOwl, character != .owl { return false }
        guard let skin else { return unlocks.characterUnlocked(character) }
        return unlocks.skinUnlocked(character, skin: skin)
    }

    /// The picker's tiles: a locked icon stays out, except the one in use.
    public static func offered(_ unlocks: MascotUnlocks, current: String) -> [AppIconChoice] {
        all.filter { $0.id == current || $0.unlocked(unlocks) }
    }

    private static let rewarded: Set<String> = Set(
        AchievementDefinition.catalog.flatMap(\.rewards).map(\.key).filter { $0.hasPrefix("appIcon:") }
    )
}
