// Action journal: one JSON line per tool call (and per pause/resume) in ~/.claude-in-safari/journal.jsonl,
// so the person can see what Claude did on which site. It never holds what Claude typed, page contents, code it ran or
// query strings: only the tool, the site, a short safe detail (a key name, a character count, a URL path) and the outcome.
// Entries older than 30 days are dropped, and at most JOURNAL_MAX lines are kept.
import Foundation

let journalURL = home.appendingPathComponent(".claude-in-safari/journal.jsonl")
let JOURNAL_DAYS = 30.0, JOURNAL_MAX = 5000
private var journalPrunedAt = 0.0

/// A short detail that carries no typed text, values or code.
func journalDetail(_ name: String, _ a: [String: Any]) -> String {
    func cut(_ s: String, _ n: Int) -> String { s.count > n ? String(s.prefix(n)) + "…" : s }
    func chars(_ s: String) -> String { "\(s.count) chars" }
    switch name {
    case "safari_navigate", "safari_new_tab":
        guard let u = a["url"] as? String, let p = URL(string: u) else { return "" }
        return cut((p.host ?? (p.scheme.map { $0 + ":" } ?? "")) + (p.path.isEmpty || p.path == "/" ? "" : p.path), 80)
    case "safari_type": return chars(a["text"] as? String ?? "")
    case "safari_form_input":
        if let b = a["value"] as? Bool { return b ? "on" : "off" }
        return chars(a["value"].map { "\($0)" } ?? "")
    case "safari_key":
        let mods = (a["modifiers"] as? [String]) ?? []
        return (mods + [a["key"] as? String ?? ""]).joined(separator: "+")
    case "safari_click":
        let act = a["action"] as? String ?? "left"
        if let r = a["ref"] as? String { return act + " " + cut(r, 20) }
        if let x = a["x"] as? Double, let y = a["y"] as? Double { return act + " \(Int(x)),\(Int(y))" }
        return act
    case "safari_eval", "safari_eval_page":
        let clicked = (a["__clicked"] as? [String] ?? []).map { "«" + cut($0, 40) + "»" }
        return "code, " + chars(a["code"] as? String ?? "") + (clicked.isEmpty ? "" : "; pressed " + clicked.joined(separator: ", "))
    case "safari_history": return a["direction"] as? String ?? ""
    case "safari_scroll":
        if let r = a["ref"] as? String { return "to " + cut(r, 20) }
        return "dy \(Int(a["dy"] as? Double ?? 0))"
    case "safari_cookies", "safari_storage":
        let n = (a["name"] as? String) ?? (a["key"] as? String) ?? ""
        return cut((a["action"] as? String ?? (name == "safari_cookies" ? "get" : "list")) + (n.isEmpty ? "" : " " + n), 60)
    case "safari_upload_file":
        return cut(((a["paths"] as? [String]) ?? []).map { ($0 as NSString).lastPathComponent }.joined(separator: ", "), 80)
    case "safari_dialog": return a["action"] as? String ?? "list"
    default: return ""
    }
}

/// ok | denied (policy or the person said no) | paused | cancelled (Esc on the pill) | error
func journalOutcome(_ result: [String: Any]) -> (String, String?) {
    guard result["isError"] as? Bool == true else { return ("ok", nil) }
    let text = ((result["content"] as? [[String: Any]])?.first?["text"] as? String) ?? ""
    let short = text.count > 140 ? String(text.prefix(140)) + "…" : text
    if text == PAUSED_MESSAGE || text == OFF_MESSAGE { return ("paused", nil) }
    if text == STOPPED_MESSAGE { return ("cancelled", nil) }
    if text.hasPrefix("Stopped by the user") { return ("cancelled", nil) }
    if text.hasPrefix("Blocked by policy") || text.hasPrefix("Refused by the user") || text.hasPrefix("Policy is active") { return ("denied", short) }
    return ("error", short)
}

