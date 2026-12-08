// Privacy filter: on sites listed in "redact" (policy.json), personal data is masked on this Mac before a tool result
// reaches Claude. Text: e-mails, phone numbers, card numbers (Luhn), IBANs, postal addresses (NSDataDetector) and
// people's names (NaturalLanguage). Screenshots: Apple Vision finds the same data on the picture and paints it over.
import Foundation
import NaturalLanguage
import Vision
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let ALL_KINDS = ["email", "phone", "card", "iban", "address", "name"]
/// Keys whose values are handles Claude needs to keep working (refs, ids, addresses of pages), never personal text.
let KEEP_KEYS: Set<String> = ["ref", "id", "tabId", "frameId", "url", "href", "src", "role", "tag", "type", "dataUrl", "mimeType", "level", "status", "method"]

private let emailRE = try! NSRegularExpression(pattern: #"[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}"#, options: .caseInsensitive)
private let cardRE = try! NSRegularExpression(pattern: #"(?<!\d)(?:\d[ \-]?){12,18}\d(?!\d)"#)
private let ibanRE = try! NSRegularExpression(pattern: #"\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b"#)
private let detector = try! NSDataDetector(types: NSTextCheckingResult.CheckingType.phoneNumber.rawValue | NSTextCheckingResult.CheckingType.address.rawValue)

private func luhn(_ s: String) -> Bool {
    let d = s.compactMap { $0.wholeNumberValue }
    guard d.count >= 13 && d.count <= 19 else { return false }
    var sum = 0
    for (i, x) in d.reversed().enumerated() { if i % 2 == 1 { let y = x * 2; sum += y > 9 ? y - 9 : y } else { sum += x } }
    return sum % 10 == 0
}

/// IBAN check (ISO 13616): 15-34 characters, move the first four to the end, letters become 10..35, the number mod 97 is 1.
/// Without it part numbers such as KF556C36BBEK2-32 looked like IBANs.
private func ibanValid(_ s: String) -> Bool {
    let c = s.filter { $0 != " " }
    guard c.count >= 15 && c.count <= 34 else { return false }
    var r = 0
    for ch in c.dropFirst(4) + c.prefix(4) {
        guard let v = ch.hexDigitValue ?? (ch.isLetter ? Int(ch.asciiValue ?? 0) - 55 : nil), ch.isASCII else { return false }
        r = (v > 9 ? r * 100 + v : r * 10 + v) % 97
    }
    return r == 1
}

/// Ranges of personal data in s, with their kind. Overlaps are resolved by the caller (first wins).
func findPersonal(_ s: String, kinds: Set<String>) -> [(NSRange, String)] {
    let ns = s as NSString, all = NSRange(location: 0, length: ns.length)
    var out: [(NSRange, String)] = []
    if kinds.contains("email") { out += emailRE.matches(in: s, range: all).map { ($0.range, "email") } }
    if kinds.contains("card") { out += cardRE.matches(in: s, range: all).filter { luhn(ns.substring(with: $0.range)) }.map { ($0.range, "card") } }
    if kinds.contains("iban") { out += ibanRE.matches(in: s, range: all).filter { ibanValid(ns.substring(with: $0.range)) }.map { ($0.range, "iban") } }
    if kinds.contains("phone") || kinds.contains("address") {
        for m in detector.matches(in: s, range: all) {
            if m.resultType == .phoneNumber, kinds.contains("phone"), ns.substring(with: m.range).filter(\.isNumber).count >= 7 { out.append((m.range, "phone")) }
            if m.resultType == .address, kinds.contains("address") { out.append((m.range, "address")) }
        }
    }
    if kinds.contains("name") { out += findNames(s) }
    return out.sorted { $0.0.location != $1.0.location ? $0.0.location < $1.0.location : $0.0.length > $1.0.length }
}

private let cyrillic = CharacterSet(charactersIn: "\u{0400}"..."\u{04FF}")
private let nextCapitalized = try! NSRegularExpression(pattern: #"^[ \u00A0]+\p{Lu}[\p{Ll}'\-]+"#)

/// People's names. The tagger works line by line (it does better on short strings), with Russian set explicitly for
/// Cyrillic lines (it may take Russian for Bulgarian), and a name is extended over the capitalized words that follow it,
/// because the tagger sometimes keeps only the first name.
func findNames(_ s: String) -> [(NSRange, String)] {
    let ns = s as NSString
    var out: [(NSRange, String)] = []
    ns.enumerateSubstrings(in: NSRange(location: 0, length: ns.length), options: .byLines) { line, lr, _, _ in
        guard let line = line, line.count > 2 else { return }
        let t = NLTagger(tagSchemes: [.nameType]); t.string = line
        if line.unicodeScalars.contains(where: { cyrillic.contains($0) }) { t.setLanguage(.russian, range: line.startIndex..<line.endIndex) }
        let lns = line as NSString
        t.enumerateTags(in: line.startIndex..<line.endIndex, unit: .word, scheme: .nameType, options: [.omitPunctuation, .omitWhitespace, .joinNames]) { tag, r in
            guard tag == .personalName else { return true }
            var nr = NSRange(r, in: line)
            for _ in 0..<2 { // at most two more words: "Jane" -> "Jane Doe", "Иван" -> "Иван Петров"
                let rest = NSRange(location: nr.upperBound, length: lns.length - nr.upperBound)
                guard let m = nextCapitalized.firstMatch(in: line, options: .anchored, range: rest) else { break }
                nr.length += m.range.length
            }
            if looksLikeProduct(lns.substring(with: nr)) { return true }
            out.append((NSRange(location: lr.location + nr.location, length: nr.length), "name"))
            return true
        }
        if line.unicodeScalars.contains(where: { cyrillic.contains($0) }) {
            out += russianNames(line).map { (NSRange(location: lr.location + $0.location, length: $0.length), "name") }
        }
    }
    return out
}

/// The tagger takes product and brand names on shop pages for people ("Pro Display XDR", "Magic Keyboard", "Siri AI").
/// A candidate is dropped when one of its words is a known product/brand word, an acronym (XDR, AI) or has a digit.
private let productWords: Set<String> = Set(("Pro Max Mini Air Ultra Plus Display Studio Mac iMac MacBook iPad iPhone iPod Watch Vision Pencil Keyboard " +
    "Trackpad Mouse Magic Apple AirPods AirTag HomePod Retina Siri Intelligence Justice Equity Bag Store Card Pay Cash Wallet Music Arcade " +
    "Fitness News Podcasts Books Cloud iCloud Genius Bar Today Camp Trade Upgrade AppleCare Care Series Edition Liquid Glass Center Stage " +
    "ProMotion ProRes TrueDepth Touch Face Neural Engine Chip Pixel Galaxy Surface Kindle Echo Alexa Google Microsoft Samsung Amazon").split(separator: " ").map(String.init))
func looksLikeProduct(_ name: String) -> Bool {
    for raw in name.split(whereSeparator: { $0 == " " || $0 == "\u{00A0}" }) {
        let w = raw.trimmingCharacters(in: .punctuationCharacters)
        if productWords.contains(w) { return true }
        if w.rangeOfCharacter(from: .decimalDigits) != nil { return true }
        let letters = w.unicodeScalars.filter { CharacterSet.letters.contains($0) }
        if letters.count >= 2 && letters.allSatisfy({ CharacterSet.uppercaseLetters.contains($0) }) { return true }
        if let f = w.unicodeScalars.first, CharacterSet.lowercaseLetters.contains(f) { return true } // iPad, eSIM
    }
    return false
}

// ---- Russian names: the tagger finds them only in long sentences ("Клиент: Иван Петров" is missed), so a known first
// name (in any case: Иван, Ивану, Иваном) or a patronymic marks a run of capitalized words, and the first names,
// patronymics and surname-like words (Петров, Петрову, Петровой, Сидорович, Достоевский) of that run are hidden.
// A surname alone (Ростов, Пушкин) is kept: without a first name it is too often a place or a street.
private let ruFirstNames: Set<String> = {
    let male = "Александр Алексей Анатолий Андрей Антон Аркадий Арсений Артём Артем Артур Богдан Борис Вадим Валентин Валерий Василий Виктор Виталий Владимир Владислав Всеволод Вячеслав Геннадий Георгий Герман Глеб Григорий Давид Даниил Данил Денис Дмитрий Евгений Егор Захар Иван Игорь Илья Кирилл Константин Лев Леонид Максим Марк Матвей Михаил Никита Николай Олег Павел Пётр Петр Роман Руслан Святослав Семён Семен Сергей Станислав Степан Тимофей Тимур Фёдор Федор Филипп Эдуард Юрий Ярослав Саша Дима Женя Миша Коля Петя Ваня Вова Серёжа Сережа Лёша Леша Паша Костя Слава Гоша Витя Толя Юра Валера Стас Влад"
    let female = "Александра Алина Алиса Алла Анастасия Ангелина Анна Антонина Арина Валентина Валерия Вера Вероника Виктория Галина Дарья Диана Ева Евгения Екатерина Елена Елизавета Жанна Зинаида Зоя Инна Ирина Карина Кира Клавдия Кристина Ксения Лариса Лидия Любовь Людмила Маргарита Марина Мария Милана Надежда Наталья Наталия Нина Оксана Олеся Ольга Полина Раиса Светлана София Софья Тамара Татьяна Ульяна Юлия Яна Маша Катя Лена Таня Оля Юля Настя Наташа Света Даша Ира Галя Люда Надя Аня Соня Лиза Вика Ксюша Женечка"
    var forms = Set<String>()
    for w in (male + " " + female).split(separator: " ").map({ $0.lowercased() }) {
        let stem = String(w.dropLast())
        if w.hasSuffix("ий") { for e in ["й", "я", "ю", "ем", "и", "е"] { forms.insert(stem + e) } }
        else if w.hasSuffix("й") { for e in ["й", "я", "ю", "ем", "е"] { forms.insert(stem + e) } }
        else if w.hasSuffix("а") { for e in ["а", "ы", "и", "е", "у", "ой", "ою"] { forms.insert(stem + e) } }
        else if w.hasSuffix("я") { for e in ["я", "и", "е", "ю", "ей", "ею"] { forms.insert(stem + e) } }
        else if w.hasSuffix("ь") { for e in ["ь", "я", "ю", "ем", "е", "и", "ью"] { forms.insert(stem + e) } } // Игорь; Любовь
        else if w == "лев" || w == "павел" || w == "пётр" || w == "петр" { // fleeting vowel: Льва, Павла, Петра
            forms.insert(w); let s2 = w == "лев" ? "льв" : w == "павел" ? "павл" : "петр"
            for e in ["а", "у", "ом", "е"] { forms.insert(s2 + e) }
        } else { for e in ["", "а", "у", "ом", "е"] { forms.insert(w + e) } }
    }
    forms.insert("любовь"); forms.insert("любови"); forms.insert("любовью")
    return forms
}()
private let ruAmbiguous: Set<String> = ["вера", "веры", "вере", "веру", "верой", "надежда", "надежды", "надежде", "надежду", "надеждой",
    "любовь", "любови", "любовью", "слава", "славы", "славе", "славу", "славой", "роман", "романа", "роману", "романом", "романе",
    "лев", "льва", "льву", "львом", "льве", "марка", "марку", "марке", "маркой", "яна", "кира", "ева", "лиза", "женечка"]
private let ruWord = try! NSRegularExpression(pattern: #"[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)?"#)
private let ruPatronymic = try! NSRegularExpression(pattern: #"^[А-ЯЁ][а-яё]+(?:ович|евич|ич|овна|евна|ична|инична)(?:а|у|ем|е|ом|ы|ой|ою)?$"#)
private let ruSurname = try! NSRegularExpression(pattern: #"^[А-ЯЁ][а-яё]+(?:(?:ов|ев|ёв|ин|ын)(?:а|у|ым|е|ой|ою|ых|ыми|ы)?|(?:ск|цк)(?:ий|ого|ому|им|ом|ая|ой|ую|ие|их|ими)|(?:ой|ый|ого|ому|ым|ая|ую)|(?:енко|ко|ук|юк|чук|дзе|швили|ян|янц))$"#)

func russianNames(_ line: String) -> [NSRange] {
    let ns = line as NSString
    let words = ruWord.matches(in: line, range: NSRange(location: 0, length: ns.length)).map(\.range)
    func full(_ re: NSRegularExpression, _ w: String) -> Bool { re.firstMatch(in: w, range: NSRange(location: 0, length: (w as NSString).length)) != nil }
    var out: [NSRange] = [], i = 0
    while i < words.count { // runs of capitalized words separated only by spaces
        var j = i
        while j + 1 < words.count, ns.substring(with: NSRange(location: words[j].upperBound, length: words[j + 1].location - words[j].upperBound)).allSatisfy({ $0 == " " || $0 == "\u{00A0}" }) { j += 1 }
        let run = words[i...j].map { ns.substring(with: $0) }
        let patr = run.map { full(ruPatronymic, $0) }
        let sur = run.map { full(ruSurname, $0) }
        // Вера, Надежда, Любовь, Слава, Роман, Лев are also ordinary words: names only next to a surname or patronymic
        let first = run.indices.map { k in ruFirstNames.contains(run[k].lowercased()) &&
            (!ruAmbiguous.contains(run[k].lowercased()) || run.indices.contains { $0 != k && (patr[$0] || sur[$0]) }) }
        if first.contains(true) || patr.contains(true) {
            let hide = run.indices.map { first[$0] || patr[$0] || sur[$0] }
            var k = 0
            while k < run.count {
                if hide[k] { var e = k; while e + 1 < run.count && hide[e + 1] { e += 1 }
                    out.append(NSRange(location: words[i + k].location, length: words[i + e].upperBound - words[i + k].location)); k = e }
                k += 1
            }
        }
        i = j + 1
    }
    return out
}

func redactText(_ s: String, kinds: Set<String>) -> String {
    if s.count < 3 { return s }
    var res = "", last = 0
    let ns = s as NSString
    for (r, kind) in findPersonal(s, kinds: kinds) {
        if r.location < last { last = max(last, r.upperBound); continue } // overlaps the previous mask: widen it
        res += ns.substring(with: NSRange(location: last, length: r.location - last)) + "[hidden \(kind)]"
        last = r.location + r.length
    }
    return last == 0 ? s : res + ns.substring(from: last)
}

/// Walks a JSON-like value and masks every string, except handles under KEEP_KEYS.
func redactValue(_ v: Any?, kinds: Set<String>, key: String? = nil) -> Any? {
    if let k = key, KEEP_KEYS.contains(k) { return v }
    switch v {
    case let s as String: return redactText(s, kinds: kinds)
    case let a as [Any]: return a.map { redactValue($0, kinds: kinds) ?? NSNull() }
    case let o as [String: Any]: return Dictionary(uniqueKeysWithValues: o.map { ($0.key, redactValue($0.value, kinds: kinds, key: $0.key) ?? NSNull()) })
    default: return v
    }
}

/// Paints over personal data found by on-device OCR. Returns a new data: URL, or nil to keep the original
/// (nothing found). Throws away the picture (returns "") when it cannot be read, so nothing unchecked leaves.
func redactImage(_ dataURL: String, kinds: Set<String>) -> String? {
    guard let comma = dataURL.range(of: ";base64,"), let data = Data(base64Encoded: String(dataURL[comma.upperBound...])),
          let src = CGImageSourceCreateWithData(data as CFData, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return "" }
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    let supported = (try? req.supportedRecognitionLanguages()) ?? ["en-US"] // Russian needs macOS 13
    req.recognitionLanguages = ["ru-RU", "en-US"].filter { supported.contains($0) }
    req.usesLanguageCorrection = false
    guard (try? VNImageRequestHandler(cgImage: img).perform([req])) != nil else { return "" }
    var boxes: [CGRect] = []
    for obs in req.results ?? [] {
        guard let cand = obs.topCandidates(1).first else { continue }
        let line = cand.string
        for (r, _) in findPersonal(line, kinds: kinds) {
            guard let sr = Range(r, in: line), let box = try? cand.boundingBox(for: sr) else { continue }
            boxes.append(box.boundingBox)
        }
    }
    if boxes.isEmpty { return nil }
    let w = img.width, h = img.height
    guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return "" }
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    ctx.setFillColor(CGColor(gray: 0.15, alpha: 1))
    for b in boxes { // Vision boxes are normalized with the origin at the bottom left, like CoreGraphics
        ctx.fill(CGRect(x: b.minX * CGFloat(w), y: b.minY * CGFloat(h), width: b.width * CGFloat(w), height: b.height * CGFloat(h)).insetBy(dx: -3, dy: -3))
    }
    guard let out = ctx.makeImage() else { return "" }
    let buf = NSMutableData()
    guard let dst = CGImageDestinationCreateWithData(buf, UTType.png.identifier as CFString, 1, nil) else { return "" }
    CGImageDestinationAddImage(dst, out, nil)
    guard CGImageDestinationFinalize(dst) else { return "" }
    return "data:image/png;base64," + (buf as Data).base64EncodedString()
}

/// Decides whether this call's result must be filtered: calls back with the kinds to hide, or nil.
func redactionKinds(_ name: String, _ args: [String: Any], _ k: @escaping (Set<String>?) -> Void) {
    let (pol, _) = loadPolicy()
    if pol.redact.isEmpty { return k(nil) }
    let kinds = Set(pol.redactKinds.isEmpty ? ALL_KINDS : pol.redactKinds)
    if pol.redact.contains("*") { return k(kinds) }
    if name == "safari_tabs" { return k(kinds) } // titles of all tabs: filter whenever any site is listed
    var p: [String: Any] = [:]
    if let t = args["tabId"] { p["tabId"] = t }
    call("tab_info", p) { res in
        // Fail closed: a tab we cannot check is filtered.
        guard case .success(let v) = res, let u = (v as? [String: Any])?["url"] as? String, !u.isEmpty else { return k(kinds) }
        let h = hostOf(u)
        k(pol.redact.contains { hostMatches(h, $0) } ? kinds : nil)
    }
}

/// `claude-safari-server --redact` masks stdin and prints it: to try the filter on your own text.
func redactCLI() -> Never {
    let input = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
    print(redactText(input, kinds: Set(ALL_KINDS)), terminator: "")
    exit(0)
}
