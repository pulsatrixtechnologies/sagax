import XCTest
@testable import CompanionCore

final class RemoteControlTests: XCTestCase {
    func testHostMatchRequiresExactCodeAndActiveSession() {
        for os in ["macos", "windows", "linux"] {
            let host = RemoteSessionView(id: "123456abcdef", code: "ABCDEF", state: "connected", os: os)
            var ended = host
            ended.state = "ended"
            XCTAssertEqual(RemoteWire.match("ABCDEF", in: [ended, host]), host)
            XCTAssertNil(RemoteWire.match("ABCDEG", in: [host]))
        }
    }

    func testAccentsAndChordsSurviveWireLimits() throws {
        var wire = RemoteWire()
        let text = String(repeating: "été 🐝", count: 100)
        let events = wire.translate([.text(text), .key("c", modifiers: [.meta]), .key("Return")], width: 1, height: 1)
        let parts = events.compactMap { $0["s"] as? String }
        XCTAssertEqual(parts.joined(), text)
        XCTAssertTrue(parts.allSatisfy { $0.utf16.count <= 256 })
        XCTAssertEqual(events.compactMap { $0["k"] as? Int }, [17, 67, 67, 17, 13, 13])
        XCTAssertEqual(events.compactMap { $0["d"] as? Int }, [1, 1, 0, 0, 1, 0])
    }

    func testTrackpadFollowsRemotePixelsAcrossRotation() {
        var wire = RemoteWire()
        let events = wire.translate([.move(dx: 100, dy: -50), .button(.right, .click), .scroll(dx: 0, dy: 3)], width: 400, height: 200)
        XCTAssertEqual(events.first?["x"] as? Int, 7500)
        XCTAssertEqual(events.first?["y"] as? Int, 2500)
        XCTAssertEqual(events.compactMap { $0["b"] as? Int }, [1, 1])
        XCTAssertEqual(events.last?["d"] as? Int, -3)
    }

    func testOnlyPicturesReachDecoder() {
        let jpeg = Data([255, 216, 255, 217])
        XCTAssertEqual(RemoteWire.picture(jpeg), jpeg)
        XCTAssertEqual(RemoteWire.picture(Data([70]) + jpeg), jpeg)
        XCTAssertNil(RemoteWire.picture(Data([67]) + jpeg))
        XCTAssertNil(RemoteWire.picture(Data([70])))
    }
}

private final class RemoteStatusFixture: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        let body: String
        switch (request.httpMethod, url.lastPathComponent) {
        case ("GET", "aaaaaaaaaaaa"):
            body = #"{"session":null,"renewable":true}"#
        case ("POST", "resume"):
            XCTAssertEqual(url.deletingLastPathComponent().lastPathComponent, "aaaaaaaaaaaa")
            body = #"{"session":"bbbbbbbbbbbb","botId":"demo"}"#
        case ("GET", "bbbbbbbbbbbb"):
            body = #"{"session":{"id":"bbbbbbbbbbbb","state":"connected","code":"ABCDEF","screenReadOnly":true}}"#
        case ("GET", "cccccccccccc"):
            body = #"{"session":null,"closed":true,"renewable":true}"#
        default:
            XCTFail("Unexpected recovery request")
            body = #"{"closed":true}"#
        }
        if request.httpMethod == "GET" {
            XCTAssertEqual(request.value(forHTTPHeaderField: "x-remote-resume"), "1")
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

extension RemoteControlTests {
    func testReplacementFollowsNewIdentityAndRevocationWins() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [RemoteStatusFixture.self]
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let client = CompanionClient(connection: Connection(name: "Demo", host: "127.0.0.1", port: 8080),
                                     token: nil, session: session)
        let next = try await client.recoverControl(botId: "demo", sessionId: "aaaaaaaaaaaa")
        XCTAssertEqual(next?.id, "bbbbbbbbbbbb")
        XCTAssertEqual(next?.screenReadOnly, true)
        let closed = try await client.recoverControl(botId: "demo", sessionId: "cccccccccccc")
        XCTAssertNil(closed)
        XCTAssertThrowsError(try client.controlSocket(botId: "../demo", sessionId: "aaaaaaaaaaaa"))
    }
}
