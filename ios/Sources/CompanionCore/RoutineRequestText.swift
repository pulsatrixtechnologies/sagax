// The text of a routine card, read back into its fields: the server writes
// one field a line, then a blank line and the instructions
// (server/routines/routine-card-text.ts, src/components/ProposalBody.tsx).
import Foundation

public struct RoutineRequestText: Equatable, Sendable {
    public struct Field: Equatable, Sendable {
        /// "Name", or nil for a line that is a sentence.
        public var label: String?
        public var value: String
    }

    public var fields: [Field]
    public var instructionsLabel = ""
    /// The instructions as written, whatever lines they hold; nil on a card without them.
    public var instructions: String?

    public init(_ text: String) {
        var head = Substring(text)
        for mark in ["Instructions:", "Instructions :"] {
            // the first blank line ends the fields: no field holds a line break
            guard let blank = text.range(of: "\n\n"), text[blank.upperBound...].hasPrefix(mark + "\n") else { continue }
            head = text[..<blank.lowerBound]
            instructionsLabel = mark
            instructions = String(text[blank.upperBound...].dropFirst(mark.count + 1))
        }
        fields = head.split(separator: "\n", omittingEmptySubsequences: true).map { line in
            guard let colon = line.range(of: ": "), line.distance(from: line.startIndex, to: colon.lowerBound) <= 60 else {
                return Field(label: nil, value: String(line))
            }
            return Field(label: line[..<colon.lowerBound].trimmingCharacters(in: .whitespaces), value: String(line[colon.upperBound...]))
        }
    }
}
