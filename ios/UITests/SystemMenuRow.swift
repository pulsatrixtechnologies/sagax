import XCTest

/// A row of one of the system's menus, found the way the running iOS shows
/// it (#10639).
///
/// Up to iOS 26 a menu row carried the accessibility identifier of its SwiftUI
/// button. iOS 27 draws the menu as a collection view: each row is a cell
/// holding a button named by its title, and the label's symbol is an image
/// named by that symbol. The button's own identifier is not passed on. So a
/// row is looked up by its identifier first, then by what the system draws:
/// its symbol (the same in every language), its place for the account header
/// (a photo and the person's name), or its English title for a row that must
/// not be there.
@MainActor
struct SystemMenuRow {
    private enum Drawing {
        /// The first row of the menu.
        case first
        /// The SF Symbol of the row's label.
        case symbol(String)
        /// The row's title, with the app launched in English.
        case title(String)
    }

    /// Keep in step with `HomeAccountMenuItems.symbol` and `HomeAppsMenuItems`.
    private static let drawings: [String: Drawing] = [
        "account-menu.header": .first,
        "account-menu.archivedBots": .symbol("archivebox"),
        "account-menu.settings": .symbol("gearshape"),
        "account-menu.releaseNotes": .symbol("scroll"),
        "account-menu.about": .symbol("info.circle"),
        "account-menu.help": .symbol("questionmark.circle"),
        "home-apps.templates": .symbol("square.on.square"),
        "home-apps.connectApps": .symbol("puzzlepiece.extension"),
        "home-apps.updates": .symbol("tray"),
        // moved into My profile (#6476): asserted absent
        "account-menu.teamMap": .title("Team map"),
        "account-menu.automations": .title("Automations"),
        "account-menu.memory": .title("Memory"),
    ]

    /// The row by its identifier, where the system still passes it on.
    private let named: XCUIElement
    /// The row as iOS 27 draws it; nil for an identifier this file does not know.
    private let drawn: XCUIElement?

    init(_ identifier: String, in app: XCUIApplication) {
        named = app.buttons[identifier]
        let rows = app.collectionViews.buttons
        switch Self.drawings[identifier] {
        case .first?: drawn = app.collectionViews.cells.firstMatch.buttons.firstMatch
        case let .symbol(name)?: drawn = rows.containing(.image, identifier: name).firstMatch
        case let .title(words)?: drawn = rows[words].firstMatch
        case nil: drawn = nil
        }
    }

    private var found: XCUIElement {
        if !named.exists, let drawn, drawn.exists { return drawn }
        return named
    }

    var exists: Bool { found.exists }
    var frame: CGRect { found.frame }

    func waitForExistence(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while !exists, Date() < deadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        return exists
    }

    func tap() { found.tap() }
}

extension XCUIApplication {
    /// A row of an open system menu, by the identifier its button carries in
    /// the app (`account-menu.settings`, `account-menu.header`).
    @MainActor
    func menuRow(_ identifier: String) -> SystemMenuRow {
        SystemMenuRow(identifier, in: self)
    }
}
