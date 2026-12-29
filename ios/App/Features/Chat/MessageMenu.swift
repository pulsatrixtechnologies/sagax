// The long-press menu on a transcript message: reactions, Copy, Select Text,
// then the desktop's message actions (WP1: View Source, Reply, Read Aloud,
// Regenerate, Pin), Edit and retry, Report on a bot's reply, and the
// routed-by line of an Auto room.
// One seam shared by the iPhone's context menu and the iPad's hover row: it
// takes what each action does as closures and decides nothing about layout.
// An action is passed as nil when this message or this pairing cannot do it
// (MessageActionRules, SurfaceGate), and nil hides it: never drawn disabled.
import SwiftUI
import UIKit
import CompanionCore

/// The message actions a row offers, already gated. Built by `MessageRow`.
struct MessageActionSet {
    var reply: (() -> Void)?
    /// View source / hide source; `showingSource` says which.
    var toggleSource: (() -> Void)?
    var showingSource = false
    var speak: (() -> Void)?
    var speaking = false
    var regenerate: (() -> Void)?
    var togglePin: (() -> Void)?
    var pinned = false
    /// An Auto room picked this speaker (RM10).
    var routedBy: RoutedBy?
    /// Report a bot's reply (App Store guideline 1.2): opens the report sheet.
    var report: (() -> Void)?
    /// Another person's line (App Store 1.2): Block or Unblock its author,
    /// for this person only. `personBlocked` says which.
    var toggleBlock: (() -> Void)?
    var personBlocked = false
    var personName = ""
}

struct MessageMenu: View {
    let message: Message
    let chat: Chat
    /// What Copy and Select Text take: the words, never transport tags.
    let visibleText: String
    /// False for an edit the computer has not answered yet.
    let canReact: Bool
    /// A plain text line of yours with no attachments, not pending.
    let canEdit: Bool
    /// Another edit is in flight on this thread.
    let editDisabled: Bool
    var actions = MessageActionSet()
    let selectText: (String) -> Void
    /// "Add reaction": any emoji (#270).
    var addReaction: (() -> Void)? = nil
    let edit: () -> Void
    @EnvironmentObject private var session: Session

    /// The desktop's quick reactions (#270, `QUICK_REACTIONS`).
    static let reactionChoices = ReactionRules.quick

