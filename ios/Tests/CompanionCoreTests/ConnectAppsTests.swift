// Connect apps on the phone (#203, #206, #218): the same rows, categories,
// sections and counts as the desktop's src/lib/plugins-model.ts (the cases of
// plugins-model.test.ts, ported).
import Foundation
import XCTest
@testable import CompanionCore

final class ConnectAppsTests: XCTestCase {
    func testEveryItemBelongsToExactlyOneCatalogKind() {
        for (item, expected) in [(ConnectAppKind.mcp, ConnectAppsKind.connectors), (.featured, .connectors), (.plugin, .plugins), (.skill, .skills)] {
            XCTAssertEqual(ConnectAppsKind.allCases.filter { $0.contains(item) }, [expected])
        }
    }

    /// The sort inside the search (ConnectAppsView.tsx `sortRows`): stable,
    /// by name, or what is on first; Discover offers no "On first".
    func testTheSortKeepsTheListOrderOrSortsByNameOrPutsWhatIsOnFirst() {
        let rows = [("Notes", false), ("asana", true), ("Docs", false), ("Box", true)]
        let names = { (rows: [(String, Bool)]) in rows.map(\.0) }
        XCTAssertEqual(names(ConnectAppsSort.standard.sorted(rows, name: \.0, on: \.1)), ["Notes", "asana", "Docs", "Box"])
        XCTAssertEqual(names(ConnectAppsSort.name.sorted(rows, name: \.0, on: \.1)), ["asana", "Box", "Docs", "Notes"])
        XCTAssertEqual(names(ConnectAppsSort.on.sorted(rows, name: \.0, on: \.1)), ["asana", "Box", "Notes", "Docs"])
        XCTAssertEqual(ConnectAppsSort.options(discover: true), [.standard, .name])
        XCTAssertEqual(ConnectAppsSort.options(discover: false), [.standard, .name, .on])
    }

    /// #3047 (plugins-model.ts): a row Recommended for you shows is not
    /// repeated in its category; the category's total still counts it.
    func testARecommendedRowIsNotRepeatedFurtherDown() {
        func app(_ id: String, _ category: ConnectAppCategory, recommended: Bool) -> ConnectAppItem {
            ConnectAppItem(key: "featured:\(id)", kind: .featured, id: id, name: id, description: "", category: category,
                           installed: false, status: .available, action: .connect, source: "catalog", recommended: recommended)
        }
        let items = [app("asana", .other, recommended: true), app("tracker", .other, recommended: false), app("solo", .design, recommended: true)]
        let sections = ConnectApps.sections(items, query: "")
        XCTAssertEqual(sections.map(\.id), [.recommended, .category(.other)], "a category left with nothing new is not drawn")
        XCTAssertEqual(sections[0].items.map(\.id), ["asana", "solo"])
        XCTAssertEqual(sections[1].items.map(\.id), ["tracker"])
        XCTAssertEqual(sections[1].total, 2, "View all still opens the whole category")
    }

    private var sources: ConnectAppSources {
        ConnectAppSources(
            servers: [ConnectAppServer(name: "docs", url: "https://mcp.example.com/mcp", auth: "required"),
                      ConnectAppServer(name: "notes", enabled: false, command: "npx")],
            featured: [ConnectAppFeatured(id: "linear", name: "Linear", url: "https://mcp.linear.app/mcp", domain: "mcp.linear.app", auth: "oauth", site: "linear.app", category: "code"),
                       ConnectAppFeatured(id: "same", name: "Docs", url: "https://mcp.example.com/mcp", domain: "example.com")],
            skills: [LibrarySkill(name: "release-notes", description: "Writes notes", source: "local-import", enabled: true)]
        )
    }

    private func byKey(_ items: [ConnectAppItem]) -> [String: ConnectAppItem] {
        Dictionary(uniqueKeysWithValues: items.map { ($0.key, $0) })
    }

    func testEverySourceBecomesARowWithTheRightButtonAndStatus() throws {
        let items = byKey(ConnectApps.items(sources))
        XCTAssertEqual(items["mcp:docs"]?.status, .needsAuth)
        XCTAssertEqual(items["mcp:docs"]?.source, "manual")
        XCTAssertEqual(items["mcp:notes"]?.status, .off)
        XCTAssertEqual(items["featured:linear"]?.action, .connect)
        XCTAssertEqual(items["featured:linear"]?.domain, "linear.app")
        XCTAssertEqual(items["featured:linear"]?.category, .code)
        XCTAssertNil(items["featured:same"], "a catalog plugin that is the same as a server shows once, as its server")
        XCTAssertEqual(items["skill:release-notes"]?.source, "local")
    }

    func testCategoriesComeFromTagsNeverFromTheName() {
        XCTAssertEqual(ConnectAppCategory.fromTags(["password managers"]), .passwords)
        XCTAssertEqual(ConnectAppCategory.fromTags(["design & creative tools"]), .design)
        XCTAssertEqual(ConnectAppCategory.fromTags(["developer tools"]), .code)
        XCTAssertEqual(ConnectAppCategory.fromTags(["document & file management"]), .productivity)
        XCTAssertEqual(ConnectAppCategory.fromTags(["crm"]), .sales)
        XCTAssertEqual(ConnectAppCategory.fromTags(["accounting"]), .finance)
        XCTAssertEqual(ConnectAppCategory.fromTags(["analytics"]), .data)
        XCTAssertEqual(ConnectAppCategory.fromTags(["customer support"]), .support)
        XCTAssertEqual(ConnectAppCategory.fromTags(["ai", "email marketing"]), .marketing)
        XCTAssertEqual(ConnectAppCategory.fromTags(["ai"]), .other)
        XCTAssertEqual(ConnectAppCategory.fromTags(nil), .other)
    }

