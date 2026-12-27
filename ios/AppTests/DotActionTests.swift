import CompanionCore
import SwiftUI
import XCTest
@testable import Sagax

final class DotActionTests: XCTestCase {
    func testMovedRowsRespectHiddenActionsAndSavedOrder() {
        var layout = UILayout()
        layout.move(.dotWidget, "dotIdentity", beside: "dotWrite")
        layout.move(.dotWatch, "dotRead", beside: "dotCall")
        layout.toggle(.dotWatch, "dotIdentity")
        let saved = UILayout(layout.encoded)
        XCTAssertEqual(DotAction.rows(saved.visible(.dotWidget)), [["dotWrite"], ["dotIdentity"], ["dotDictate", "dotCall"]])
        XCTAssertEqual(DotAction.rows(saved.visible(.dotWatch)), [["dotDictate", "dotCall"], ["dotRead"]])
        XCTAssertEqual(DotAction.rows([]), [])
    }

    func testWatchLinksStayOnTheirOwnAction() {
        for action in DotAction.allCases { XCTAssertEqual(DotAction(watchURL: action.watchURL), action) }
        XCTAssertNil(DotAction(watchURL: URL(string: "sagax://dot/call?bot=other")!))
    }

    @MainActor func testWidgetLayoutAndIdentity() throws {
        var layout = UILayout()
        XCTAssertEqual(layout.visible(.dotWidget), ["dotIdentity", "dotWrite", "dotDictate", "dotCall"])
        layout.toggle(.dotWidget, "dotCall")
        XCTAssertFalse(UILayout(layout.encoded).visible(.dotWidget).contains("dotCall"))
        let demo = DemoServer()
        defer { demo.stop() }
        var bot = try XCTUnwrap(demo.fleet.bots.first)
        bot.hidden = true
        XCTAssertNil(DotIdentity.primary([bot], viewer: nil))
        bot.hidden = false
        bot.ownerUserId = "other"
        XCTAssertNil(DotIdentity.primary([bot], viewer: "viewer"))
        let dot = DotIdentity(bot: bot, order: layout.visible(.dotWidget))
        var snapshot = WidgetSnapshot.empty(connectionID: "demo")
        snapshot.dot = dot
        XCTAssertEqual(snapshot.removingRow(answeredInThread: "unrelated").dot, dot)
        XCTAssertEqual(DotShortcut().operation, .write)
        XCTAssertEqual(OpenDotIntent(.call, dot: dot, connection: "demo").operation, .call)
    }

    @available(iOS 17.0, *)
    @MainActor func testWidgetRenders() throws {
        let demo = DemoServer()
        defer { demo.stop() }
        var bot = try XCTUnwrap(demo.fleet.bots.first)
        for lang in ["fr", "en"] {
            for dark in [true, false] {
                for state in ["full", "long", "empty", "moved"] {
                    bot.name = state == "long" ? "Atlas Atlas Atlas Atlas Atlas Atlas Atlas Atlas" : "Atlas"
                    bot.title = state == "empty" ? "" : lang == "fr" ? "Ateliers" : "Workshops"
                    var layout = UILayout()
                    if state == "moved" { layout.move(.dotWidget, "dotIdentity", beside: "dotWrite") }
                    let dot = DotIdentity(bot: bot, order: layout.visible(.dotWidget))
                    let card = DotWidgetCard(dot: dot, connection: "demo").padding().frame(width: 342, height: 166)
                        .background(Color(uiColor: .systemBackground))
                        .environment(\.locale, Locale(identifier: lang))
                        .environment(\.colorScheme, dark ? .dark : .light)
                    let renderer = ImageRenderer(content: card)
                    renderer.scale = 2
                    let data = try XCTUnwrap(renderer.uiImage?.pngData())
                    let name = "dot-\(lang)-\(dark ? "dark" : "light")-\(state).png"
                    try data.write(to: URL.documentsDirectory.appending(path: name))
                }
            }
        }
    }
}
