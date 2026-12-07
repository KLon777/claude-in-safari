// Touch ID, Apple Watch or the Mac password for confirmations: proves a person at the Mac said yes.
import Foundation
import LocalAuthentication

func confirmOwner(_ reason: String, _ k: @escaping (Bool) -> Void) {
    // Test hook (tools/policy_test.py): CIS_OWNER_ANSWER=yes|no answers without the system prompt.
    if let a = ProcessInfo.processInfo.environment["CIS_OWNER_ANSWER"] { return k(a == "yes") }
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
