import Foundation
import XCTest
@testable import CompanionCore

final class MessageAttachmentsTests: XCTestCase {
    // M-20261210-026: a link the server could not open says why in the app's
    // words; the server's English reason is never what the person reads.
    func testFileLinkFailureReadsOnlyTheServerStatus() {
        let reason = "the linked file is unavailable"
        XCTAssertEqual(FileLinkFailure(APIError.status(code: 404, message: reason)), .missing)
        XCTAssertEqual(FileLinkFailure(APIError.status(code: 503, message: reason)), .computerOffline)
        XCTAssertEqual(FileLinkFailure(APIError.status(code: 403, message: reason)), .refused)
        XCTAssertEqual(FileLinkFailure(APIError.status(code: 500, message: nil)), .refused)
        XCTAssertEqual(FileLinkFailure(APIError.transport("too large")), .other("too large"))
        XCTAssertEqual(LocalMessageLink.resolve("~/Desktop/drawing.svg"), .desktopFile(path: "~/Desktop/drawing.svg"))
    }

    func testClassifiesWebAndAbsoluteDesktopLinks() throws {
        let web = try XCTUnwrap(LocalMessageLink.resolve("https://example.com/report.md?q=1"))
        XCTAssertEqual(web, .web(try XCTUnwrap(URL(string: "https://example.com/report.md?q=1"))))
        XCTAssertEqual(
            LocalMessageLink.resolve("/Users/milind/Documents/report.md"),
            .desktopFile(path: "/Users/milind/Documents/report.md")
        )
        XCTAssertEqual(
            LocalMessageLink.resolve("file:///Users/milind/My%20Report.md"),
            .desktopFile(path: "/Users/milind/My Report.md")
        )
        XCTAssertEqual(
            LocalMessageLink.resolve(#"C:\Users\Milind\report.md"#),
            .desktopFile(path: #"C:\Users\Milind\report.md"#)
        )
        XCTAssertEqual(
            LocalMessageLink.resolve(try XCTUnwrap(URL(string: #"C:\Users\Milind\report.md"#))),
            .desktopFile(path: #"C:\Users\Milind\report.md"#)
        )
        XCTAssertEqual(
            LocalMessageLink.resolve("file:///C:/Users/Milind/report.md"),
            .desktopFile(path: "C:/Users/Milind/report.md")
        )
        XCTAssertEqual(
            LocalMessageLink.resolve(#"\\server\share\report.md"#),
            .desktopFile(path: #"\\server\share\report.md"#)
        )
        XCTAssertEqual(
            LocalMessageLink.resolve("file://server/share/report.md"),
            .desktopFile(path: #"\\server\share\report.md"#)
        )
        XCTAssertEqual(
            LocalMessageLink.resolve("//files.example.com/report.md"),
            .web(try XCTUnwrap(URL(string: "https://files.example.com/report.md")))
        )
        XCTAssertEqual(
            LocalMessageLink.resolve("docs/My Report.md"),
            .desktopFile(path: "docs/My Report.md")
        )
        XCTAssertEqual(
            LocalMessageLink.resolve("./reports/Quarter%20One.md?download=1#latest"),
            .desktopFile(path: "./reports/Quarter One.md")
        )
        XCTAssertEqual(
            LocalMessageLink.resolve("/C:/posix/report.md"),
            .desktopFile(path: "/C:/posix/report.md")
        )
    }

    func testRejectsMalformedEmptyAndCustomSchemeLinks() {
        XCTAssertNil(LocalMessageLink.resolve("#section"))
        XCTAssertNil(LocalMessageLink.resolve("?download=1"))
        XCTAssertNil(LocalMessageLink.resolve("sagax://pair?token=secret"))
        XCTAssertNil(LocalMessageLink.resolve("javascript:alert(1)"))
        XCTAssertNil(LocalMessageLink.resolve("https:///missing-host.md"))
        XCTAssertNil(LocalMessageLink.resolve("file:///tmp/report.md?replace=1"))
        XCTAssertNil(LocalMessageLink.resolve("docs/bad%ZZ.md"))
        XCTAssertNil(LocalMessageLink.resolve("/tmp/bad\0name.md"))
    }

    // MARK: - A path in backticks is a file link (#7350)

    /// The desktop links a backticked span only when the chat's one file-path
    /// rule (shared/local-path.ts) judges it a local path. The phone's rule
    /// must say the same: every case below is one of the desktop's tests
    /// (shared/local-path.test.ts, shared/markdown-plain-paths.test.ts).
    func testBacktickedPathJudgedByTheChatFilePathRule() {
        // home, absolute and UNC paths, `file://` URLs: places on the computer
        XCTAssertTrue(LocalMessageLink.looksLikeLocalPath("~/Desktop/note.md"))
        XCTAssertTrue(LocalMessageLink.looksLikeLocalPath("/Users/ada/reports/q3.md"))
        XCTAssertTrue(LocalMessageLink.looksLikeLocalPath("/tmp/report.pdf"))
        // a folder under a home, drive or share root is a place too
        XCTAssertTrue(LocalMessageLink.looksLikeLocalPath("~/Desktop/reports"))
        XCTAssertTrue(LocalMessageLink.looksLikeLocalPath(#"D:\Sagax\Exports"#), "drive folder: D:\\Sagax\\Exports")
        XCTAssertTrue(LocalMessageLink.looksLikeLocalPath(#"\\fileserver\team\plans"#), "UNC share root")
        XCTAssertTrue(LocalMessageLink.looksLikeLocalPath("file:///Users/ada/My%20Report.md"))
        // a bare root is not a file, and neither is an API route: no
        // extension, no home or drive prefix
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath("/Users"))
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath("/service/tickets/123"))
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath("/api/bots"))
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath("reports/q3.md"), "relative: the route resolves it, not this rule")
        // prose, commands, identifiers, web links, wildcards
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath("npm test"))
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath("useState"))
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath("and/or"))
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath("https://example.com/a.md"))
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath("/Users/ada/a*.md"))
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath("/Users/ada/\(String(repeating: "x", count: 1100)).md"), "over 1024")
        XCTAssertFalse(LocalMessageLink.looksLikeLocalPath(""))
    }

    /// A backticked path becomes the Markdown link a tap already follows;
    /// code that is not a path stays code.
    func testBacktickedPathsBecomeFileLinks() {
        XCTAssertEqual(
            LocalMessageLink.linkingBacktickedPaths(in: "Saved it to `~/Desktop/drawing.svg`, take a look."),
            "Saved it to [`~/Desktop/drawing.svg`](~/Desktop/drawing.svg), take a look."
        )
        XCTAssertEqual(
            LocalMessageLink.linkingBacktickedPaths(in: "Open `/Users/someone/My Reports/q3 final.md` now."),
            "Open [`/Users/someone/My Reports/q3 final.md`](/Users/someone/My Reports/q3 final.md) now."
        )
        XCTAssertEqual(
            LocalMessageLink.linkingBacktickedPaths(in: "See `C:\\Users\\someone\\report.md` for the report."),
            "See [`C:\\Users\\someone\\report.md`](C:\\Users\\someone\\report.md) for the report."
        )
        // plain code that is not a path stays a code span
        XCTAssertEqual(
            LocalMessageLink.linkingBacktickedPaths(in: "Run `npm test` in `src`."),
            "Run `npm test` in `src`."
        )
        // two paths in one reply, and code that is not a path between them:
        // each span is judged on its own
        XCTAssertEqual(
            LocalMessageLink.linkingBacktickedPaths(in: "Open `~/Desktop/my drawing.svg` now, then run `npm test`."),
            "Open [`~/Desktop/my drawing.svg`](~/Desktop/my drawing.svg) now, then run `npm test`."
        )
        // an API route in backticks stays code next to a real path
        XCTAssertEqual(
            LocalMessageLink.linkingBacktickedPaths(in: "Try `/api/bots/42` or `/tmp/report.pdf`."),
            "Try `/api/bots/42` or [`/tmp/report.pdf`](/tmp/report.pdf)."
        )
        // after a span whose content is not a path, the search resumes past
        // its closing backtick: the text after is kept once
        XCTAssertEqual(
            LocalMessageLink.linkingBacktickedPaths(in: "`npm test` reads ~/Desktop/a.svg"),
            "`npm test` reads ~/Desktop/a.svg"
        )
    }

    func testAttachmentPolicyAcceptsSupportedImageAndMarkdown() throws {
        let attachments = [
            PendingMessageAttachment(
                data: Data([0x89, 0x50]),
                name: "photo.png",
                mime: "IMAGE/PNG; charset=binary",
                kind: .image
            ),
            PendingMessageAttachment(
                data: Data("# Notes".utf8),
                name: "notes.md",
                mime: "text/markdown",
                kind: .file
            ),
        ]

        XCTAssertNoThrow(try AttachmentPolicy.validate(attachments))
        XCTAssertEqual(AttachmentPolicy.kind(forMIME: " IMAGE/JPEG "), .image)
        XCTAssertEqual(AttachmentPolicy.kind(forMIME: "application/pdf"), .file)
        XCTAssertEqual(AttachmentPolicy.kind(forMIME: "application/zip"), .file)
    }

    func testAttachmentPolicyRejectsCountTypeNameAndSize() {
        let valid = PendingMessageAttachment(
            data: Data([1]), name: "notes.txt", mime: "text/plain", kind: .file
        )
        XCTAssertThrowsError(try AttachmentPolicy.validate(Array(repeating: valid, count: 33))) {
            XCTAssertEqual($0 as? AttachmentPolicyError, .tooManyItems)
        }
        XCTAssertThrowsError(try AttachmentPolicy.validate([
            PendingMessageAttachment(data: Data([1]), name: "program.exe", mime: "application/x-msdownload", kind: .file),
        ])) {
            XCTAssertEqual($0 as? AttachmentPolicyError, .unsupportedType("program.exe"))
        }
        XCTAssertThrowsError(try AttachmentPolicy.validate([
            PendingMessageAttachment(data: Data([1]), name: "../notes.txt", mime: "text/plain", kind: .file),
        ])) {
            XCTAssertEqual($0 as? AttachmentPolicyError, .invalidName)
        }
        XCTAssertThrowsError(try AttachmentPolicy.validate([
            PendingMessageAttachment(
                data: Data(repeating: 0, count: AttachmentPolicy.maximumImageBytes + 1),
                name: "huge.png",
                mime: "image/png",
                kind: .image
            ),
        ])) {
            XCTAssertEqual($0 as? AttachmentPolicyError, .itemTooLarge(name: "huge.png", limitMB: 32))
        }
    }

    func testImageLimitMatchesTheServer() {
        // server/attachments/attachments.ts IMAGE_MAX_BYTES (32 MiB since #899); a server test reads this file too.
        XCTAssertEqual(AttachmentPolicy.maximumImageBytes, 32 * 1_024 * 1_024)
        XCTAssertEqual(AttachmentPolicy.maximumImageMegabytes, 32)
        XCTAssertNoThrow(try AttachmentPolicy.validate([
            PendingMessageAttachment(
                data: Data(repeating: 0, count: 12 * 1_024 * 1_024),
                name: "photo.jpg",
                mime: "image/jpeg",
                kind: .image
            ),
        ]))
    }
}
