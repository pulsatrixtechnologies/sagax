import CompanionCore
import Network
import UIKit
import XCTest
@testable import Sagax

/// The remote viewer's controller against a socket server in this process.
@MainActor
final class RemoteViewerControllerTests: XCTestCase {
    /// Shows one picture to each viewer, then only listens.
    private final class Server: @unchecked Sendable {
        private let listener: NWListener
        private let queue = DispatchQueue(label: "remote-viewer")
        private var connections = [NWConnection]()
        private var received = [[String]]()
        private let picture: Data
        var port: Int { Int(listener.port!.rawValue) }
        /// What each connection said, in order.
        var texts: [[String]] { queue.sync { received } }

        init(picture: Data, ready: XCTestExpectation) throws {
            self.picture = picture
            let options = NWProtocolWebSocket.Options()
            options.autoReplyPing = true
            let parameters = NWParameters.tcp
            parameters.defaultProtocolStack.applicationProtocols.insert(options, at: 0)
            listener = try NWListener(using: parameters, on: .any)
            listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
            listener.newConnectionHandler = { [weak self] connection in
                guard let self else { return }
                let index = self.connections.count
                self.connections.append(connection)
                self.received.append([])
                connection.start(queue: self.queue)
                self.read(connection, index)
                let context = NWConnection.ContentContext(identifier: "picture", metadata: [NWProtocolWebSocket.Metadata(opcode: .binary)])
                connection.send(content: self.picture, contentContext: context, isComplete: true, completion: .idempotent)
            }
            listener.start(queue: queue)
        }

        private func read(_ connection: NWConnection, _ index: Int) {
            connection.receiveMessage { [weak self] data, _, _, error in
                guard let self, error == nil else { return }
                if let data { self.received[index].append(String(decoding: data, as: UTF8.self)) }
                self.read(connection, index)
            }
        }

        func drop() { queue.sync { connections.forEach { $0.cancel() } } }
        func stop() { queue.sync { connections.forEach { $0.cancel() }; listener.cancel() } }
    }

    /// The status route: gone the first time, connected after.
    private final class Status: URLProtocol {
        static var asked = 0
        override class func canInit(with request: URLRequest) -> Bool { request.url?.scheme == "http" }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func stopLoading() {}
        override func startLoading() {
            Self.asked += 1
            let id = request.url!.lastPathComponent
            let body = #"{"session":{"id":"\#(id)","code":"ABCDEF","state":"connected"}}"#
            let response = HTTPURLResponse(url: request.url!, statusCode: Self.asked == 1 ? 404 : 200, httpVersion: nil, headerFields: nil)!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    private func until(_ what: String, _ check: () -> Bool) async {
        for _ in 0..<100 where !check() { try? await Task.sleep(nanoseconds: 100_000_000) }
        XCTAssertTrue(check(), what)
    }

    private func opened() async throws -> (Server, ComputerController, URLSession) {
        Status.asked = 0
        let picture = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).jpegData(withCompressionQuality: 0.5) {
            UIColor.gray.setFill()
            $0.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        }
        let ready = expectation(description: "listening")
        let server = try Server(picture: picture, ready: ready)
        await fulfillment(of: [ready], timeout: 5)
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [Status.self]
        let session = URLSession(configuration: config)
        let client = CompanionClient(connection: Connection(name: "Demo", host: "127.0.0.1", port: server.port),
                                     token: nil, session: session)
        let row = RemoteSessionView(id: "aaaaaaaaaaaa", code: "ABCDEF", state: "connected")
        let controller = ComputerController(botId: "demo", remoteSession: row, client: { client })
        controller.appear()
        await until("a first picture") { controller.ready }
        return (server, controller, session)
    }

    private let grantOff = #"{"t":"grant","on":false}"#
    private let grantOn = #"{"t":"grant","on":true}"#

    func testTextQueuedBeforeAnAlertArrivesAndTheBackgroundReleases() async throws {
        let (server, controller, session) = try await opened()
        defer { controller.disappear(); server.stop(); session.invalidateAndCancel() }
        await controller.takeControl()
        XCTAssertTrue(controller.isHeld)
        controller.handle(.dragBegan)
        controller.type("pasted words")
        controller.sceneChanged(.inactive)
        await until("the text arrives") { server.texts[0].contains { $0.contains("pasted words") } }
        await until("the held button is lifted") { server.texts[0].contains { $0.contains(#""t":"u""#) } }
        controller.sceneChanged(.active)
        XCTAssertTrue(controller.isHeld)
        XCTAssertEqual(server.texts[0].filter { $0 == self.grantOff }.count, 1, "only the opening handshake")

        controller.sceneChanged(.background)
        await until("control is given back") { server.texts[0].last == self.grantOff }
        XCTAssertEqual(controller.phase, .idle)
    }

    func testAReturnAfterAGivenUpStreamWatchesAgain() async throws {
        let (server, controller, session) = try await opened()
        defer { controller.disappear(); server.stop(); session.invalidateAndCancel() }
        await controller.takeControl()
        controller.sceneChanged(.background)
        server.drop()
        await until("the stream gave up") { !controller.ready && controller.notice == String(localized: "That is no longer there.") }
        controller.sceneChanged(.active)
        await until("a second picture") { controller.ready }
        XCTAssertNil(controller.notice)
        XCTAssertEqual(Status.asked, 2, "the server is asked before a new socket")
        XCTAssertEqual(server.texts.count, 2)
        XCTAssertFalse(controller.isHeld)
        await until("the second viewer only watches") { server.texts[1].contains(self.grantOff) }
        XCTAssertFalse(server.texts[1].contains(grantOn))
    }
}
