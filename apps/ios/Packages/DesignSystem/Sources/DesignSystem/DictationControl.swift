import SwiftUI
#if os(iOS)
import UIKit
#endif

/// Recognition returns a revised transcript on every callback. Only replace
/// this session's suffix, and yield to edits made outside this control.
struct DictationDraft {
    private let original: String
    private(set) var rendered: String

    init(text: String) {
        original = text
        rendered = text
    }

    mutating func update(transcript: String, currentText: String) -> String? {
        guard currentText == rendered else { return nil }
        let speech = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !speech.isEmpty else { return rendered }
        let needsSpace = original.last.map { !$0.isWhitespace } ?? false
        rendered = original + (needsSpace ? " " : "") + speech
        return rendered
    }
}

/// Prose appends immediately. Short, structured values need an explicit
/// review before replacing anything, especially a dose or an existing unit.
public enum DictationInput: Sendable {
    case prose, value, email

    func proposedValue(_ transcript: String) -> String {
        let trimmed = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        guard self == .email else { return trimmed }
        // Keep the suggestion editable. Never guess numbers, units or doses.
        return trimmed
            .replacingOccurrences(of: " at ", with: "@", options: .caseInsensitive)
            .replacingOccurrences(of: " dot ", with: ".", options: .caseInsensitive)
            .filter { !$0.isWhitespace }
    }
}

public extension View {
    /// A compact microphone beside a field. Share isActive across a form
    /// and gate all actions that submit, replace or share its contents.
    func dictationInput(text: Binding<String>, isActive: Binding<Bool>, field: String,
                        kind: DictationInput = .prose, context: String? = nil) -> some View {
        DictationAccessory(text: text, isActive: isActive, field: field, kind: kind,
                           context: context, input: self)
    }
}

/// A full-size, labeled action for multi-line editors.
public struct DictationControl: View {
    @Binding private var text: String
    @Binding private var isActive: Bool
    private let field: String

    public init(text: Binding<String>, isActive: Binding<Bool>, field: String) {
        _text = text
        _isActive = isActive
        self.field = field
    }

    public var body: some View {
        DictationAccessory(text: $text, isActive: $isActive, field: field, kind: .prose,
                           context: nil, input: EmptyView())
    }
}

private struct DictationAccessory<Input: View>: View {
    @Binding var text: String
    @Binding var isActive: Bool
    let field: String
    let kind: DictationInput
    let context: String?
    let input: Input

    #if os(iOS)
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var engine = DictationEngine()
    @State private var draft: DictationDraft?
    @State private var needsReview = false

    private var inline: Bool { Input.self != EmptyView.self }
    private var proposed: String { kind.proposedValue(engine.transcript) }
    private var reviewing: Bool {
        kind != .prose && draft != nil && !engine.isActive && !proposed.isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .center, spacing: 8) {
                input.disabled(isActive)
                if !reviewing { microphone }
            }
            if inline && draft != nil && engine.isActive {
                Text(buttonTitle).font(CopeFont.callout).foregroundStyle(CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if kind != .prose, draft != nil, !proposed.isEmpty {
                Text(verbatim: proposed).font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true).privacySensitive()
            }
            if reviewing {
                reviewActions
            }
            if let error = engine.errorMessage {
                Text(error)
                    .font(CopeFont.callout)
                    .foregroundStyle(CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if needsReview && draft == nil && !text.isEmpty {
                Text("Review the dictated text and correct any mistakes.")
                    .font(CopeFont.callout)
                    .foregroundStyle(CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .onChange(of: engine.transcript) { updateText() }
        .onChange(of: draft != nil && !engine.isActive && !reviewing) { _, ended in
            if ended { finish() }
        }
        .onChange(of: engine.errorMessage) { _, error in
            if let error, UIAccessibility.isVoiceOverRunning {
                UIAccessibility.post(notification: .announcement, argument: error)
            }
        }
        .onChange(of: text) {
            if let draft, draft.rendered != text { finish() }
            if text.isEmpty { needsReview = false }
        }
        .onChange(of: scenePhase) {
            if scenePhase == .background { finish() }
        }
        .onDisappear { finish() }
    }

    private var microphone: some View {
        Button(action: toggle) {
            HStack(spacing: 6) {
                Image(systemName: engine.isRecording ? "stop.circle.fill" : draft == nil ? "mic.fill" : "xmark")
                    .font(.body.weight(.semibold))
                if !inline {
                    Text(buttonTitle).font(CopeFont.bodyStrong)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .foregroundStyle(engine.isRecording ? CopeColor.ink : CopeColor.brandInk)
            .padding(.horizontal, inline ? 6 : 14)
            .padding(.vertical, 6)
            .frame(minWidth: 44, minHeight: 44)
            .background(engine.isRecording ? CopeColor.claySoft : CopeColor.brandSoft,
                        in: RoundedRectangle(cornerRadius: 22))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .layoutPriority(1)
        .disabled(isActive && draft == nil)
        .accessibilityIdentifier("dictation.\(field)")
        .accessibilityLabel(buttonLabel)
        .accessibilityValue(engine.isRecording ? "Listening" : engine.isFinishing ? "Finishing" : "")
        .accessibilityHint(buttonHint)
    }

    private var reviewActions: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Check the words and numbers before using them.")
                .font(CopeFont.callout).foregroundStyle(CopeColor.ink2)
                .fixedSize(horizontal: false, vertical: true)
            Button {
                guard let draft, draft.rendered == text else { finish(); return }
                let value = proposed
                finish()
                text = value
            } label: {
                Label(text.isEmpty ? "Use text" : "Replace text", systemImage: "checkmark.circle")
                    .frame(minHeight: 44)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityIdentifier("dictation.use.\(field)")
            Button { finish() } label: {
                Text("Discard dictation")
                    .frame(minHeight: 44)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityIdentifier("dictation.discard.\(field)")
        }
        .font(CopeFont.bodyStrong)
        .buttonStyle(.borderless)
        .controlSize(.large)
        .tint(CopeColor.brandInk)
    }

    private var buttonTitle: String {
        if engine.isRecording { return "Listening… Stop" }
        if engine.isFinishing { return "Finishing… Cancel" }
        return draft == nil ? "Dictate" : "Cancel"
    }

    private var buttonLabel: String {
        let name = context ?? field
        if engine.isRecording { return "Stop dictating \(name)" }
        return draft == nil ? "Dictate \(name)" : "Cancel dictation for \(name)"
    }

    private var buttonHint: String {
        if draft != nil { return kind == .prose ? "Keeps the text shown." : "Review before using the text." }
        return kind == .prose ? "Adds speech to the end of this field on this device."
            : "Dictate on this device, then review before using the text."
    }

    private func toggle() {
        if engine.isRecording {
            engine.finishRecording()
            return
        }
        if draft != nil {
            finish()
            return
        }
        guard !isActive else { return }
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        draft = DictationDraft(text: text)
        needsReview = false
        isActive = true
        engine.start()
        // Immediate failures can happen before SwiftUI observes a state change.
        if !engine.isActive { finish() }
    }

    private func updateText() {
        guard kind == .prose,
              let next = draft?.update(transcript: engine.transcript, currentText: text),
              next != text else { return }
        text = next
        needsReview = true
    }

    private func finish() {
        guard draft != nil else { return }
        // A final transcript and completion can arrive in the same render pass.
        updateText()
        if engine.isActive { engine.stop() }
        draft = nil
        engine.clearTranscript()
        isActive = false
    }
    #else
    var body: some View { input }
    #endif
}
