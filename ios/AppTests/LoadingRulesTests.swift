import CompanionCore
import LinkPresentation
import Network
import XCTest
@testable import Sagax

/// What a message or a bot names loads only once the person asks for it.
@MainActor
final class LoadingRulesTests: XCTestCase {
    /// A server on this device that counts who calls and never answers.
    private final class Listener: @unchecked Sendable {
        private let listener: NWListener
        private let queue = DispatchQueue(label: "loading-rules")
        private var calls: [NWConnection] = []
        var count: Int { queue.sync { calls.count } }
        var url: URL { URL(string: "http://127.0.0.1:\(listener.port!.rawValue)/api/media/proxy/token")! }

        init(ready: XCTestExpectation) throws {
            listener = try NWListener(using: .tcp, on: .any)
            listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
            listener.newConnectionHandler = { [weak self] connection in
                guard let self else { return }
                self.calls.append(connection)
                connection.start(queue: self.queue)
            }
            listener.start(queue: queue)
        }

        func stop() { queue.sync { calls.forEach { $0.cancel() }; listener.cancel() } }
    }

    private func video(expiresAt: Double? = nil) throws -> WireVideoWidget {
        var video = try JSONDecoder().decode(WireVideoWidget.self, from: Data(#"{"kind":"vod","playbackUrl":"/api/media/proxy/token","title":"Clip"}"#.utf8))
        video.expiresAt = expiresAt
        return video
    }

    private func wait(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) }

    func testAVideoLoadsOnlyAfterPlay() async throws {
        let ready = expectation(description: "listening")
        let server = try Listener(ready: ready)
        defer { server.stop() }
        await fulfillment(of: [ready], timeout: 5)
        let model = VideoPlayerModel()

        model.appear(try video())
        await wait(2)
        XCTAssertEqual(server.count, 0, "a card on screen called the server")
        XCTAssertNil(model.player)
        XCTAssertTrue(model.waitsForPlay)

        model.play(try video(), url: server.url)
        for _ in 0..<50 where server.count == 0 { await wait(0.1) }
        XCTAssertGreaterThan(server.count, 0, "Play loads the video")
        XCTAssertFalse(model.waitsForPlay)

        // scrolled away and back: Play again
        model.leave()
        let before = server.count
        model.appear(try video())
        await wait(2)
        XCTAssertEqual(server.count, before)
        XCTAssertNil(model.player)
        XCTAssertTrue(model.waitsForPlay)
    }

    func testAnExpiredLinkSaysSoBeforePlay() throws {
        let model = VideoPlayerModel()
        model.appear(try video(expiresAt: 1))
        XCTAssertTrue(model.expired)
        XCTAssertNil(model.player)
        XCTAssertFalse(model.waitsForPlay)
    }

    func testPlayWithoutAnAddressOnTheServerLoadsNothing() throws {
        let model = VideoPlayerModel()
        model.play(try video(), url: nil)
        XCTAssertNil(model.player)
        XCTAssertNotNil(model.error)
    }

    func testALinkPreviewIsReadOnlyWhenAsked() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        var asked: [URL] = []
        let read: @MainActor (URL) async throws -> LPLinkMetadata = { url in
            asked.append(url)
            let metadata = LPLinkMetadata()
            metadata.originalURL = url
            metadata.url = url
            metadata.title = "A page"
            return metadata
        }
        let page = URL(string: "https://page.example/a")!
        let store = LinkPreviewStore(directory: folder, fetch: read)

        store.showSaved(page)
        await wait(0.5)
        XCTAssertEqual(asked, [], "a row on screen read its page")
        XCTAssertNil(store.preview(for: page))

        store.load(page)
        for _ in 0..<50 where store.preview(for: page) == nil { await wait(0.1) }
        XCTAssertEqual(asked, [page])
        XCTAssertEqual(store.preview(for: page)?.title, "A page")

        // the copy it kept is drawn without reading the page again
        let later = LinkPreviewStore(directory: folder, fetch: read)
        later.showSaved(page)
        for _ in 0..<50 where later.preview(for: page) == nil { await wait(0.1) }
        XCTAssertEqual(later.preview(for: page)?.title, "A page")
        XCTAssertEqual(asked, [page])
    }
}
