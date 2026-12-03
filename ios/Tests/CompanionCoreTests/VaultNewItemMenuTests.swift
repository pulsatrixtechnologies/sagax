// The iPad vault's "New item" menu (Settings > Vault) lists only what this
// app can open. The desktop leaves out an action that cannot apply, never
// shows it greyed (CredentialsSettings.tsx `vaultMenuActions`); its Import
// and Export open their own windows, which this app does not have.
import Foundation
import XCTest

final class VaultNewItemMenuTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
    }

    /// The menu's entries: from the `Menu {` before its label to the label.
    private func newItemMenu() throws -> String {
        let page = try source("App/Desktop/DesktopSettingsPages2.swift")
        let label = try XCTUnwrap(page.range(of: "} label: { Text(\"vault.new\") }"), "the New item menu is gone")
        let open = try XCTUnwrap(page.range(of: "Menu {", options: .backwards, range: page.startIndex..<label.lowerBound))
        return String(page[open.upperBound..<label.lowerBound])
    }

    func testNoEntryIsDrawnDisabled() throws {
        XCTAssertFalse(try newItemMenu().contains(".disabled("), "an entry that cannot work is left out, never greyed")
    }

    func testImportAndExportStayOutUntilTheAppHasThem() throws {
        let menu = try newItemMenu()
        // every entry opens a screen of its own: the login form, or the vault page that adds a card
        let entries = menu.components(separatedBy: "Button {").dropFirst()
        XCTAssertEqual(entries.count, 2, "Login and Card, the two kinds this app adds")
        XCTAssertTrue(entries.contains { $0.contains("loginEditor = .new") && $0.contains("\"vault.kind.login\"") })
        XCTAssertTrue(entries.contains { $0.contains("managing = true") && $0.contains("\"vault.kind.card\"") })
        // the app has no import and no export of the vault: neither is listed, nor kept as an unused word
        for key in ["vault.menu.import", "vault.menu.export"] {
            XCTAssertFalse(menu.contains(key), "\(key) would lead to a page that has no such action")
            XCTAssertFalse(try source("App/Localizable.xcstrings").contains("\"\(key)\": {"), "\(key) is read by nothing")
        }
    }
}