    func testSectionsPerCategoryAndOneListForASearch() throws {
        let items = ConnectApps.items(sources)
        // the code app is Recommended for you: its category does not repeat it (#3047)
        XCTAssertEqual(ConnectApps.sections(items, query: "").map(\.id), [
            .recommended, .mcp, .skills,
        ])
        XCTAssertEqual(ConnectApps.sections(items, query: "", filter: .category(.code)).first?.items.count, 1, "View all still lists it")
        let search = ConnectApps.sections(items, query: "notes")
        XCTAssertEqual(search.count, 1)
        XCTAssertEqual(search[0].items.map(\.key).sorted(), ["mcp:notes", "skill:release-notes"])
        XCTAssertEqual(ConnectApps.sections(items, query: "", type: .mcp).count, 1)
        XCTAssertFalse(items.filter { ConnectApps.matches($0, filter: .category(.other)) }.contains { $0.kind == .skill })
    }

    func testTheHeaderCountsConnectedPluginsSkillsApart() {
        let items = ConnectApps.items(sources)
        XCTAssertEqual(ConnectApps.installed(items).map(\.key), ["mcp:docs", "mcp:notes"])
        let summary = ConnectApps.connected(items)
        XCTAssertEqual(summary.count, 0, "neither server is connected: one needs sign-in, one is off")
        XCTAssertEqual(ConnectApps.connected(items, extra: 3).count, 3, "Claude connectors count too")
        XCTAssertEqual(ConnectApps.privateSkills(items).map(\.key), ["skill:release-notes"])
    }

    func testMarketplacePluginsFoldWhatTheyBrought() {
        var withMarket = sources
        withMarket.servers.append(ConnectAppServer(name: "demo-harbor-notes", url: "https://notes.example.com/mcp", source: "demo-harbor"))
        withMarket.skills.append(LibrarySkill(name: "triage", source: "demo-harbor", enabled: false))
        withMarket.marketplaces = [Marketplace(name: "demo-harbor", plugins: [
            .init(name: "notes", description: "Notes for bots", version: "1.0.0", installed: true, servers: ["demo-harbor-notes"], skills: ["triage"]),
            .init(name: "figma-kit", description: "Design helpers", category: "design"),
        ])]
        let items = ConnectApps.items(withMarket)
        let keyed = byKey(items)
        XCTAssertEqual(keyed["plugin:notes@demo-harbor"]?.version, "1.0.0")
        XCTAssertEqual(keyed["plugin:figma-kit@demo-harbor"]?.action, .add)
        XCTAssertEqual(keyed["plugin:figma-kit@demo-harbor"]?.category, .design)
        XCTAssertEqual(keyed["mcp:demo-harbor-notes"]?.parent, "plugin:notes@demo-harbor")
        XCTAssertEqual(keyed["skill:triage"]?.parent, "plugin:notes@demo-harbor")
        let section = ConnectApps.sections(items, query: "", extraSources: ["demo-harbor"]).first { $0.id == .source("demo-harbor") }
        XCTAssertEqual(section?.items.map(\.key), ["plugin:notes@demo-harbor", "plugin:figma-kit@demo-harbor"])
        XCTAssertTrue(ConnectApps.installed(items).map(\.key).contains("plugin:notes@demo-harbor"))
        XCTAssertFalse(ConnectApps.installed(items).map(\.key).contains("mcp:demo-harbor-notes"))
    }

    func testOneRowPerAppAcrossSources() {
        XCTAssertEqual(ConnectApps.appKey("Asana"), ConnectApps.appKey("asana"))
        XCTAssertEqual(ConnectApps.appKey("Notion MCP"), "notion")
        XCTAssertEqual(ConnectApps.appKey("Café (beta)"), "cafe")
        let items = ConnectApps.items(ConnectAppSources(
            servers: [ConnectAppServer(name: "Notion MCP", url: "https://mcp.notion.com/mcp", auth: "connected")],
            featured: [ConnectAppFeatured(id: "notion", name: "Notion", url: "https://mcp.notion.example/sse", domain: "mcp.notion.example", auth: "oauth", site: "notion.so", category: "productivity"),
                       ConnectAppFeatured(id: "asana", name: "Asana", url: "https://mcp.asana.com/sse", domain: "mcp.asana.com", auth: "oauth", site: "asana.com", category: "productivity")]
        ))
        let notion = items.filter { ConnectApps.appKey($0.name) == "notion" }
        XCTAssertEqual(notion.map(\.key), ["mcp:Notion MCP"], "what is installed shows")
        let asana = items.filter { ConnectApps.appKey($0.name) == "asana" }
        XCTAssertEqual(asana.map(\.key), ["featured:asana"], "the catalog entry is offered when nothing is installed")
        XCTAssertTrue(asana[0].recommended)
        XCTAssertEqual(asana[0].domain, "asana.com")
    }

    func testToolSwitchesFollowDisabledTools() throws {
        let probe = try JSONDecoder().decode(MCPProbe.self, from: Data(#"{"ok":true,"tools":[{"name":"read_note"},{"name":"delete_note","description":"Deletes"}]}"#.utf8))
        XCTAssertEqual(probe.switches(disabled: ["delete_note"]).map(\.enabled), [true, false])
        XCTAssertEqual(MCPToolSwitch.toggled(["b"], tool: "a", enabled: false), ["a", "b"])
        XCTAssertEqual(MCPToolSwitch.toggled(["a", "b"], tool: "a", enabled: true), ["b"])
    }
}
