// The system's own face at a size. The app's `Font.system(size:weight:design:)`
// (App/ThemedContainers.swift) stands under the system's name and answers in
// the skin's face; this is the way back to the system's when a call names a
// design (monospaced, serif, or `.default` for a glyph).
#if os(iOS)
import SwiftUI

public extension Font {
    static func systemFace(size: CGFloat, weight: Font.Weight?, design: Font.Design) -> Font {
        .system(size: size, weight: weight, design: design)
    }
}
#endif
