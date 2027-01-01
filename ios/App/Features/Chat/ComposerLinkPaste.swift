import CompanionCore
import SwiftUI
import UIKit

extension View {
    func composerLinkPaste(_ focused: Bool) -> some View {
        onValueChange(of: focused, initial: true) { active in
            guard active else { return }
            DispatchQueue.main.async {
                guard let field = FirstResponderFinder.find() as? UITextPasteConfigurationSupporting,
                      field.pasteDelegate == nil else { return }
                field.pasteDelegate = ComposerLinkPaste.shared
            }
        }
    }
}

/// Let UIKit register the paste as one undoable edit. A correction of
/// an existing link replaces its destination, never nests its label.
@MainActor
private final class ComposerLinkPaste: NSObject, UITextPasteDelegate {
    static let shared = ComposerLinkPaste()

    func textPasteConfigurationSupporting(_ control: UITextPasteConfigurationSupporting,
                                          combineItemAttributedStrings items: [NSAttributedString],
                                          for range: UITextRange) -> NSAttributedString {
        let original = NSMutableAttributedString(string: "")
        for item in items { original.append(item) }
        guard items.count == 1, let input = control as? UITextInput,
              let selected = input.selectedTextRange, !selected.isEmpty,
              let all = input.textRange(from: input.beginningOfDocument, to: input.endOfDocument),
              let draft = input.text(in: all) else { return original }
        let start = input.offset(from: all.start, to: selected.start)
        let selection = NSRange(location: start, length: input.offset(from: selected.start, to: selected.end))
        guard let edit = MarkdownEdits.linkFromPaste(draft: draft, selection: selection, pasted: original.string),
              let first = input.position(from: all.start, offset: edit.range.location),
              let end = input.position(from: first, offset: edit.range.length),
              let target = input.textRange(from: first, to: end) else { return original }
        if edit.range != selection { input.selectedTextRange = target }
        return NSAttributedString(string: edit.text)
    }
}
