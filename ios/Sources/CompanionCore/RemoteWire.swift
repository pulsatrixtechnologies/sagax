import Foundation

/// The remote support protocol uses absolute coordinates and virtual keys.
/// ComputerInputEvent is also used for the bot desktop, whose wire format differs.
public struct RemoteWire {
    private var pointer = RemotePointerEstimate()
    public init() {}

    public static func match(_ code: String, in rows: [RemoteSessionView]) -> RemoteSessionView? {
        guard !code.isEmpty else { return nil }
        return rows.first { $0.state == "connected" && $0.code == code }
    }

    public static func picture(_ bytes: Data) -> Data? {
        let jpeg = bytes.first == 70 ? bytes.dropFirst() : bytes[...]
        return jpeg.starts(with: [0xff, 0xd8]) ? Data(jpeg) : nil
    }

    /// One socket message, and how long to wait before the next one.
    public struct Message: Sendable {
        public let text: String
        public let pauseNanoseconds: UInt64
    }

    /// The server drops what passes 200 events a second, moves aside: a long
    /// paste would lose lines. At 120, a full message still fits on top.
    private static let eventsPerSecond: UInt64 = 120

    public mutating func messages(_ input: [ComputerInputEvent], width: Double, height: Double) throws -> [Message] {
        let events = translate(input, width: width, height: height)
        return try stride(from: 0, to: events.count, by: 64).map { offset in
            let batch = Array(events.dropFirst(offset).prefix(64))
            let counted = UInt64(batch.filter { $0["t"] as? String != "m" }.count)
            return Message(
                text: String(decoding: try JSONSerialization.data(withJSONObject: ["t": "ev", "e": batch]), as: UTF8.self),
                pauseNanoseconds: counted * 1_000_000_000 / Self.eventsPerSecond
            )
        }
    }

    mutating func translate(_ input: [ComputerInputEvent], width: Double, height: Double) -> [[String: Any]] {
        var output = [[String: Any]]()
        for event in input {
            switch event {
            case .move, .moveTo:
                pointer.apply([event], width: width, height: height)
                output.append(["t": "m", "x": Int((pointer.x * 10000).rounded()), "y": Int((pointer.y * 10000).rounded())])
            case let .button(button, action, count):
                let index = button == .left ? 0 : button == .right ? 1 : 2
                for _ in 0..<(count ?? 1) {
                    if action != .up { output.append(["t": "d", "b": index]) }
                    if action != .down { output.append(["t": "u", "b": index]) }
                }
            case let .scroll(_, dy):
                if dy != 0 { output.append(["t": "w", "d": -dy]) }
            case let .key(name, modifiers):
                guard let key = Self.virtualKey(name) else { continue }
                let held = modifiers.map { $0 == .shift ? 16 : $0 == .alt ? 18 : 17 }
                for vk in held + [key] { output.append(["t": "k", "k": vk, "d": 1]) }
                for vk in [key] + held.reversed() { output.append(["t": "k", "k": vk, "d": 0]) }
            case let .text(text):
                var part = ""
                for scalar in text.unicodeScalars {
                    if part.utf16.count + scalar.utf16.count > 256 {
                        output.append(["t": "x", "s": part])
                        part = ""
                    }
                    part.unicodeScalars.append(scalar)
                }
                if !part.isEmpty { output.append(["t": "x", "s": part]) }
            }
        }
        return output
    }

    private static func virtualKey(_ name: String) -> Int? {
        if let key = ["BackSpace": 8, "Tab": 9, "Return": 13, "Escape": 27, "space": 32,
                      "Left": 37, "Up": 38, "Right": 39, "Down": 40, "Delete": 46,
                      "-": 189, "=": 187, "[": 219, "]": 221, "/": 191, ".": 190, ",": 188][name] { return key }
        guard name.count == 1, let byte = name.uppercased().first?.asciiValue,
              (65...90).contains(byte) || (48...57).contains(byte) else { return nil }
        return Int(byte)
    }
}
