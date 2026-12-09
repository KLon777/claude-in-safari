// Site policy for Claude in Safari (read from ~/.claude-in-safari/policy.json on every tool call, so edits apply at once).
//   "blocked":    hosts Claude may not touch at all: every tool on such a tab is refused, new_tab/navigate to it is refused,
//                 and safari_tabs shows those tabs without title and URL.
//   "confirm":    hosts where acting tools (click, type, key, form_input, eval, eval_page, navigate, new_tab, history) first ask
//                 you in a macOS dialog.
//   "confirmAll": the same question for every site.
//   "allowSensitive": hosts where cookies, storage and file upload (always asked about, even with no policy at all) go ahead
//                 without the question. Empty by default.
// A pattern "example.com" (or "*.example.com") matches the host and all of its subdomains; "*" matches everything.
// Pages without a host are matched by scheme: "file:", "favorites:", "about:".
// Limits: the check uses the tab's host at call time (a page can still redirect afterwards; navigate results are re-checked),
// and iframes from other hosts inside an allowed page are not inspected.
import Foundation

let policyURL = URL(fileURLWithPath: ProcessInfo.processInfo.environment["HOME"] ?? NSHomeDirectory())
    .appendingPathComponent(".claude-in-safari/policy.json")

struct Policy {
    var blocked: [String] = []
    var confirm: [String] = []
    var confirmAll = false
    var allowSensitive: [String] = []
    var redact: [String] = []
    var redactKinds: [String] = []
    var touchID = false
    var recordAll = false
    var recordStep = 1.5
    var tileWindows = true
    var confirmFields = "secret"
    var confirmMoney = true
    var confirmForeignTabs = true // a tab Claude did not open itself needs the person's Touch ID before Claude reads or works in it
    var isEmpty: Bool { blocked.isEmpty && confirm.isEmpty && !confirmAll }
}

let defaultPolicyText = """
{
  "_help": "blocked: Claude cannot use these sites at all. confirm: Claude asks you before acting there. confirmAll: ask on every site. allowSensitive: sites where cookies/storage/file upload need no question (otherwise they are always asked). redact: sites where names, e-mails, phones, card numbers, IBANs and addresses are masked on this Mac before Claude sees the page text or screenshot ('*' = every site); redactKinds narrows that to some of: email, phone, card, iban, address, name. touchID: confirmations use Touch ID (or the Mac password) instead of the dialog, so nothing on the screen can approve them. recordAll: record every session Claude works (a replay video per task in ~/.claude-in-safari/recordings); recordStep: seconds each step is shown in it. confirmFields: before Claude types into a sensitive field it asks you (Touch ID with touchID on), once per site per task: 'secret' (passwords, cards, codes, ID numbers; the default), 'all' (also names, e-mail, phones, addresses, birth dates) or 'off'; on bank and payment pages every time. confirmMoney: a click on pay, buy, order, transfer or delete asks you every time (true by default). confirmForeignTabs: a tab Claude did not open itself (yours, or left from an earlier session) is shown to Claude by title and site only, and it needs your Touch ID (or Mac password) before Claude reads or works in it, once per tab (true by default). 'example.com' also matches subdomains. Changes apply immediately.",
  "blocked": [],
  "confirm": [],
  "confirmAll": false,
  "allowSensitive": [],
  "redact": [],
  "redactKinds": [],
  "touchID": false,
  "recordAll": false,
  "recordStep": 1.5,
  "tileWindows": true,
  "confirmFields": "secret",
  "confirmMoney": true,
  "confirmForeignTabs": true
}

"""

