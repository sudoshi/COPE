import SwiftUI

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

/// Share `isActive` between controls in a form and disable editing and
/// submission while it is true. Only the control owning the draft may clear it.
public struct DictationControl: View {
    @Binding private var text: String
    @Binding private var isActive: Bool
    private let field: String

    public init(text: Binding<String>, isActive: Binding<Bool>, field: String) {
        _text = text
        _isActive = isActive
        self.field = field
    }

    #if os(iOS)
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var engine = DictationEngine()
    @State private var draft: DictationDraft?
    @State private var needsReview = false

    public var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button(action: toggle) {
                Label(buttonTitle, systemImage: engine.isRecording ? "stop.circle.fill" : "mic.fill")
                    .font(CopeFont.bodyStrong)
                    .foregroundStyle(engine.isRecording ? CopeColor.ink : CopeColor.brandInk)
                    .padding(.horizontal, 14)
                    .frame(minWidth: 44, minHeight: 44)
                    .background(engine.isRecording ? CopeColor.claySoft : CopeColor.brandSoft, in: Capsule())
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(isActive && draft == nil)
            .accessibilityIdentifier("dictation.\(field)")
            .accessibilityLabel(buttonLabel)
            .accessibilityHint(draft == nil ? "Adds speech to the end of this field on this device." : "Keeps the text shown.")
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
        .onChange(of: draft != nil && !engine.isActive) { _, ended in
            if ended { finish() }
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

    private var buttonTitle: String {
        if engine.isRecording { return "Listening… Stop" }
        if engine.isFinishing { return "Finishing… Cancel" }
        return draft == nil ? "Dictate" : "Cancel"
    }

    private var buttonLabel: String {
        if engine.isRecording { return "Stop dictating \(field)" }
        return draft == nil ? "Dictate \(field)" : "Cancel dictation for \(field)"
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
        draft = DictationDraft(text: text)
        isActive = true
        engine.start()
        // Immediate failures can happen before SwiftUI observes a state change.
        if !engine.isActive { finish() }
    }

    private func updateText() {
        guard let next = draft?.update(transcript: engine.transcript, currentText: text),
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
        isActive = false
    }
    #else
    public var body: some View { EmptyView() }
    #endif
}
