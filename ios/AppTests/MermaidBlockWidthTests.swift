import CompanionCore
import SwiftUI
import XCTest

@testable import Sagax

/// A diagram stays inside its message. The block sizes the drawing from the
/// width it measures around it: when the drawing itself could push that width,
/// a diagram already drawn once opened at its natural size, past the edge of
/// the screen, and never came back.
@MainActor
final class MermaidBlockWidthTests: XCTestCase {
    private final class Seen { var width: CGFloat = 0 }

    private func widthDrawn(natural: MermaidDiagrams.Size, column: CGFloat) async throws -> CGFloat {
        let code = "flowchart LR\n  a\(Int(natural.width)) --> b"
        for dark in [false, true] {
            MermaidRenderCache.shared.store(
                .drawn(svg: "<svg xmlns=\"http://www.w3.org/2000/svg\"/>", natural: natural),
                for: MermaidRenderCache.key(code: code, dark: dark, fontSize: 14)
            )
        }
        let seen = Seen()
        let block = MermaidBlockView(code: code)
            .background(GeometryReader { proxy in
                Color.clear
                    .onAppear { seen.width = proxy.size.width }
                    .onChange(of: proxy.size.width) { seen.width = $0 }
            })
            .frame(width: column)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: column, height: 800))
        window.rootViewController = UIHostingController(rootView: block)
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        for _ in 0..<10 {
            window.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        return seen.width
    }

    func testADiagramWiderThanItsColumnIsFittedToIt() async throws {
        let width = try await widthDrawn(natural: .init(width: 1400, height: 300), column: 330)
        XCTAssertEqual(width, 330, accuracy: 1)
    }

    func testANarrowDiagramKeepsTheColumn() async throws {
        let width = try await widthDrawn(natural: .init(width: 120, height: 200), column: 330)
        XCTAssertEqual(width, 330, accuracy: 1)
    }
}
