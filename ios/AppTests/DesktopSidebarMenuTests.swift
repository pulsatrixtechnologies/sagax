import XCTest
@testable import CompanionCore
@testable import Sagax

final class DesktopSidebarMenuTests: XCTestCase {
    @MainActor
    func testProfileWithAndWithoutTemplatesInEveryScope() {
        let session = Session()
        let model = DesktopShellModel()
        for scope in [PairingScope.serverAdmin, .sidecar, .serverClient] {
            for enabled in [false, true] {
                let menus = DesktopSidebarMenus(session: session, model: model, prefs: SidebarPrefsModel(),
                                                gate: SurfaceGate(scope: scope), templates: enabled)
                let rows = menus.profile().map(\.id)
                XCTAssertEqual(rows.contains("usage"), scope == .serverAdmin)
                let settings = rows.drop(while: { $0 != "settings" }).prefix(while: { !$0.hasPrefix("divider.") })
                let browse = enabled && scope != .sidecar
                XCTAssertEqual(Array(settings), browse ? ["settings", "help", "templates"] : ["settings", "help"])
                XCTAssertEqual(rows.contains("templates"), browse)
            }
        }
    }

    @MainActor
    func testSidecarOffersTheOppositeReadActionAndKeepsProfile() {
        let menus = DesktopSidebarMenus(session: Session(), model: DesktopShellModel(), prefs: SidebarPrefsModel(),
                                        gate: SurfaceGate(scope: .sidecar), templates: false)
        var bot = Bot(id: "b", threadId: "home", name: "Nimbus", title: "Assistant",
                      description: "", notifications: true, color: "green", unread: false,
                      modelSelection: ModelSelection(instanceId: "engine", model: "default"), createdAt: 1)
        for unread in [false, true] {
            bot.unread = unread
            let rows = menus.bot(bot).map(\.id)
            XCTAssertEqual(Array(rows.suffix(3)), [unread ? "mark-read" : "mark-unread", "edit-profile", "copy-id"])
            XCTAssertFalse(rows.contains(unread ? "mark-unread" : "mark-read"))
        }
    }
}
