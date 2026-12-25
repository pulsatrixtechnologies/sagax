import Foundation
import XCTest
@testable import CompanionCore

/// A secret request card on a phone paired without the computer's key.
final class SecureEntryTests: XCTestCase {
    private let key = "BIPBQ12_dWnF1DZLsTZO3Vg0NGjds5-jp9h3jhjr2To7bJelczS0LM82rfXV68PmSJhz2ePosj3fL974XckCpDU"

    private func connection(_ kind: CompanionEndpointKind, url: String) throws -> Connection {
        let route = try XCTUnwrap(CompanionEndpoint(url: url, kind: kind, priority: 0))
        var connection = Connection(name: "Mac", host: route.host, port: route.port, activeEndpoint: route, endpoints: [route])
        connection.establishRoutePolicyFromInvite()
        return connection
    }

    private func tailnet() throws -> Connection { try connection(.tailnet, url: "http://mac.fixture.ts.net:8810") }
    private func hosted() throws -> Connection { try connection(.hosted, url: "https://mac.companion.example") }
    private func entry() throws -> CompanionSecureEntry { try XCTUnwrap(CompanionSecureEntry(deviceId: "phone-1", publicKey: key)) }

    private func secret(_ target: String = "customSecret") -> SecretRequestCardData {
        SecretRequestCardData(target: target, label: "Door code", requestKey: "rk-1")
    }

    // MARK: What the computer sends

