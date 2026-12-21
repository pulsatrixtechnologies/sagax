// The one "+ Add" of Connect apps (#6161): the ids it lists per kind, the
// desktop's `addByKind` in PluginsPanelView.tsx. An entry is listed only
// where it opens a screen that works: the server form is the app's own, so
// its entry appears only where the person's own connections can be read.
import XCTest
@testable import CompanionCore

final class ConnectAppsAddMenuTests: XCTestCase {
    /// Connectors: from the catalog, then Add an MCP server where the
    /// person's own servers can be added.
    func testConnectorsOfferTheServerFormWhereConnectionsCanBeRead() {
        XCTAssertEqual(
            ConnectAppsKind.connectors.addEntryIds(personalConnections: true, marketplaceTab: false),
            ["catalog", "server"]
        )
        XCTAssertEqual(
            ConnectAppsKind.connectors.addEntryIds(personalConnections: false, marketplaceTab: false),
            ["catalog"],
            "no server entry when the connections cannot be read"
        )
    }

    /// Plugins and skills keep their entries, the marketplace one only with
    /// the Sources tab.
    func testPluginsAndSkillsKeepTheirEntries() {
        XCTAssertEqual(
            ConnectAppsKind.plugins.addEntryIds(personalConnections: true, marketplaceTab: true),
            ["marketplace-plugin", "marketplace"]
        )
        XCTAssertEqual(
            ConnectAppsKind.plugins.addEntryIds(personalConnections: true, marketplaceTab: false),
            ["marketplace-plugin"]
        )
        XCTAssertEqual(
            ConnectAppsKind.skills.addEntryIds(personalConnections: true, marketplaceTab: true),
            ["skill"]
        )
    }
}