// Pause switch and status file, for a menu bar panel or any script.
//   ~/.claude-in-safari/paused       exists -> every tool call is refused until it is removed (claude-safari-server --pause / --resume)
//   ~/.claude-in-safari/status.json  written by the running server: version, whether the Safari extension is connected,
//                                    when the last tool call happened, and whether it is paused.
import Foundation

let pausedURL = home.appendingPathComponent(".claude-in-safari/paused")
let statusURL = home.appendingPathComponent(".claude-in-safari/status.json")
var lastCallAt: Double? = nil
var lastStatusWrite = 0.0

/// Pause files. `paused` is for everyone (the popup, --pause); `paused.<agent>` is one agent's own (the pill's pause and Stop on the tab
/// that agent works in). A call is refused if either exists for its agent; a nil agent (the popup) sees only the shared one.
func agentPausedURL(_ agent: String) -> URL { home.appendingPathComponent(".claude-in-safari/paused." + agent) }
func activePausedURL(_ agent: String?) -> URL? {
    let fm = FileManager.default
    if fm.fileExists(atPath: pausedURL.path) { return pausedURL }
    if let a = agent, fm.fileExists(atPath: agentPausedURL(a).path) { return agentPausedURL(a) }
    return nil
}
func removeAllPauses() { // the popup's Resume: everyone's
    let fm = FileManager.default, dir = pausedURL.deletingLastPathComponent()
    try? fm.removeItem(at: pausedURL)
    for f in (try? fm.contentsOfDirectory(atPath: dir.path)) ?? [] where f.hasPrefix("paused.") { try? fm.removeItem(at: dir.appendingPathComponent(f)) }
}
func isPaused(_ agent: String? = agentID) -> Bool { activePausedURL(agent) != nil }
// Two kinds of pause, one file. "session" (the pill, Space): for this piece of work only; it ends (as a Stop) by itself after
// PAUSE_KEEP (30 minutes) without a call: the agent's waiting calls (safari_wait_for_user) keep it alive, a forgotten pause ends. Empty (the popup's "Pause for everyone", --pause, Esc):
// stays until resumed.
// A third content, "stop" (the pill's or popup's Stop): the task is over. Its calls are refused at once, and the file goes away
// after a quiet minute, so the next task starts normally.
func pauseKind(_ agent: String? = agentID) -> String? {
    guard let u = activePausedURL(agent) else { return nil }
    let s = (try? String(contentsOf: u, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return s.isEmpty ? (u == pausedURL ? "all" : "session") : s
}
func pauseSession(_ agent: String? = agentID) -> Bool { pauseKind(agent) == "session" }
func isStopped(_ agent: String? = agentID) -> Bool { pauseKind(agent) == "stop" }
let TASK_QUIET = 60.0 // the same quiet minute after which the pill goes away
let PAUSE_KEEP = Double(ProcessInfo.processInfo.environment["CIS_PAUSE_KEEP"] ?? "") ?? 1800 // seconds a task pause lasts without any call of the agent
/// Stop: ends the task now. Its waiting and later calls are refused, the recording is closed, windows go back, the pill says so.
/// agent: the one whose task it is (the pill on its tab); nil = everyone's (the popup's Stop).
func stopTask(_ why: String, agent: String? = agentID) {
    if ["all", "off"].contains(pauseKind(agent) ?? "") { return } // a pause for everyone stays as it is
    try? FileManager.default.createDirectory(at: pausedURL.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    FileManager.default.createFile(atPath: (agent.map(agentPausedURL) ?? pausedURL).path, contents: Data("stop".utf8), attributes: [.posixPermissions: 0o600])
    writeStatus(force: true); journalEvent(why == "expired" ? "pause ended: task stopped" : "stop", host: "")
    recEndNow(agent)
    FileManager.default.createFile(atPath: windowsBackURL(agent).path, contents: Data(), attributes: [.posixPermissions: 0o600])
    call("task_ended", ["why": why, "agent": agent.map { $0 as Any } ?? NSNull()], timeout: 3) { _ in }
}
func pauseTick() {
    guard let u = activePausedURL(agentID), let k = pauseKind(), k != "all", k != "off", let m = (try? FileManager.default.attributesOfItem(atPath: u.path))?[.modificationDate] as? Date,
          Date().timeIntervalSince(m) > PAUSE_KEEP else { return }
    // A task pause nobody resumed for PAUSE_KEEP: the task is stopped (said on the pill), never silently resumed.
    if k == "session" { return stopTask("expired") }
    try? FileManager.default.removeItem(at: u); writeStatus(force: true)
}
// One waiting call stays below the clients' own request timeout (about 60 s): a longer wait would be dropped by the client while the
// server went on, and the action would then run after the person resumes, when nobody asked for it any more.
let PAUSE_WAIT = Int(ProcessInfo.processInfo.environment["CIS_PAUSE_WAIT"] ?? "") ?? 50 // seconds; tests make it short
/// Ids of the requests the client cancelled (notifications/cancelled): a call that waits on a pause gives up and does nothing.
var cancelledRequests = Set<String>()
/// A call that finds the pause: shows the paused pill, then waits up to PAUSE_WAIT s for the person to resume.
func waitResume(_ reqID: Any? = nil, _ done: @escaping (Bool) -> Void) {
    if let u = activePausedURL(agentID) { try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: u.path) } // the session goes on
    writeStatus()
    call("show_paused", [String: Any](), timeout: 3) { _ in }
    var n = 0
    func tick() {
        if let r = reqID, cancelledRequests.remove("\(r)") != nil { return done(false) }
        if isStopped() { return done(false) }
        if !isPaused() { return done(true) }
        n += 1
        if n >= PAUSE_WAIT * 2 { return done(false) }
        Q.asyncAfter(deadline: .now() + 0.5, execute: tick)
    }
    Q.asyncAfter(deadline: .now() + 0.5, execute: tick)
}
/// safari_wait_for_user: the agent waits for the person (who paused to sign in, for example) until they continue or stop the task.
/// Each call waits up to PAUSE_WAIT s and says what happened; the agent calls it again while it says the person is still busy.
func waitForUser(_ reqID: Any, _ done: @escaping (String, Bool) -> Void) {
    func touch() { if let u = activePausedURL(agentID) { try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: u.path) } }
    if isStopped() { touch(); return done(STOPPED_MESSAGE, true) }
    if pauseKind() == "off" { return done(OFF_MESSAGE, false) } // the extension is off (the popup's switch): nothing to wait for in a loop
    if !isPaused() { return done(NOT_PAUSED_MESSAGE, false) }
    touch(); writeStatus()
    call("show_paused", [String: Any](), timeout: 3) { _ in }
    var n = 0
    func tick() {
        if cancelledRequests.remove("\(reqID)") != nil { return done("cancelled", true) }
        if isStopped() { return done(STOPPED_MESSAGE, true) }
        if !isPaused() { return done(RESUMED_MESSAGE, false) }
        n += 1
        if n % 20 == 0 { touch() } // every 10 s: this pause is still being waited for
        if n >= PAUSE_WAIT * 2 { return done(STILL_WAITING_MESSAGE, false) }
        Q.asyncAfter(deadline: .now() + 0.5, execute: tick)
    }
    Q.asyncAfter(deadline: .now() + 0.5, execute: tick)
}

let STOPPED_MESSAGE = "The user stopped this task in Claude in Safari. Nothing was done. Do not retry: tell the user you stopped and wait for their next request."
let PAUSED_MESSAGE = "The user paused Claude's access to Safari (they may need time, for example to sign in, or have turned Claude off). Nothing was done. Do not retry the action: call safari_wait_for_user, it returns when the user continues, or tells you that the task was stopped. If it says the user continued, the page may have changed: read it again before you act."
let OFF_MESSAGE = "Claude in Safari is turned off by the user (the switch in the extension popup): there is no connection to the extension and nothing was done. Do not retry and do not call safari_wait_for_user in a loop; tell the user that the extension is off and ask them to turn it on, then go on."
let NOT_PAUSED_MESSAGE = "Not paused: nothing to wait for. Go on with your task."
let RESUMED_MESSAGE = "The user continued. The page may have changed (they may have signed in or typed something): read it again before you act."
let STILL_WAITING_MESSAGE = "Still paused: the user has not continued yet. Do nothing else; call safari_wait_for_user again."

var statusWritePending = false

/// Writes status.json (at most about once a second unless forced; a throttled call is not lost, it is written
/// when the second is up). Call only on Q.
func writeStatus(force: Bool = false) {
    let now = Date().timeIntervalSince1970
    if !force && now - lastStatusWrite < 1 {
        if !statusWritePending {
            statusWritePending = true
            Q.asyncAfter(deadline: .now() + (1 - (now - lastStatusWrite))) { statusWritePending = false; writeStatus(force: true) }
        }
        return
    }
    lastStatusWrite = now
    var o: [String: Any] = ["pid": Int(ProcessInfo.processInfo.processIdentifier), "version": SERVER_VERSION, "mode": mode ?? "starting",
                            "extensionConnected": mode == "hub" ? extUp() : false, "paused": isPaused(), "updated": now]
    if let t = lastCallAt { o["lastCall"] = t }
    try? FileManager.default.createDirectory(at: statusURL.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try? jsonData(o, pretty: true).write(to: statusURL, options: .atomic)
}

/// `claude-safari-server --pause | --resume | --status`
func pauseCLI() -> Never {
    let a = CommandLine.arguments
    let fm = FileManager.default
    if a.contains("--pause") {
        try? fm.createDirectory(at: pausedURL.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        fm.createFile(atPath: pausedURL.path, contents: Data(), attributes: [.posixPermissions: 0o600])
        print("Paused: Claude cannot use Safari until you run --resume."); exit(0)
    }
    if a.contains("--resume") { try? fm.removeItem(at: pausedURL); print("Resumed."); exit(0) }
    print("paused: \(isPaused())")
    if let d = try? Data(contentsOf: statusURL), let s = String(data: d, encoding: .utf8) { print(s) } else { print("no running server has written a status yet") }
    exit(0)
}
