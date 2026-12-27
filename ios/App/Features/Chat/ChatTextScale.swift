// The phone's own sizes are measured points, equal to the reference at the
// system's default text size (Theme.Font). What is read (a conversation, the
// home's rows, the message being written) also follows Settings > Display >
// Text Size: every measured size times one factor, 1 at the default, so the
// default look does not move by a pixel. Bars and round buttons keep their
// size, as the system's own do.
import SwiftUI
import UIKit

enum ChatTextScale {
    /// The body style's growth at `size`, held where a bubble still holds a
    /// few words per line.
    static func of(_ size: DynamicTypeSize, most: CGFloat = 2.4) -> CGFloat {
        // Duet's own face already follows the text size (`SkinPalette.textScale`): one scale, not both
        if Theme.isDuet { return 1 }
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
        let scaled = UIFontMetrics(forTextStyle: .body).scaledValue(for: 17, compatibleWith: traits) / 17
        return min(max(scaled, 0.85), most)
    }
}

/// "Today 4:53 PM" between two stretches of a conversation.
struct TranscriptStamp: View {
    @Environment(\.themePalette) var themePalette
    @Environment(\.dynamicTypeSize) private var typeSize
    let date: Date

    var body: some View {
        Text(RelativeStamp.separator(date))
            .font(Theme.font(11 * ChatTextScale.of(typeSize, most: 1.8)))
            .foregroundStyle(Theme.chatTimestamp)
    }
}