private func journalAppend(_ e: [String: Any]) {
    let fm = FileManager.default
    try? fm.createDirectory(at: journalURL.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    if !fm.fileExists(atPath: journalURL.path) { fm.createFile(atPath: journalURL.path, contents: nil, attributes: [.posixPermissions: 0o600]) }
    guard let h = try? FileHandle(forWritingTo: journalURL) else { return }
    defer { try? h.close() }
    _ = try? h.seekToEnd()
    h.write(jsonData(e) + Data("\n".utf8))
    let now = Date().timeIntervalSince1970
    if now - journalPrunedAt > 3600 { journalPrunedAt = now; journalPrune(); recPrune() }
}

/// Drops entries older than JOURNAL_DAYS and keeps the last JOURNAL_MAX.
func journalPrune() {
    guard let d = try? Data(contentsOf: journalURL) else { return }
    let cutoff = Date().timeIntervalSince1970 - JOURNAL_DAYS * 86400
    let lines = d.split(separator: UInt8(ascii: "\n"))
    let keep = lines.filter { l in ((parse(Data(l))?["t"] as? Double) ?? 0) >= cutoff }.suffix(JOURNAL_MAX)
    if keep.count == lines.count { return }
    var out = Data(); for l in keep { out.append(contentsOf: l); out.append(UInt8(ascii: "\n")) }
    try? out.write(to: journalURL, options: .atomic)
    try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: journalURL.path)
}

/// Records a finished tool call. Call on Q, after the reply went out: finding the tab's site may take a bridge call.
func journalTool(_ name: String, _ args: [String: Any], _ result: [String: Any], ms: Int? = nil, step: String? = nil) {
    let t = Date().timeIntervalSince1970
    let (outcome, why) = journalOutcome(result)
    func write(_ host: String) {
        var e: [String: Any] = ["t": t, "tool": name.replacingOccurrences(of: "safari_", with: ""), "host": host, "outcome": outcome]
        let d = journalDetail(name, args); if !d.isEmpty { e["detail"] = d }
        if let w = why { e["why"] = w }
        if let ms = ms { e["ms"] = ms } // how long the call took (countdown and confirmations included)
        // While recording, wait for this step's snapshot (it arrives a moment after the answer) to link the entry to its place
        // in the replay; the reply has already gone out, so nothing waits on this.
        guard isRecording() else { return journalAppend(e) }
        // Snapshots are taken one after another, so a step's may come a few seconds late: look again before giving up. Without
        // a token (older extension) the time decides.
        func link(_ tries: Int) {
            if let (f, at) = step.flatMap(recStepFor) ?? (step == nil ? recStepAt(t) : nil) { e["rec"] = f; e["at"] = (at * 10).rounded() / 10 }
            else if tries > 0 { return Q.asyncAfter(deadline: .now() + 2) { link(tries - 1) } }
            journalAppend(e)
        }
        Q.asyncAfter(deadline: .now() + 2) { link(3) }
    }
    if let u = args["url"] as? String { return write(hostOf(u)) }
    if name == "safari_tabs" || name == "safari_close_tab" || outcome == "paused" { return write("") }
    var p: [String: Any] = [:]
    if let tab = args["tabId"] { p["tabId"] = tab }
    call("tab_info", p, timeout: 3) { res in
        if case .success(let v) = res { write(hostOf((v as? [String: Any])?["url"] as? String)) } else { write("") }
    }
}

/// Pause/resume and other switches the person used.
func journalEvent(_ what: String, host: String = "") {
    journalAppend(["t": Date().timeIntervalSince1970, "tool": what, "host": host, "outcome": "user"])
}

/// Newest first; host keeps only that exact site.
func journalRead(host: String?, limit: Int) -> [[String: Any]] {
    guard let d = try? Data(contentsOf: journalURL) else { return [] }
    var out: [[String: Any]] = []
    for l in d.split(separator: UInt8(ascii: "\n")).reversed() {
        guard let e = parse(Data(l)) else { continue }
        if let h = host, !h.isEmpty {
            if (e["host"] as? String ?? "") != h { continue }
        }
        out.append(e)
        if out.count >= limit { break }
    }
    return out
}
