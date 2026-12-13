import CompanionCore
import UniformTypeIdentifiers
import XCTest

@testable import Sagax

final class FilePasteTests: XCTestCase {
    private func provider(_ type: UTType, _ name: String, _ bytes: Data) -> NSItemProvider {
        let provider = NSItemProvider()
        provider.suggestedName = name
        for (format, data) in [(UTType.png, Data([0])), (type, bytes)] {
            provider.registerDataRepresentation(forTypeIdentifier: format.identifier, visibility: .all) { complete in
                complete(data, nil)
                return nil
            }
        }
        return provider
    }

    func testOriginalFilesWinOverThumbnails() async throws {
        let pdf = Data("%PDF-1.7\n%%EOF".utf8)
        let model = Data(#"{"asset":{"version":"2.0"}}"#.utf8)
        let files = AttachmentSource.pasted([
            provider(.pdf, "Notes.pdf", pdf), provider(.json, "Cube.gltf", model),
        ])
        let result = try await AttachmentSource.read(files, existing: [], sharedHost: true)
        XCTAssertEqual(result.map(\.name), ["Notes.pdf", "Cube.gltf"])
        XCTAssertEqual(result.map(\.kind), [.file, .file])
        XCTAssertEqual(try result.map { try Data(contentsOf: XCTUnwrap($0.fileURL)) }, [pdf, model])
        XCTAssertEqual(result.map { AttachmentModel.symbol($0.name) }, ["doc.fill", "cube"])
    }

    func testTextAndImagesKeepTheirOwnPasteActions() {
        XCTAssertTrue(AttachmentSource.pasted([NSItemProvider(object: "Hello" as NSString)]).isEmpty)
        let text = NSItemProvider(object: "Hello" as NSString)
        text.registerDataRepresentation(forTypeIdentifier: UTType.rtf.identifier, visibility: .all) { complete in
            complete(Data(), nil)
            return nil
        }
        XCTAssertTrue(AttachmentSource.pasted([text]).isEmpty)
        XCTAssertTrue(AttachmentSource.pasted([provider(.jpeg, "Photo.jpg", Data([1]))]).isEmpty)
    }

    func testFileURLCopiesBeforeTheProviderReleasesIt() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".pdf")
        let bytes = Data("%PDF-1.7".utf8)
        try bytes.write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let source = provider(.fileURL, url.lastPathComponent, url.dataRepresentation)
        let files = try await AttachmentSource.read(AttachmentSource.pasted([source]), existing: [], sharedHost: true)
        let copy = try XCTUnwrap(files.first?.fileURL)
        XCTAssertNotEqual(copy, url)
        XCTAssertEqual(try Data(contentsOf: copy), bytes)
    }

    @MainActor func testOversizeFileDoesNotReplaceDraft() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".pdf")
        defer { try? FileManager.default.removeItem(at: url) }
        try Data().write(to: url)
        let handle = try FileHandle(forWritingTo: url)
        try handle.truncate(atOffset: UInt64(AttachmentPolicy.maximumFileBytes + 1))
        try handle.close()
        let provider = NSItemProvider()
        provider.registerFileRepresentation(forTypeIdentifier: UTType.pdf.identifier, fileOptions: [], visibility: .all)
        { complete in
            complete(url, false, nil)
            return nil
        }
        var draft = ChatView.ComposerSnapshot()
        draft.text = "Keep me"
        do {
            draft.attachments += try await AttachmentSource.read(
                AttachmentSource.pasted([provider]), existing: [], sharedHost: true)
            XCTFail("Oversize paste accepted")
        } catch AttachmentImportError.tooLarge {}
        XCTAssertEqual(draft.text, "Keep me")
        XCTAssertTrue(draft.attachments.isEmpty)
    }

    func testModelPreviewUsesOriginalURLAndKeepsShareFallback() throws {
        for (name, mime) in [
            ("Cube.USDZ", "model/vnd.usdz+zip"), ("Cube.gltf", "application/json"), ("Cube.obj", "text/plain"),
        ] {
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
            try Data([1, 2]).write(to: url)
            let item = try XCTUnwrap(
                FilePreviewItem(downloaded: .init(data: Data(), filename: name, contentType: mime, localURL: url)))
            defer { item.cleanUp() }
            XCTAssertEqual(item.kind, .quickLook)
            XCTAssertTrue(item.showsPreview(canPreview: { $0 == url }))
            XCTAssertFalse(item.showsPreview(canPreview: { _ in false }))
            XCTAssertEqual(try Data(contentsOf: item.url), Data([1, 2]))
        }
    }
}