    func testTheSnapshotCarriesTheKeyAndABadOneCostsNoRoute() throws {
        func decode(_ secureEntry: String) throws -> CompanionConnectionMetadata {
            try JSONDecoder().decode(CompanionConnectionMetadata.self, from: Data("""
            {"serverName":"Mac","endpoints":[{"url":"http://mac.fixture.ts.net:8810","kind":"tailnet","priority":0}]\(secureEntry)}
            """.utf8))
        }
        XCTAssertEqual(try decode(#","secureEntry":{"deviceId":"phone-1","publicKey":"\#(key)"}"#).secureEntry, try entry())
        for bad in ["", #","secureEntry":{"deviceId":"phone-1","publicKey":"nope"}"#, #","secureEntry":{"deviceId":"a b","publicKey":"\#(key)"}"#, #","secureEntry":7"#] {
            let metadata = try decode(bad)
            XCTAssertNil(metadata.secureEntry)
            XCTAssertEqual(metadata.endpoints.count, 1)
        }
    }

    // MARK: Which answers are kept

    func testAnOldPairingIsCompletedOnlyByAnAnswerFromInsideTheTailnet() throws {
        var old = try tailnet()
        XCTAssertFalse(old.adopt(try entry(), insideTailnet: false))
        XCTAssertNil(old.secretPublicKey)
        XCTAssertTrue(old.adopt(try entry(), insideTailnet: true))
        XCTAssertEqual(old.secretPublicKey, key)
        XCTAssertEqual(old.companionDeviceId, "phone-1")
        XCTAssertTrue(old.hasSecureEntry)
    }

    func testAKeyFromAPairingCodeIsNeverReplaced() throws {
        var paired = try tailnet()
        paired.secretPublicKey = "pinned"
        XCTAssertTrue(paired.adopt(try entry(), insideTailnet: false), "only the phone's own identity was missing")
        XCTAssertEqual(paired.secretPublicKey, "pinned")
        XCTAssertFalse(paired.adopt(try entry(), insideTailnet: true))
        XCTAssertEqual(paired.secretPublicKey, "pinned")
    }

    func testAServerPairingHasNothingToComplete() throws {
        var server = try hosted()
        server.serverEnvironmentId = "env-1"
        XCTAssertFalse(server.adopt(try entry(), insideTailnet: true))
        XCTAssertTrue(server.secureEntryRoutes.isEmpty)
    }

    func testTheKeyIsAskedOnlyOverATailscaleAddressThePersonAgreedTo() throws {
        XCTAssertEqual(try tailnet().secureEntryRoutes.map(\.kind), [.tailnet])
        var hostedOnly = try hosted()
        hostedOnly.endpoints?.append(try XCTUnwrap(CompanionEndpoint(url: "http://mac.fixture.ts.net:8810", kind: .tailnet, priority: 100)))
        XCTAssertTrue(hostedOnly.secureEntryRoutes.isEmpty)
    }

    func testATailnetPathNeedsBothEndsAndThisDevicesTunnel() {
        let tunnel: Set<String> = ["100.80.1.2", "fd7a:115c:a1e0::1"]
        XCTAssertTrue(TailnetPath.isInside(local: "100.80.1.2", remote: "100.90.3.4", tunnel: tunnel))
        XCTAssertTrue(TailnetPath.isInside(local: "fd7a:115c:a1e0::1", remote: "fd7a:115c:a1e0::9", tunnel: tunnel))
        XCTAssertFalse(TailnetPath.isInside(local: "192.168.1.5", remote: "100.90.3.4", tunnel: tunnel))
        XCTAssertFalse(TailnetPath.isInside(local: "100.80.1.2", remote: "203.0.113.7", tunnel: tunnel))
        XCTAssertFalse(TailnetPath.isInside(local: "100.80.1.9", remote: "100.90.3.4", tunnel: tunnel), "a carrier's shared address is not the tunnel")
        XCTAssertFalse(TailnetPath.isInside(local: nil, remote: nil, tunnel: tunnel))
        XCTAssertFalse(TailnetPath.isAddress("100.128.0.1"))
        XCTAssertFalse(TailnetPath.isAddress("100.80.1"))
    }

    // MARK: What the card offers

    func testTheCardOffersWhatThisPairingCanDo() throws {
        func offer(_ connection: Connection?, _ target: String = "customSecret", protected: Bool = true, _ upgrade: SecureEntryUpgrade = .running) -> SecretCardEntry {
            SecretCardEntry.of(secret(target), connection: connection, routeIsProtected: protected, upgrade: upgrade)
        }
        let old = try tailnet()
        XCTAssertEqual(offer(old), .preparing)
        XCTAssertEqual(offer(old, "ttsKey", protected: true, .notOffered), .computerNotReady)
        XCTAssertEqual(offer(try hosted(), "customSecret", protected: true, .untrustedRoute), .needsTailscaleOrCode)
        var complete = old
        complete.adopt(try entry(), insideTailnet: true)
        XCTAssertEqual(offer(complete), .sealed)
        XCTAssertEqual(offer(complete, "ttsKey"), .sealed)
        XCTAssertEqual(offer(complete, "ttsKey", protected: false), .needsProtectedRoute)

        var server = try hosted()
        server.serverEnvironmentId = "env-1"
        server.serverScopes = ["client"]
        XCTAssertEqual(offer(server), .server)
        XCTAssertEqual(offer(server, ""), .serverNotReady)
        var unnamed = secret("customSecret")
        unnamed.target = nil
        XCTAssertEqual(SecretCardEntry.of(unnamed, connection: server, routeIsProtected: true, upgrade: .running), .serverNotReady)
        XCTAssertEqual(offer(old, ""), .computerNotReady)
        XCTAssertEqual(offer(server, "ttsKey"), .adminOnly)
        XCTAssertEqual(offer(server, "customSecret", protected: false), .needsProtectedRoute)
        server.serverScopes = ["client", "admin"]
        XCTAssertEqual(offer(server, "ttsKey"), .server)
    }

    func testATypedHostIsJudgedByTheAddressItDials() throws {
        XCTAssertTrue(try XCTUnwrap(Connection.parse("mac.fixture.ts.net:8799")).dialsProtectedRoute)
        XCTAssertTrue(try XCTUnwrap(Connection.parse("https://sagax.example")).dialsProtectedRoute)
        XCTAssertFalse(try XCTUnwrap(Connection.parse("192.168.1.42:8799")).dialsProtectedRoute)
        XCTAssertFalse(try XCTUnwrap(Connection.parse("http://sagax.example")).dialsProtectedRoute)
    }

    // MARK: Saving on a server

    func testAServerCardSavesAsTheWebPageDoes() throws {
        let client = CompanionClient(connection: try hosted(), token: "t")
        let named = try client.secretCardSaveRequests(botId: "b1", messageId: "m1", threadId: "t1", target: "customSecret", value: " fake-value ")
        XCTAssertEqual(named.map { "\($0.httpMethod ?? "") \($0.url?.absoluteString ?? "")" }, ["POST https://mac.companion.example/api/bots/b1/secret-cards/m1/save"])
        XCTAssertEqual(try body(named[0]) as? [String: String], ["threadId": "t1", "value": "fake-value"])

        let provider = try client.secretCardSaveRequests(botId: "b1", messageId: "m1", threadId: "t1", target: "ttsKey", value: "fake-key")
        XCTAssertEqual(provider.map { "\($0.httpMethod ?? "") \($0.url?.path ?? "")" }, ["PUT /api/config", "POST /api/bots/b1/secret-cards/m1/provided"])
        XCTAssertEqual(try body(provider[0]) as? [String: [String: String]], ["tts": ["key": "fake-key"]])

        XCTAssertThrowsError(try client.secretCardSaveRequests(botId: "b1", messageId: "m1", threadId: "t1", target: "vaultLogin", value: "x"))
        XCTAssertThrowsError(try client.secretCardSaveRequests(botId: "b1", messageId: "m1", threadId: "t1", target: "customSecret", value: "  "))
    }

    private func body(_ request: URLRequest) throws -> Any {
        try JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody))
    }
}
