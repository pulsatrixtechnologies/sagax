import Foundation
import XCTest
@testable import CompanionCore

final class ServerAddressTests: XCTestCase {
    private let bases = ["http://192.0.2.10:8787", "https://sagax.example", "https://sagax.example:8443/", "http://[2001:db8::1]:8787"]
        .map { URL(string: $0)! }

    private func origin(_ url: URL) -> String {
        "\(url.scheme ?? "")|\(url.host ?? "")|\(url.port.map(String.init) ?? "")|\(url.user ?? "")"
    }

    func testAPathStaysOnTheServer() {
        for base in bases {
            for path in ["/api/media/proxy/abc.def-1_2", "api/media/proxy/abc", "/a/b?x=1&y=%2F%2Fz#t=5", "/@name/picture.png", "@name/picture.png", "/a b.png", "/a//b", "/a/https://other.example/x"] {
                let url = ServerAddress.url(path: path, base: base)
                XCTAssertNotNil(url, "\(path) on \(base)")
                if let url { XCTAssertEqual(origin(url), origin(base), "\(path) on \(base) gave \(url)") }
            }
        }
        XCTAssertEqual(ServerAddress.url(path: "/api/media/proxy/t?x=1", base: bases[0])?.absoluteString, "http://192.0.2.10:8787/api/media/proxy/t?x=1")
        XCTAssertEqual(ServerAddress.url(path: "api/x", base: bases[1])?.absoluteString, "https://sagax.example/api/x")
    }

    func testAnotherServerIsNoAddress() {
        for base in bases {
            for path in [
                "//other.example/a.png", "///other.example/a.png", "//name@other.example/a", "//other.example:8787/a",
                "https://other.example/a.png", "HTTPS://other.example/a.png", "http:other.example", "ftp://other.example/a",
                "data:image/png;base64,AA", "file:///etc/hosts", "javascript:x",
                "/\\other.example/a", "\\\\other.example/a", "/\t/other.example/a", "/\n/other.example/a", "/\r\n/other.example/a",
                " //other.example/a", "/api\n/x", "", " ",
            ] {
                let url = ServerAddress.url(path: path, base: base)
                XCTAssertNil(url, "\(path.debugDescription) on \(base) gave \(url?.absoluteString ?? "")")
            }
        }
    }

    /// Whatever a message writes, an address given back is on the server.
    func testNoCombinationLeavesTheServer() {
        let parts = ["/", "//", "\\", "@", ":", ".", "..", "\t", "\n", " ", "?", "#", "%2F", "%5C", "https:", "other.example", "a"]
        for base in bases {
            for a in parts { for b in parts { for c in parts { for d in parts {
                let path = a + b + c + d
                guard let url = ServerAddress.url(path: path, base: base) else { continue }
                if origin(url) != origin(base) { return XCTFail("\(path.debugDescription) on \(base) gave \(url)") }
            } } } }
        }
    }

    func testTheServersOwnFullAddressIsKept() {
        XCTAssertEqual(ServerAddress.url(path: "https://sagax.example/api/x?y=1", base: bases[1])?.absoluteString, "https://sagax.example/api/x?y=1")
        XCTAssertNil(ServerAddress.url(path: "http://sagax.example/api/x", base: bases[1]))
        XCTAssertNil(ServerAddress.url(path: "https://sagax.example:444/api/x", base: bases[1]))
        XCTAssertNil(ServerAddress.url(path: "https://name@sagax.example/api/x", base: bases[1]))
        XCTAssertNil(ServerAddress.url(path: "https://sagax.example.other.example/x", base: bases[1]))
    }
}
