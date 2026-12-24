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

#if DEBUG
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
#endif

extension View {
    /// Reports a part: a control that floats, a part of the header's round,
    /// or a part of a page where no two may touch.
    @ViewBuilder
    func duetProbe(_ name: String, kind: DuetProbe.Kind = .piece, opacity: Double = 1) -> some View {
        #if DEBUG
        if DuetAudit.path == nil { self } else {
            background(GeometryReader { geometry in
                let r = geometry.frame(in: .global)
                Color.clear.preference(key: DuetProbeKey.self, value: [
                    DuetProbe(layer: kind == .inner ? "round" : kind == .piece ? "page" : "chat", kind: kind, name: name,
                              x: r.minX, y: r.minY, w: r.width, h: r.height, opacity: opacity),
                ])
            })
        }
        #else
        self
        #endif
    }

    @ViewBuilder
    func duetReport(_ name: String) -> some View {
        #if DEBUG
        if let path = DuetAudit.path {
            onPreferenceChange(DuetProbeKey.self) { probes in
                try? JSONEncoder().encode(probes).write(to: URL(fileURLWithPath: "\(path)-\(name).json"))
            }
        } else { self }
        #else
        self
        #endif
    }
}
