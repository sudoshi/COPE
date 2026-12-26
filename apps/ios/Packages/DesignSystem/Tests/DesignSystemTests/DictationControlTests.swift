import XCTest
@testable import DesignSystem

final class DictationControlTests: XCTestCase {
    func testRevisedPartialReplacesOnlySpeech() {
        var draft = DictationDraft(text: "Earlier.")
        XCTAssertEqual(draft.update(transcript: "I'm", currentText: "Earlier."), "Earlier. I'm")
        XCTAssertEqual(draft.update(transcript: "I am well.", currentText: "Earlier. I'm"), "Earlier. I am well.")
        XCTAssertEqual(draft.update(transcript: "I am well.", currentText: "Earlier. I am well."), "Earlier. I am well.")
    }

    func testWhitespaceAndParagraphsArePreserved() {
        for prefix in ["", "First line\n", "Note:  "] {
            var draft = DictationDraft(text: prefix)
            XCTAssertEqual(draft.update(transcript: "  Hello  ", currentText: prefix), prefix + "Hello")
        }
    }

    func testEmptyFinalDoesNotEraseLastPartial() {
        var draft = DictationDraft(text: "")
        XCTAssertEqual(draft.update(transcript: "Hello", currentText: ""), "Hello")
        XCTAssertEqual(draft.update(transcript: "\n ", currentText: "Hello"), "Hello")
    }

    func testLateResultCannotReplaceManualEdit() {
        var draft = DictationDraft(text: "My note")
        XCTAssertEqual(draft.update(transcript: "one", currentText: "My note"), "My note one")
        XCTAssertNil(draft.update(transcript: "won", currentText: "My note 1"))
        XCTAssertNil(draft.update(transcript: "won", currentText: ""))
    }

    func testRepeatedSessionsPreserveUnicodeAndDoNotTruncateForValidation() {
        let original = String(repeating: "🌷", count: 500)
        var draft = DictationDraft(text: original)
        XCTAssertEqual(draft.update(transcript: "New", currentText: original), original + " New")
        var next = DictationDraft(text: draft.rendered)
        XCTAssertEqual(next.update(transcript: "day", currentText: draft.rendered), original + " New day")
    }
}