    /// The quick reactions side by side, four to a row of the system menu
    /// (the most it draws whole): one per line, they pushed Reply and the
    /// rest off the screen.
    private var reactionRow: some View {
        // Duet already offers the first four in the parent menu.
        ForEach(Array(stride(from: Theme.isDuet ? 4 : 0, to: Self.reactionChoices.count, by: 4)), id: \.self) { start in
            let row = Array(Self.reactionChoices[start..<min(start + 4, Self.reactionChoices.count)])
            if #available(iOS 16.4, *) {
                ControlGroup { reactionButtons(row) }.controlGroupStyle(.compactMenu)
            } else {
                ControlGroup { reactionButtons(row) }
            }
        }
    }

    private func reactionButtons(_ choices: [String]) -> some View {
        ForEach(choices, id: \.self) { emoji in
            Button {
                Haptics.selection()
                Task { await session.react(to: message, in: chat.threadId, emoji: emoji) }
            } label: {
                // a menu's row draws images only
                Label { Text(verbatim: emoji) } icon: { Image(uiImage: EmojiGlyph.image(emoji)) }
            }
        }
    }

    var body: some View {
        if Theme.isDuet { duet } else { every }
    }

    /// Duet: the reactions in one row, the four things one does with a
    /// message, everything else under More.
    @ViewBuilder private var duet: some View {
        if canReact {
            ControlGroup {
                ForEach(Self.reactionChoices.prefix(4), id: \.self) { emoji in
                    Button(emoji) {
                        Haptics.selection()
                        Task { await session.react(to: message, in: chat.threadId, emoji: emoji) }
                    }
                }
            }
            .modifier(CompactMenuGroup())
        }
        if let reply = actions.reply { Button("Reply", systemImage: "arrowshape.turn.up.left", action: reply) }
        if !visibleText.isEmpty {
            Button("Copy", systemImage: "square.on.square") { PlatformBridge.copyToPasteboard(visibleText) }
            ShareLink(item: visibleText) { Label("Share", systemImage: "square.and.arrow.up") }
        }
        if let report = actions.report { Button("Report", systemImage: "flag", action: report) }
        Menu { every } label: { Label("More", systemImage: "ellipsis") }
    }

    @ViewBuilder private var every: some View {
        if canReact {
            reactionRow
            if let addReaction {
                Button("Add reaction", systemImage: "face.smiling", action: addReaction)
            }
        }
        // no divider here: the two rows above end with their own, and on a
        // phone its height is what kept the last action off the screen
        if !visibleText.isEmpty {
            Button("Copy", systemImage: "doc.on.doc") {
                PlatformBridge.copyToPasteboard(visibleText)
            }
        }
        // Copy above takes the whole reply. Selection happens in a sheet
        // because long-press on the bubble already opens this menu.
        if !visibleText.isEmpty {
            Button("Select Text", systemImage: "selection.pin.in.out") {
                selectText(visibleText)
            }
        }
        if let toggle = actions.toggleSource {
            if actions.showingSource {
                Button("Hide Source", systemImage: "eye", action: toggle)
            } else {
                Button("View Source", systemImage: "chevron.left.forwardslash.chevron.right", action: toggle)
            }
        }
        if let reply = actions.reply {
            Button("Reply", systemImage: "arrowshape.turn.up.left", action: reply)
        }
        if let speak = actions.speak {
            if actions.speaking {
                Button("Stop Speaking", systemImage: "stop.fill", action: speak)
            } else {
                Button("Read Aloud", systemImage: "speaker.wave.2", action: speak)
            }
        }
        if let regenerate = actions.regenerate {
            Button("Regenerate", systemImage: "arrow.clockwise", action: regenerate)
        }
        if let togglePin = actions.togglePin {
            if actions.pinned {
                Button("Unpin", systemImage: "pin.slash", action: togglePin)
            } else {
                Button("Pin", systemImage: "pin", action: togglePin)
            }
        }
        // An attachment edit cannot faithfully reconstruct the upload.
        // Hiding this action is safer than silently dropping the file or
        // sending its computer-local transport path back as prose.
        if canEdit, case let .bot(bot) = chat {
            Divider()
            Button("Edit and retry", systemImage: "pencil") { edit() }
                .disabled(bot.busy == true || editDisabled)
        }
        if let report = actions.report {
            Divider()
            Button("Report", systemImage: "flag", action: report)
        }
        if let toggleBlock = actions.toggleBlock {
            if actions.personBlocked {
                Button("Unblock \(actions.personName)", systemImage: "hand.raised.slash", action: toggleBlock)
            } else {
                Button("Block \(actions.personName)", systemImage: "hand.raised", role: .destructive, action: toggleBlock)
            }
        }
        if let routedBy = actions.routedBy {
            Section {
                Text("Picked by Jev · \(routedBy.percent)%")
            }
        }
    }
}

/// The small row of controls at the top of a menu, where the system has it.
private struct CompactMenuGroup: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) { content.controlGroupStyle(.compactMenu) } else { content }
    }
}

/// An emoji as an image, in its own colours, for the places that draw no
/// text (a menu's row of reactions). Drawn once per emoji.
@MainActor
enum EmojiGlyph {
    private static var drawn: [String: UIImage] = [:]

    static func image(_ emoji: String, size: CGFloat = 22) -> UIImage {
        let key = "\(emoji)-\(size)"
        if let image = drawn[key] { return image }
        let text = NSAttributedString(string: emoji, attributes: [.font: UIFont.systemFont(ofSize: size)])
        let bounds = text.size()
        let image = UIGraphicsImageRenderer(size: bounds)
            .image { _ in text.draw(at: .zero) }
            .withRenderingMode(.alwaysOriginal)
        drawn[key] = image
        return image
    }
}
