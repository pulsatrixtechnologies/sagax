import Foundation
import XCTest
@testable import CompanionCore

/// Customize in Duet [D-20261225-004]: every part hides, except the last way
/// back to Customize that is still on screen. With all of them hidden nothing
/// in the app led to Customize nor to Settings any more (#10681).
final class UILayoutDuetWayTests: XCTestCase {
    private let duetZones: [UILayout.Zone] = [.duetHeader, .composerBar, .duetPlaces, .duetCall, .duetDrawer, .duetParts]

    private func names(_ ways: [(zone: UILayout.Zone, id: String)]) -> [String] {
        ways.map { "\($0.zone.rawValue).\($0.id)" }
    }

    /// Asks every part of Duet to hide, in the order the editor lists them.
    private func hideEverything(_ layout: inout UILayout) {
        for zone in duetZones {
            for id in zone.items where !layout.hidden(zone).contains(id) {
                layout.toggle(zone, id, keepingDuetWay: true)
            }
        }
    }

    func testEveryWayIsOnScreenByDefault() {
        XCTAssertEqual(names(UILayout().duetWaysShown), [
            "composerBar.plus", "duetPlaces.conversation", "duetPlaces.tasks", "duetPlaces.pages", "duetPlaces.computer",
            "duetHeader.apps", "duetHeader.account", "duetParts.drawerSettings",
        ])
        XCTAssertFalse(UILayout().isLastDuetWay(.composerBar, "plus"))
    }

    func testTheLastWayBackToCustomizeStaysShown() {
        var layout = UILayout()
        hideEverything(&layout)
        // the last way asked to hide is the one that stays: the drawer's Settings
        XCTAssertEqual(names(layout.duetWaysShown), ["duetParts.drawerSettings"])
        XCTAssertTrue(layout.isLastDuetWay(.duetParts, "drawerSettings"))
        XCTAssertTrue(layout.shows("drawerSettings"))
        // everything else is hidden, as asked
        XCTAssertEqual(layout.hidden(.duetHeader), ["menu", "threads", "pods", "bot", "apps", "account"])
        XCTAssertEqual(layout.hidden(.composerBar), ["plus", "model", "context", "usage", "voice"])
        XCTAssertEqual(layout.visible(.duetPlaces), [])
        XCTAssertEqual(layout.visible(.duetCall), [])
        XCTAssertEqual(layout.visible(.duetDrawer), [])
        XCTAssertEqual(layout.hidden(.duetParts), ["dictation", "working", "disclaimer", "emptyCard", "callMenu", "drawerSearch"])
        // asked again, it still stays
        layout.toggle(.duetParts, "drawerSettings", keepingDuetWay: true)
        XCTAssertTrue(layout.shows("drawerSettings"))
    }

    func testTheKeptWayHidesOnceAnotherOneIsBack() {
        var layout = UILayout()
        hideEverything(&layout)
        layout.toggle(.duetPlaces, "tasks", keepingDuetWay: true)
        XCTAssertEqual(layout.visible(.duetPlaces), ["tasks"])
        XCTAssertFalse(layout.isLastDuetWay(.duetParts, "drawerSettings"))
        layout.toggle(.duetParts, "drawerSettings", keepingDuetWay: true)
        XCTAssertFalse(layout.shows("drawerSettings"))
        XCTAssertTrue(layout.isLastDuetWay(.duetPlaces, "tasks"))
        layout.toggle(.duetPlaces, "tasks", keepingDuetWay: true)
        XCTAssertEqual(layout.visible(.duetPlaces), ["tasks"], "now the last way, the Tasks place stays")
    }

    func testAnyWayCanBeTheOneThatStays() {
        for kept in UILayout.duetWays {
            var layout = UILayout()
            for way in UILayout.duetWays where !(way.zone == kept.zone && way.id == kept.id) {
                layout.toggle(way.zone, way.id, keepingDuetWay: true)
            }
            XCTAssertEqual(names(layout.duetWaysShown), names([kept]))
            layout.toggle(kept.zone, kept.id, keepingDuetWay: true)
            XCTAssertEqual(names(layout.duetWaysShown), names([kept]), "\(kept.id) is the last way: it stays")
        }
    }

    func testTheModelButtonIsNotAWay() {
        // drawn only for a person who may change the model: it can never be the way that stays
        var layout = UILayout()
        hideEverything(&layout)
        XCTAssertTrue(layout.hidden(.composerBar).contains("model"))
        XCTAssertFalse(UILayout.duetWays.contains { $0.id == "model" })
    }

    func testTheStateWithEverythingHiddenIsSavedAndReadBack() throws {
        var preferences = SidebarPrefs()
        var layout = preferences.uiLayout
        hideEverything(&layout)
        preferences.setUILayout(layout)
        let saved = try XCTUnwrap(preferences.values[UILayout.key])
        // read again, as after the app starts anew
        let read = SidebarPrefs().receiving([UILayout.key: saved], pending: []).uiLayout
        XCTAssertEqual(names(read.duetWaysShown), ["duetParts.drawerSettings"])
        XCTAssertEqual(read.hidden(.composerBar), ["plus", "model", "context", "usage", "voice"])
        XCTAssertEqual(read.visible(.duetPlaces), [])
        XCTAssertEqual(read.drawnInDuet.encoded, read.encoded, "a layout with a way left is drawn as it is stored")
    }

    func testTheOtherLooksHideTheirPlusAsBefore() {
        // the other looks keep their home and its account button: nothing is held there
        var layout = UILayout()
        for way in UILayout.duetWays { layout.toggle(way.zone, way.id) }
        XCTAssertTrue(layout.duetWaysShown.isEmpty)
        XCTAssertEqual(layout.hidden(.composerBar), ["plus"])
    }

    func testDuetDrawsItsPlusWhenAStoredLayoutHidesEveryWay() {
        // saved under another look, or by another client: Duet still draws one way
        var layout = UILayout()
        for way in UILayout.duetWays { layout.toggle(way.zone, way.id) }
        let drawn = layout.drawnInDuet
        XCTAssertEqual(names(drawn.duetWaysShown), ["composerBar.plus"])
        XCTAssertEqual(drawn.composerItems(beforeField: true), ["plus"], "at the bar's leading end")
        XCTAssertEqual(drawn.composerItems(beforeField: false), ["model", "usage", "voice"])
        XCTAssertTrue(layout.duetWaysShown.isEmpty, "what is stored is not changed by drawing it")

        // with every button of the message bar hidden as well
        for id in ["model", "context", "usage", "voice"] { layout.toggle(.composerBar, id) }
        XCTAssertEqual(layout.drawnInDuet.composerItems(beforeField: true), ["plus"])
        XCTAssertEqual(layout.drawnInDuet.composerItems(beforeField: false), [])
    }
}
