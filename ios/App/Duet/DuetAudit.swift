// The geometry report of the Duet screens, for the mechanical check of a
// screen pass: with `-duetAudit <path>` the app writes where each part
// stands. DEBUG only, never visible to a person.
import SwiftUI

struct DuetProbe: Equatable, Codable {
    enum Kind: String, Codable { case float, inner, piece }
    var layer: String
    var kind: Kind
    var name: String
    var x, y, w, h: CGFloat
    var opacity: Double
}

#if DEBUG && !STACK_MEASURE
private struct DuetProbeKey: PreferenceKey {
    static var defaultValue: [DuetProbe] = []
    static func reduce(value: inout [DuetProbe], nextValue: () -> [DuetProbe]) { value += nextValue() }
}

private enum DuetAudit {
    static let path: String? = {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: "-duetAudit"), index + 1 < arguments.count else { return nil }
        return arguments[index + 1]
    }()
}

/// The reading itself, behind the part it reports. The branch lives in here,
/// in a background's own content: the part keeps one type with and without
/// the audit, so a chain of parts never nests a stack per probe (#5159).
private struct DuetProbeMark: View {
    let name: String
    let kind: DuetProbe.Kind
    let opacity: Double

    var body: some View {
        if DuetAudit.path != nil {
            GeometryReader { geometry in
                let r = geometry.frame(in: .global)
                Color.clear.preference(key: DuetProbeKey.self, value: [
                    DuetProbe(layer: kind == .inner ? "round" : kind == .piece ? "page" : "chat", kind: kind, name: name,
                              x: r.minX, y: r.minY, w: r.width, h: r.height, opacity: opacity),
                ])
            }
        }
    }
}
#endif

extension View {
    /// Reports a part: a control that floats, a part of the header's round,
    /// or a part of a page where no two may touch. One modifier type in a
    /// Debug build, the view itself in a Release build and in the stack
    /// measure (`STACK_MEASURE`), which reads the tree a phone lays out.
    func duetProbe(_ name: String, kind: DuetProbe.Kind = .piece, opacity: Double = 1) -> some View {
        #if DEBUG && !STACK_MEASURE
        background { DuetProbeMark(name: name, kind: kind, opacity: opacity) }
        #else
        self
        #endif
    }

    func duetReport(_ name: String) -> some View {
        #if DEBUG && !STACK_MEASURE
        onPreferenceChange(DuetProbeKey.self) { probes in
            guard let path = DuetAudit.path else { return }
            try? JSONEncoder().encode(probes).write(to: URL(fileURLWithPath: "\(path)-\(name).json"))
        }
        #else
        self
        #endif
    }
}