func ensurePolicyFile() {
    let fm = FileManager.default
    try? fm.createDirectory(at: policyURL.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    if !fm.fileExists(atPath: policyURL.path) {
        fm.createFile(atPath: policyURL.path, contents: Data(defaultPolicyText.utf8), attributes: [.posixPermissions: 0o600])
    }
}

/// Fail closed: a policy file that exists but cannot be parsed blocks everything until it is fixed.
func loadPolicy() -> (Policy, String?) {
    ensurePolicyFile()
    guard let d = try? Data(contentsOf: policyURL) else { return (Policy(), nil) }
    guard let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else {
        return (Policy(), "policy.json is not valid JSON (\(policyURL.path)): fix it or delete it. Until then every tool is refused.")
    }
    func list(_ k: String) -> [String] { (o[k] as? [Any] ?? []).compactMap { ($0 as? String)?.lowercased().trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }
    return (Policy(blocked: list("blocked"), confirm: list("confirm"), confirmAll: o["confirmAll"] as? Bool ?? false, allowSensitive: list("allowSensitive"), redact: list("redact"), redactKinds: list("redactKinds"), touchID: o["touchID"] as? Bool ?? false,
                   recordAll: o["recordAll"] as? Bool ?? false, recordStep: o["recordStep"] as? Double ?? 1.5, tileWindows: o["tileWindows"] as? Bool ?? true,
                   confirmFields: ["secret", "all", "off"].contains(o["confirmFields"] as? String ?? "") ? o["confirmFields"] as! String : "secret",
                   confirmMoney: o["confirmMoney"] as? Bool ?? true, confirmForeignTabs: o["confirmForeignTabs"] as? Bool ?? true), nil)
}

func hostOf(_ url: String?) -> String {
    guard let u = url, let parsed = URL(string: u) else { return "" }
    if let h = parsed.host, !h.isEmpty { return h.lowercased() }
    // No host (file:///…, favorites://, about:blank): the scheme with a colon is the key, so "file:" or "*" can match it.
    if let sc = parsed.scheme, !sc.isEmpty { return sc.lowercased() + ":" }
    return ""
}

func hostMatches(_ host: String, _ pattern: String) -> Bool {
    if host.isEmpty { return false }
    if pattern == "*" { return true }
    let p = pattern.hasPrefix("*.") ? String(pattern.dropFirst(2)) : pattern
    return host == p || host.hasSuffix("." + p)
}

func isBlocked(_ host: String, _ p: Policy) -> Bool { p.blocked.contains { hostMatches(host, $0) } }

let ACTING: Set<String> = ["safari_click", "safari_type", "safari_key", "safari_form_input", "safari_eval", "safari_eval_page",
                           "safari_navigate", "safari_new_tab", "safari_history", "safari_dialog", "safari_drag"]
/// Tools that read or write credentials/files: they ask on every call (even with an empty policy) unless the site is in "allowSensitive"
/// or was approved "until restart".
let SENSITIVE: Set<String> = ["safari_cookies", "safari_storage", "safari_upload_file"]
var approvedHosts = Set<String>() // "allow this site until restart" answers; touched on Q only
var approvedSensitive = Set<String>() // the same for SENSITIVE tools

enum Verdict { case allow, deny(String), done(String) } // done: answered without running the tool (the person did it)

func describe(_ name: String, _ a: [String: Any]) -> String {
    func cut(_ s: String, _ n: Int) -> String { s.count > n ? String(s.prefix(n)) + "…" : s }
    var parts = [name.replacingOccurrences(of: "safari_", with: "")]
    if let u = a["url"] as? String { parts.append(cut(u, 80)) }
    if let t = a["text"] as? String { parts.append("«" + cut(t, 40) + "»") }
    if let v = a["value"] as? String { parts.append("«" + cut(v, 40) + "»") }
    if let c = a["code"] as? String { parts.append(cut(c.replacingOccurrences(of: "\n", with: " "), 80)) }
    if let k = a["key"] as? String { parts.append(k) }
    if let x = a["action"] as? String { parts.append(x) }
    if let n = a["name"] as? String { parts.append(cut(n, 40)) }
    if let x = a["area"] as? String { parts.append(x) }
    if let ps = a["paths"] as? [String] { parts.append(cut(ps.joined(separator: ", "), 120)) }
    return parts.joined(separator: " ")
}

/// Asks in a macOS dialog; osascript runs off the server queue. Any failure or timeout means "deny".
func askDialog(host: String, action: String, _ k: @escaping (String) -> Void) {
    // Test hook (tools/policy_test.py): CIS_CONFIRM_ANSWER=deny|once|site answers without a dialog.
    if let a = ProcessInfo.processInfo.environment["CIS_CONFIRM_ANSWER"], ["deny", "once", "site"].contains(a) { return Q.async { k(a) } }
    func clean(_ s: String) -> String { String(String.UnicodeScalarView(s.unicodeScalars.filter { $0.value >= 32 && $0 != "\"" && $0 != "\\" })) }
    // The dialog speaks the language of the system (CIS_LANG=ru|en overrides it), like the wizard in the matching disk image.
    let lang = ProcessInfo.processInfo.environment["CIS_LANG"] ?? (Locale.preferredLanguages.first ?? "en")
    let ru = lang.lowercased().hasPrefix("ru")
    let text = ru ? "Claude хочет выполнить на «\(clean(host))»:\\n\(clean(action))" : "Claude wants to do this on \(clean(host)):\\n\(clean(action))"
    let deny = ru ? "Запретить" : "Deny", allow = ru ? "Разрешить" : "Allow", site = ru ? "Этот сайт до перезапуска" : "This site until restart"
    let script = "tell application \"System Events\"\nactivate\ndisplay dialog \"\(text)\" with title \"Claude in Safari\" buttons {\"\(deny)\", \"\(allow)\", \"\(site)\"} default button \"\(deny)\" cancel button \"\(deny)\" with icon caution giving up after 90\nend tell"
    DispatchQueue.global().async {
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript"); p.arguments = ["-e", script]
        let out = Pipe(); p.standardOutput = out; p.standardError = Pipe()
        var answer = "deny"
        do {
            try p.run()
            let s = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
            p.waitUntilExit()
            if p.terminationStatus == 0 && !s.contains("gave up:true") {
                if s.contains("button returned:" + site) { answer = "site" } else if s.contains("button returned:" + allow) { answer = "once" }
            }
        } catch { answer = "deny" }
        Q.async { k(answer) }
    }
}

/// Asks the person at the Mac. With "touchID": true the system Touch ID prompt (or the Mac password) replaces the dialog:
/// one confirmation instead of two, and software that can click a dialog button cannot pass it.
func askUser(host: String, action: String, _ k: @escaping (String) -> Void) {
    guard loadPolicy().0.touchID else { return askDialog(host: host, action: action, k) }
    let ru = (ProcessInfo.processInfo.environment["CIS_LANG"] ?? (Locale.preferredLanguages.first ?? "en")).lowercased().hasPrefix("ru")
    let reason = ru ? "разрешить Claude на \(host): \(action)" : "allow Claude on \(host): \(action)"
    // One fingerprint approves the site until the server restarts, like "This site until restart" in the dialog.
    confirmOwner(reason) { ok in Q.async { k(ok ? "site" : "deny") } }
}

/// Decides before a tool call is forwarded: the site rules, then the question about sensitive fields and actions.
// A tab Claude did not open itself is the person's (or an earlier session's): the extension says so, and the person has to agree once per tab.
let TAB_GATE_SKIP: Set<String> = ["safari_tabs", "safari_new_tab", "safari_guide", "safari_wait_for_user"]
let TAB_DENIED_MESSAGE = "The user did not allow Claude to use this tab (Claude did not open it). Nothing was done. Open a new tab with safari_new_tab, or ask the user which tab to use and tell them to allow it."
func tabGate(_ name: String, _ args: [String: Any], _ done: @escaping (Bool, String) -> Void) {
    if TAB_GATE_SKIP.contains(name) { return done(true, "") }
    var p: [String: Any] = ["__agent": agentID]
    if let t = args["tabId"] { p["tabId"] = t }
    call("tab_gate", p, timeout: 5) { r in Q.async {
        // No answer (extension away, or nothing to ask): the call goes on and fails or succeeds as before; the extension's own guard still applies.
        guard case .success(let v) = r, let need = (v as? [String: Any])?["needs"] as? [String: Any], let id = need["id"] else { return done(true, "") }
        let grant = { call("grant_tab", ["tabId": id, "__agent": agentID], timeout: 5) { _ in done(true, "") } }
        if !loadPolicy().0.confirmForeignTabs { return grant() }
        let clean = { (x: String, n: Int) -> String in String(x.replacingOccurrences(of: "\n", with: " ").prefix(n)) }
        let title = clean(need["title"] as? String ?? "", 60), host = clean(need["host"] as? String ?? "", 60)
        let ru = (ProcessInfo.processInfo.environment["CIS_LANG"] ?? (Locale.preferredLanguages.first ?? "en")).lowercased().hasPrefix("ru")
        let reason = ru ? "Claude хочет работать во вкладке, которую открыл не он: «\(title)» (\(host))" : "Claude wants to use a tab it did not open: \"\(title)\" (\(host))"
        confirmOwner(reason) { ok in Q.async { ok ? grant() : done(false, TAB_DENIED_MESSAGE) } }
    } }
}

func policyCheck(_ name: String, _ args: [String: Any], _ done: @escaping (Verdict) -> Void) {
    tabGate(name, args) { ok, why in
        if !ok { return done(.deny(why)) }
        policyCheckAfterGate(name, args, done)
    }
}
func policyCheckAfterGate(_ name: String, _ args: [String: Any], _ done: @escaping (Verdict) -> Void) {
    sitePolicyCheck(name, args) { v in
        guard case .allow = v else { return done(v) }
        switch name {
        case "safari_type", "safari_form_input": sensitiveCheck("field", args, done)
        case "safari_click" where (args["action"] as? String ?? "left") != "hover": sensitiveCheck("click", args, done)
        case "safari_eval", "safari_eval_page": sensitiveCheck("script", args, done) // a script can press any button
        case "safari_key" where (args["key"] as? String ?? "").lowercased() == "enter": sensitiveCheck("key", args, done)
        default: done(.allow)
        }
    }
}

var fieldApproved: [String: Double] = [:] // "host|kind" -> last use; an answer holds while the task goes on (touched on Q only)

/// The server asks the person (Touch ID with "touchID" on, else the dialog) before:
/// - typing into a password, card, one-time code or ID-number field ("confirmFields": "secret", the default; "all" adds name,
///   e-mail, phone, address and birth-date fields): once per site and kind for the task, every time on a bank or payment page;
/// - a click (or Enter) on a control that pays, orders, transfers money or deletes ("confirmMoney", on by default): every time.
/// Whatever told the agent to do it (a person, a page, a shared recording), the person at this Mac decides. The typed value is
/// never shown in the question.
func sensitiveCheck(_ act: String, _ args: [String: Any], _ done: @escaping (Verdict) -> Void) {
    let pol = loadPolicy().0
    if act == "field" && pol.confirmFields == "off" { return done(.allow) }
    if act != "field" && act != "script" && !pol.confirmMoney { return done(.allow) }
    var p: [String: Any] = ["act": act]
    for k in ["tabId", "ref", "frame", "x", "y"] { if let v = args[k] { p[k] = v } }
    call("field_kind", p) { res in
        guard case .success(let v) = res, let o = v as? [String: Any], let kind = o["kind"] as? String else { return done(.allow) } // an older extension
        let risky = o["risky"] as? Bool ?? false
        let need: Bool = {
            switch kind {
            case "secret": return act == "field"
            case "personal": return act == "field" && pol.confirmFields == "all"
            case "money", "delete", "access", "irreversible", "signin", "publish": return act == "click" || act == "key"
            case "script": return act == "script"
            default: return false
            }
        }()
        guard need else { return done(.allow) }
        let label = (o["name"] as? String) ?? ""
        var tp: [String: Any] = [:]
        if let t = args["tabId"] { tp["tabId"] = t }
        call("tab_info", tp) { r in
            let host: String = { if case .success(let tv) = r { return hostOf((tv as? [String: Any])?["url"] as? String) }; return "" }()
            let key = host + "|" + kind, now = Date().timeIntervalSince1970
            // Once per site for the task: fields, signing in, publishing, scripts. Every time: money, deletion, access and
            // account security, a button under an "irreversible" warning, anything on a bank or payment page.
            let reusable = ["secret", "personal", "signin", "publish", "script"].contains(kind) && !risky
            if kind == "script" {
                // No scripts at all where a script could quietly do the most harm: bank and payment pages, account and security settings.
                let path = (o["path"] as? String ?? "").lowercased()
                if risky || path.range(of: #"/(settings|security|account|accounts|profile|billing|password|2fa|admin)(/|$)"#, options: .regularExpression) != nil {
                    return done(.deny("Not done: scripts are not allowed on bank or payment pages or in account, security and settings pages. Use clicks (each sensitive one needs the person's Touch ID), or ask the user to do it themselves."))
                }
            }
            if reusable, let t = fieldApproved[key], now - t < TASK_QUIET { fieldApproved[key] = now; return done(.allow) }
            let ru = (ProcessInfo.processInfo.environment["CIS_LANG"] ?? (Locale.preferredLanguages.first ?? "en")).lowercased().hasPrefix("ru")
            let q = label.isEmpty ? "" : (ru ? " «\(label)»" : " “\(label)”")
            var what: String
            switch kind {
            case "secret": what = ru ? "ввести текст в поле\(q) (пароль, карта, код или номер документа)" : "type into the field\(q) (a password, card, code or ID number)"
            case "personal": what = ru ? "ввести текст в поле\(q) (личные данные)" : "type into the field\(q) (personal data)"
            case "money": what = ru ? "нажать\(q.isEmpty ? " кнопку" : q): оплата, заказ или перевод денег" : "press\(q.isEmpty ? " a button" : q): a payment, order or money transfer"
            case "delete": what = ru ? "нажать\(q.isEmpty ? " кнопку" : q): удаление" : "press\(q.isEmpty ? " a button" : q): a deletion"
            case "access": what = ru ? "нажать\(q.isEmpty ? " кнопку" : q): доступ к аккаунту или его защита (разрешение, отзыв доступа, пароль, 2FA)" : "press\(q.isEmpty ? " a button" : q): account access or security (grant, revoke, password, 2FA)"
            case "signin": what = ru ? "войти на сайт\(q.isEmpty ? "" : " (\(label))")" : "sign in to the site\(q.isEmpty ? "" : " (\(label))")"
            case "publish": what = ru ? "нажать\(q.isEmpty ? " кнопку" : q): регистрация или отправка от вашего имени" : "press\(q.isEmpty ? " a button" : q): signing up or sending something in your name"
            case "irreversible": what = ru ? "нажать\(q.isEmpty ? " кнопку" : q) под предупреждением сайта" : "press\(q.isEmpty ? " a button" : q) under the site's warning"
            case "script": what = ru ? "выполнить скрипт на странице (он может нажимать кнопки)" : "run a script on the page (it can press buttons)"
            default: what = ru ? "отправить форму входа" : "submit a sign-in form"
            }
            // The site's own warning next to the button, without personal data, so the person reads what the site says.
            let warning = redactText(String((o["warning"] as? String ?? "").prefix(200)), kinds: Set(ALL_KINDS))
            if !warning.isEmpty { what += ru ? ". Сайт предупреждает: «\(warning)»" : ". The site warns: “\(warning)”" }
            func askOwnerFor() {
                // Only a person can answer: Touch ID, or the macOS password where there is no sensor. No clickable dialog, and no
                // answer at all (locked screen, no session) means no.
                let site = (host.isEmpty ? "(unknown site)" : host) + (risky ? (ru ? " (банк или платёжный сайт)" : " (bank or payment site)") : "")
                confirmOwner(ru ? "разрешить Claude на \(site): \(what)" : "allow Claude on \(site): \(what)") { ok in Q.async {
                    if ok {
                        if reusable { fieldApproved[key] = Date().timeIntervalSince1970 }
                        return done(.allow)
                    }
                    done(.deny("Not done: the person at this Mac did not approve this with Touch ID or the Mac password (\(["secret": "typing into a sensitive field", "personal": "typing into a sensitive field", "delete": "a deletion", "access": "account access or security", "signin": "signing in", "publish": "signing up or sending something in the user's name", "irreversible": "an action the site warns cannot be undone", "script": "running a script on the page", "money": "a payment, order or money transfer"][kind] ?? "a sensitive action")). Ask the user to do it themselves."))
                } }
            }
            // A password, card or code field: the person may fill it themselves (Safari's suggested password, their own, a saved
            // one), so Claude never has the value; or let Claude type it, with Touch ID. Asked on the page, real clicks only.
            if kind == "secret" && act == "field" && ProcessInfo.processInfo.environment["CIS_NO_FILL_QUESTION"] == nil {
                var fp: [String: Any] = ["name": label]
                for k in ["tabId", "ref", "frame"] { if let v = args[k] { fp[k] = v } }
                return call("ask_fill", fp, timeout: 260) { fr in
                    let ans = { () -> String in if case .success(let fv) = fr { return ((fv as? [String: Any])?["answer"] as? String) ?? "" }; return "" }()
                    switch ans {
                    case "filled": // the person typed it: that approves nothing for Claude
                        return done(.done("The person filled the field\(label.isEmpty ? "" : " “\(label)”") themselves (for example with Safari's suggested password); its value is not shared with you. Nothing was typed. Continue with the next step."))
                    case "cancel": return done(.deny("Not done: the person declined to have this field filled. Ask the user what to do."))
                    case "timeout": return done(.deny("Not done: nobody answered the question on the page about the field\(label.isEmpty ? "" : " “\(label)”") within the time limit. Ask the user to fill it themselves."))
                    case "claude": break // Touch ID below
                    default: break // an older extension, or the page could not ask: Touch ID below
                    }
                    askOwnerFor()
                }
            }
            askOwnerFor()
        }
    }
}

/// The site rules. `call` is the bridge call from main.swift.
func sitePolicyCheck(_ name: String, _ args: [String: Any], _ done: @escaping (Verdict) -> Void) {
    let (pol, err) = loadPolicy()
    if let e = err { return done(.deny(e)) }
    if name == "safari_tabs" || (pol.isEmpty && !SENSITIVE.contains(name)) { return done(.allow) }
    var hosts: [String] = []
    if let u = args["url"] as? String { hosts.append(hostOf(u)) }
    func decide(_ tabHost: String?) {
        if let t = tabHost { hosts.append(t) }
        if let h = hosts.first(where: { isBlocked($0, pol) }) {
            return done(.deny("Blocked by policy: \(h) is in the blocked list (\(policyURL.path)). Nothing was done."))
        }
        if SENSITIVE.contains(name) {
            let need = hosts.filter { h in !approvedSensitive.contains(h) && !pol.allowSensitive.contains { hostMatches(h, $0) } }
            let unknownS = hosts.allSatisfy { $0.isEmpty }
            guard let hostS = need.first ?? (unknownS ? "(unknown site)" : nil) else { return done(.allow) }
            return askUser(host: hostS, action: describe(name, args)) { ans in
                switch ans {
                case "site": approvedSensitive.formUnion(need); done(.allow)
                case "once": done(.allow)
                default: done(.deny("Refused by the user (confirmation dialog for \(hostS)). Nothing was done."))
                }
            }
        }
        guard ACTING.contains(name) else { return done(.allow) }
        let ask = hosts.filter { h in !approvedHosts.contains(h) && (pol.confirmAll || pol.confirm.contains { hostMatches(h, $0) }) }
        let unknown = pol.confirmAll && hosts.allSatisfy { $0.isEmpty }
        guard let host = ask.first ?? (unknown ? "(unknown site)" : nil) else { return done(.allow) }
        askUser(host: host, action: describe(name, args)) { ans in
            switch ans {
            case "site": approvedHosts.formUnion(ask); done(.allow)
            case "once": done(.allow)
            default: done(.deny("Refused by the user (confirmation dialog for \(host)). Nothing was done."))
            }
        }
    }
    if name == "safari_new_tab" { return decide(nil) }
    var p: [String: Any] = [:]
    if let t = args["tabId"] { p["tabId"] = t }
    call("tab_info", p) { res in
        switch res {
        case .success(let v):
            // Safari hides url/title of tabs on sites set to "Deny" in its own settings; such a tab cannot be checked, so refuse it.
            // Pages that have an address without a host (favorites://, about:blank) are fine.
            let u = ((v as? [String: Any])?["url"] as? String) ?? ""
            if u.isEmpty { return done(.deny("Policy is active and this tab's address is hidden by Safari (the site is set to Deny in the extension's website settings, or the tab is still loading). Nothing was done.")) }
            decide(hostOf(u))
        case .failure(let e): done(.deny("Policy is active but the tab could not be checked (\((e as? MsgError)?.message ?? "\(e)")). Update the Safari extension to the same version as the server."))
        }
    }
}

/// Hides what must not leave: titles/URLs of blocked tabs in safari_tabs, and a navigate result that ended on a blocked host.
func policyFilter(_ name: String, _ value: Any?) -> Any? {
    let (pol, err) = loadPolicy()
    if err != nil || pol.blocked.isEmpty { return value }
    if name == "safari_tabs", let tabs = value as? [[String: Any]] {
        return tabs.map { t in
            guard isBlocked(hostOf(t["url"] as? String), pol) else { return t }
            var r = t; r["url"] = "[blocked by policy]"; r["title"] = "[blocked by policy]"; return r
        }
    }
    if name == "safari_navigate" || name == "safari_new_tab", let o = value as? [String: Any], isBlocked(hostOf(o["url"] as? String), pol) {
        return "Blocked by policy: the page ended on a blocked site (\(hostOf(o["url"] as? String))). Its content was discarded."
    }
    return value
}
