// An open page shows its new version and its new data at once on iPhone and
// iPad (M-20261210-015, D-20261210-026): the `page.changed` frame of the live
// stream, the typing flag that holds a new drawing, and the broker telling a
// frame about new data it watches. The desktop's own tests:
// src/components/PageViewer.live.dom.test.ts, server/pages/page-changed.test.ts.
import Foundation
import XCTest
@testable import CompanionCore

@MainActor
final class PageLiveUpdateTests: XCTestCase {
    private func frame(_ json: String) throws -> Frame {
        try JSONDecoder().decode(Frame.self, from: Data(json.utf8))
    }

    func testPageChangedFramesDecode() throws {
        guard case let .pageChanged(version) = try frame(#"{"kind":"page.changed","seq":4,"pageId":"livePage0001","change":"version","version":3,"published":true}"#) else {
            return XCTFail("expected .pageChanged")
        }
        XCTAssertEqual(version, PageChangedFrame(pageId: "livePage0001", change: .version, version: 3, published: true))
        guard case let .pageChanged(data) = try frame(#"{"kind":"page.changed","pageId":"livePage0001","change":"data","sources":["sales"],"connectors":[],"audience":"pr_ada"}"#) else {
            return XCTFail("expected .pageChanged")
        }
        XCTAssertEqual(data.change, .data)
        XCTAssertEqual(data.sources, ["sales"])
        XCTAssertEqual(data.connectors, [])
        XCTAssertNil(data.version)
    }

    func testAMalformedPageChangedFrameStaysUnknown() throws {
        for json in [#"{"kind":"page.changed","change":"version","version":2}"#,
                     #"{"kind":"page.changed","pageId":"p1","change":"version"}"#,
                     #"{"kind":"page.changed","pageId":"p1","change":"later"}"#] {
            guard case let .unknown(kind) = try frame(json) else { return XCTFail("expected .unknown for \(json)") }
            XCTAssertEqual(kind, "page.changed")
        }
    }

    func testTheTypingFlagIsOnlyItsOwnMessage() {
        XCTAssertEqual(PageViewRules.parseTyping(["type": "sagax-page-typing", "v": 1, "typing": true]), true)
        XCTAssertEqual(PageViewRules.parseTyping(["type": "sagax-page-typing", "v": 1, "typing": false]), false)
        XCTAssertNil(PageViewRules.parseTyping(["type": "sagax-page-typing", "v": 1, "typing": 1]))
        XCTAssertNil(PageViewRules.parseTyping(["type": "sagax-page-scroll", "v": 1, "y": 10]))
        XCTAssertNil(PageViewRules.parseTyping(["type": "sagax-page-typing", "v": 2, "typing": true]))
    }

    func testNewDataStaysInPlaceOnlyWhenTheFrameWatchesAllOfIt() {
        XCTAssertTrue(PageViewRules.dataStaysInPlace(taken: [true, true], connectors: nil))
        XCTAssertTrue(PageViewRules.dataStaysInPlace(taken: [true], connectors: []))
        XCTAssertFalse(PageViewRules.dataStaysInPlace(taken: [true, false], connectors: nil))
        XCTAssertFalse(PageViewRules.dataStaysInPlace(taken: [], connectors: nil))
        XCTAssertFalse(PageViewRules.dataStaysInPlace(taken: [true], connectors: ["crm"]))
    }

    func testTheBrokerTellsTheFrameAndSaysWhetherItWatches() async {
        var posted: [[String: Any]] = []
        let caps: [String: Any] = ["capabilities": ["data": ["team-board"], "viewer": false, "open": false, "files": []], "reads": []]
        let deps = PageCapabilityBroker.Deps(
            api: { method, path, _, _ in
                if method == "GET", path == "/api/pages/page_one/capabilities" { return PageCapHTTPAnswer(status: 200, body: caps) }
                return PageCapHTTPAnswer(status: 200, body: ["name": "team-board", "value": [:], "at": 1])
            },
            post: { posted.append($0) },
            openURL: { _ in }, openRef: { _, _ in false }, saveFile: { _, _, _ in },
            now: { Date(timeIntervalSince1970: 1_000) }
        )
        let broker = PageCapabilityBroker(pageId: "page_one", version: 1, lang: "en", deps: deps)
        await broker.receive(["type": "sagax-cap", "v": 1, "id": 1, "cap": "data.read", "args": ["name": "team-board"]], fromClick: false)
        // declared but not watched: told, and a new drawing is needed
        XCTAssertFalse(broker.dataChanged("team-board"))
        XCTAssertEqual(posted.last?["type"] as? String, "sagax-cap-event")
        XCTAssertEqual(posted.last?["name"] as? String, "team-board")
        // the page's bridge says it watches it: it reads it again in place
        await broker.receive(["type": "sagax-cap-hello", "v": 1, "watch": ["team-board"]], fromClick: false)
        XCTAssertTrue(broker.dataChanged("team-board"))
        // a source the page does not declare is never told
        let count = posted.count
        XCTAssertFalse(broker.dataChanged("other"))
        XCTAssertEqual(posted.count, count)
    }
}
