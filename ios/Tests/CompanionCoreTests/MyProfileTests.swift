import Foundation
import XCTest
@testable import CompanionCore

final class MyProfileTests: XCTestCase {
    func testSwitchDefaultsOffAndDecodesIndependently() throws {
        let decoder = JSONDecoder()
        let cases: [(String, Bool?)] = [
            (#"{"browser":true}"#, nil),
            (#"{"browser":true,"profilePage":false}"#, false),
            (#"{"browser":true,"profilePage":true}"#, true),
            (#"{"browser":true,"profilePage":"true"}"#, nil),
        ]
        for (payload, expected) in cases {
            let features = try decoder.decode(ServerFeatures.self, from: Data(payload.utf8))
            XCTAssertEqual(features.profilePage, expected)
            XCTAssertEqual(features.browser, true)
        }
        let settings = try decoder.decode(DesktopSettingsConfig.self, from: Data(#"{"features":{"profilePage":true}}"#.utf8))
        XCTAssertEqual(settings.features?.profilePage, true)
    }

    func testProfileParentsAndReservedBrowseBots() {
        XCTAssertEqual(MyProfileView.allCases.count, 17)
        XCTAssertNil(MyProfileView.profile.parent)
        XCTAssertEqual(MyProfileView.profileEdit.parent, .profile)
        XCTAssertEqual(MyProfileView.routinesWebhooks.parent, .routines)
        XCTAssertEqual(MyProfileView.routineDetail.parent, .routines)
        XCTAssertEqual(MyProfileView.memoryNote.parent, .memory)
        XCTAssertEqual(MyProfileView.browseBots.parent, .profile)
        XCTAssertFalse(MyProfileSections.Section.allCases.map(\.view).contains(.browseBots))
    }

    func testSectionsKeepTheirOrderAndFollowPairing() {
        let on = ServerFeatures(templates: true, profilePage: true)
        let org = SurfaceGate(scope: .serverClient, organization: true)
        let solo = SurfaceGate(scope: .serverAdmin)
        let remote = SurfaceGate(scope: .sidecar, sidecarRoutes: [])

        XCTAssertEqual(MyProfileSections.visible(gate: org, features: on, organization: true, connected: true, achievementsReady: true),
                       [.achievements, .routines, .teamMap, .memory, .remote])
        XCTAssertEqual(MyProfileSections.visible(gate: solo, features: on, organization: false, connected: true, achievementsReady: false),
                       [.routines, .teamMap, .memory, .remote])
        XCTAssertEqual(MyProfileSections.visible(gate: remote, features: on, organization: false, connected: true, achievementsReady: true),
                       [.routines, .memory, .remote])
        XCTAssertEqual(MyProfileSections.visible(gate: org, features: on, organization: true, connected: false, achievementsReady: true), [])
        XCTAssertEqual(MyProfileSections.visible(gate: org, features: nil, organization: true, connected: true, achievementsReady: true), [])
    }

    func testMenuPlansKeepLinkedPagesAndSettingsInTheirGroups() {
        XCTAssertEqual(MyProfileMenuPlan.groups(for: .achievements).last, [.cardSettings])
        XCTAssertEqual(MyProfileMenuPlan.groups(for: .routines).last?.first, .webhooks)
        XCTAssertEqual(MyProfileMenuPlan.groups(for: .routines).last?.last, .keepAwake)
        XCTAssertEqual(MyProfileMenuPlan.groups(for: .routineDetail).last, [.delete])
        XCTAssertEqual(MyProfileMenuPlan.groups(for: .device(canRename: true, online: true, hasCopies: false)), [[.rename]])
        XCTAssertEqual(
            MyProfileMenuPlan.groups(for: .routine(running: true, paused: false, hasRuns: true, hasGroup: false)).first,
            [.stop, .pause, .open, .rename, .viewRuns, .duplicate, .moveToFolder]
        )
        XCTAssertEqual(MyProfileMenuPlan.groups(for: .browseBots), [])
    }

    func testSummaryRequestAndMissingRoute() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ProfileSummaryStub.self]
        let transport = URLSession(configuration: configuration)
        let current = CompanionClient(connection: Connection(name: "Current", host: "current.example.com", port: 443),
                                      token: "fixture-token", session: transport)
        let summary = try await current.myProfileSummary()
        XCTAssertEqual(summary?.memory.notes, 1)

        let older = CompanionClient(connection: Connection(name: "Older", host: "older.example.com", port: 443),
                                    token: "fixture-token", session: transport)
        let unavailable = try await older.myProfileSummary()
        XCTAssertNil(unavailable)
    }

    func testSummaryDecodesOnlyTheFieldsListedInTheContract() throws {
        let decoder = JSONDecoder()
        let solo = try decoder.decode(MyProfileSummary.self, from: Data("""
        {"memory":{"notes":6,"proposals":2,"pinned":null},"computers":{"devices":[{"name":"Nimbus","kind":"phone","lastSeenAt":1750000000000}]}}
        """.utf8))
        XCTAssertEqual(solo.memory.notes, 6)
        XCTAssertEqual(solo.memory.proposals, 2)
        XCTAssertEqual(solo.computers?.devices.first?.name, "Nimbus")
        XCTAssertEqual(solo.computers?.devices.first?.kind, .phone)
        XCTAssertEqual(solo.computers?.devices.first?.lastSeenAt, 1_750_000_000_000)

        let org = try decoder.decode(MyProfileSummary.self, from: Data("""
        {"memory":{"notes":0,"proposals":0,"pinned":null},"computers":null}
        """.utf8))
        XCTAssertNil(org.computers)
    }

    /// The iPhone pages of #6399, read from their sources (the views live in
    /// the app target, as the other source checks of this package do):
    /// - Routines: the phone keeps the phone editor sheet (the desktop flag
    ///   only when the device is not a phone), the phone grid steps by 1 day
    ///   and the page's navigation bar is not hidden on any device.
    /// - Memory: the phone page joins the profile's one navigation stack
    ///   (no second stack, no hidden bar), so Back pops a folder or a note
    ///   first and New and search stay reachable on the pushed page.
    func testPhoneRoutinesKeepsThePhoneEditorAndMemorySharesTheProfileStack() throws {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let read = { (path: String) throws -> String in
            try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
        }
        let router = try read("App/Features/MyProfile/MyProfileRouter.swift")
        let routines = try XCTUnwrap(router.range(of: "private func routines("))
        let routinePage = String(router[routines.lowerBound...])
        XCTAssertTrue(routinePage.contains(".environment(\\.automationsDesktop, !phone)"),
                      "the desktop flag follows the device, not the page")
        XCTAssertTrue(routinePage.contains(".environment(\\.automationsGridDays, phone ? 1 : 7)"),
                      "the phone calendar steps by 1 day while the desktop's week steps by 7")
        XCTAssertTrue(routinePage.contains(".toolbar(!phone ? .visible : .hidden, for: .navigationBar)"),
                      "the desktop page keeps its hidden bar; the phone page does not hide it")
        let memory = try XCTUnwrap(router.range(of: "@ViewBuilder private var memoryPage:"))
        let memoryEnd = router.index(memory.lowerBound, offsetBy: 700, limitedBy: router.endIndex) ?? router.endIndex
        let memoryPage = String(router[memory.lowerBound..<memoryEnd])
        XCTAssertFalse(memoryPage.contains("NavigationStack"),
                       "the phone Memory is not a second navigation stack")
        XCTAssertFalse(memoryPage.contains(".toolbar(.hidden, for: .navigationBar)"),
                       "the pushed page keeps the profile's navigation bar")
        XCTAssertTrue(memoryPage.contains("MemorySourcesPage(model: memory)"))
        let host = try read("App/Features/MyProfile/MyProfileHost.swift")
        XCTAssertTrue(host.contains("NavigationStack {\n                page.toolbar(.hidden, for: .navigationBar)"),
                      "the profile keeps its one stack on the phone")
    }
}

/// Uses only the URLSession injected by the test. Requests never reach a server.
private final class ProfileSummaryStub: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url else { return }
        XCTAssertEqual(request.httpMethod, "GET")
        XCTAssertEqual(url.path, "/api/me/profile-summary")
        let older = url.host == "older.example.com"
        let body = older ? #"{"error":"no route: GET /api/me/profile-summary"}"#
            : #"{"memory":{"notes":1,"proposals":0,"pinned":null},"computers":null}"#
        let response = HTTPURLResponse(url: url, statusCode: older ? 404 : 200, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
