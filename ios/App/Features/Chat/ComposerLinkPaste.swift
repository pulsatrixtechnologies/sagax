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
    private let singleItem = NSAttributedString.Key("composer.singleItem")

    func textPasteConfigurationSupporting(_ control: UITextPasteConfigurationSupporting,
                                          combineItemAttributedStrings items: [NSAttributedString],
                                          for range: UITextRange) -> NSAttributedString {
        let original = NSMutableAttributedString(string: "")
        for item in items { original.append(item) }
        if items.count == 1, original.length > 0 {
            original.addAttribute(singleItem, value: true, range: NSRange(location: 0, length: original.length))
        }
        return original
    }

    func textPasteConfigurationSupporting(_ control: UITextPasteConfigurationSupporting,
                                          performPasteOf original: NSAttributedString,
                                          to range: UITextRange) -> UITextRange {
        guard let input = control as? UITextInput, original.length > 0 else { return range }
        // A paste can come with an empty range at the selection, which it replaces. A drop comes
        // with one where the words were let go, and touches nothing else.
        let selected = input.selectedTextRange
        var destination = range
        let dropping = (control as? UITextDroppable)?.isTextDropActive == true
        if range.isEmpty, !dropping, let selected,
           input.compare(range.start, to: selected.start) != .orderedAscending,
           input.compare(range.start, to: selected.end) != .orderedDescending { destination = selected }
        guard original.attribute(singleItem, at: 0, effectiveRange: nil) != nil,
              let selected, !selected.isEmpty,
              input.compare(destination.start, to: selected.start) == .orderedSame,
              input.compare(destination.end, to: selected.end) == .orderedSame,
              let all = input.textRange(from: input.beginningOfDocument, to: input.endOfDocument),
              let draft = input.text(in: all) else {
            replace(destination, with: original.string, in: input)
            return input.selectedTextRange ?? range
        }
        let start = input.offset(from: all.start, to: selected.start)
        let selection = NSRange(location: start, length: input.offset(from: selected.start, to: selected.end))
        guard let edit = MarkdownEdits.linkFromPaste(draft: draft, selection: selection, pasted: original.string),
              let first = input.position(from: all.start, offset: edit.range.location),
              let end = input.position(from: first, offset: edit.range.length),
              let target = input.textRange(from: first, to: end) else {
            replace(destination, with: original.string, in: input)
            return input.selectedTextRange ?? range
        }
        // One text-input edit, including when only the label was selected.
        replace(target, with: edit.text, in: input)
        return input.selectedTextRange ?? range
    }

    /// The keyboard reads the field again: its bar kept Cut, Copy and Paste of the selection
    /// the paste had replaced, where Undo belongs.
    private func replace(_ range: UITextRange, with text: String, in input: UITextInput) {
        input.inputDelegate?.selectionWillChange(input)
        input.inputDelegate?.textWillChange(input)
        input.replace(range, withText: text)
        input.inputDelegate?.textDidChange(input)
        input.inputDelegate?.selectionDidChange(input)
    }
}
