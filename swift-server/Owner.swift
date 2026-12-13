// Touch ID, Apple Watch or the Mac password for confirmations: proves a person at the Mac said yes.
import Foundation
import LocalAuthentication

func confirmOwner(_ reason: String, _ k: @escaping (Bool) -> Void) {
#if CIS_TEST
    // Test builds only (swiftc -D CIS_TEST; tools/policy_test.py), never in the public build: no environment variable can answer for the person there.
    // Test hook (tools/policy_test.py): CIS_OWNER_ANSWER=yes|no answers without the system prompt.
    if let a = ProcessInfo.processInfo.environment["CIS_OWNER_ANSWER"] { return k(a == "yes") }
    // Screenshots only (the VM has no Touch ID): CIS_OWNER_PREVIEW=1 shows a plain dialog with the same reason and nothing proves a person
    // said yes; any button press is the answer. Never set it for real work.
    if ProcessInfo.processInfo.environment["CIS_OWNER_PREVIEW"] != nil {
        let ru = (ProcessInfo.processInfo.environment["CIS_LANG"] ?? Locale.preferredLanguages.first ?? "en").hasPrefix("ru")
        let text = (ru ? "Приложение «Claude Safari Server» пытается " : "\u{201C}Claude Safari Server\u{201D} is trying to ") + reason + "."
        let ok = ru ? "Использовать пароль…" : "Use Password…", no = ru ? "Отменить" : "Cancel"
        func q(_ s: String) -> String { String(String.UnicodeScalarView(s.unicodeScalars.filter { $0.value >= 32 && $0 != "\"" && $0 != "\\" })) }
        let script = "tell application \"System Events\"\nactivate\ndisplay dialog \"\(q(text))\" with title \"Preview (not Touch ID)\" buttons {\"\(no)\", \"\(ok)\"} default button \"\(ok)\" cancel button \"\(no)\"\nend tell"
        DispatchQueue.global().async {
            let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript"); p.arguments = ["-e", script]
            let out = Pipe(); p.standardOutput = out; p.standardError = Pipe()
            var yes = false
            do { try p.run(); let t = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self); p.waitUntilExit(); yes = p.terminationStatus == 0 && t.contains("button returned:" + ok) } catch {}
            k(yes)
        }
        return
    }
#endif
    let ctx = LAContext()
    var err: NSError?
    // deviceOwnerAuthentication: Touch ID, or the login password when there is no sensor or it is locked out.
    guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else { return k(false) }
    // Nobody answering is a no, after a minute (the system prompt itself never gives up, and the agent's call would hang).
    let lock = NSLock(); var answered = false
    func once(_ ok: Bool) { lock.lock(); let first = !answered; answered = true; lock.unlock(); if first { k(ok) } }
    DispatchQueue.global().asyncAfter(deadline: .now() + 60) { ctx.invalidate(); once(false) }
    // After an answer (Touch ID, Apple Watch or password) close the prompt at once: an Apple Watch approval can leave it on screen.
    ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, _ in once(ok); ctx.invalidate() }
}
