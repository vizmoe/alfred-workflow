import Foundation
import Darwin

struct PhraseError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

struct Entry: Codable {
    let phrase: String
    let code: String

    init(phrase: String, code: String) throws {
        try validateLine(phrase)
        try validateLine(code)
        let trimmedPhrase = phrase.trimmingCharacters(in: .whitespaces)
        let trimmedCode = code.trimmingCharacters(in: .whitespaces)
        guard !trimmedPhrase.isEmpty, !trimmedCode.isEmpty else {
            throw PhraseError(message: "The phrase and input code must both be nonempty")
        }
        guard !trimmedPhrase.hasPrefix("#") else {
            throw PhraseError(message: "The phrase cannot start with # because Rime treats it as a comment")
        }
        self.phrase = trimmedPhrase
        self.code = englishCode(trimmedPhrase) ?? trimmedCode
    }

    var row: String { "\(phrase)\t\(code)\n" }
}

func validateLine(_ value: String) throws {
    let forbidden = CharacterSet.controlCharacters.union(.newlines)
    guard value.unicodeScalars.allSatisfy({ !forbidden.contains($0) }) else {
        throw PhraseError(message: "Add one phrase at a time; tabs, line breaks, and control characters are not allowed")
    }
}

func englishCode(_ phrase: String) -> String? {
    guard phrase.range(of: "^[A-Za-z]+(?: +[A-Za-z]+)*$", options: .regularExpression) != nil else {
        return nil
    }
    return phrase.lowercased().replacingOccurrences(of: " ", with: "")
}

func pinyin(_ phrase: String) throws -> String {
    guard let latin = phrase.applyingTransform(.mandarinToLatin, reverse: false) else {
        throw PhraseError(message: "Could not generate pinyin; use phrase / input code")
    }
    // Preserve the umlaut before removing tone marks: lǜ -> lv, not lu.
    let decomposed = latin.lowercased().decomposedStringWithCanonicalMapping
        .replacingOccurrences(of: "u\u{0308}", with: "v", options: .literal)
    guard let unaccented = decomposed.applyingTransform(.stripDiacritics, reverse: false) else {
        throw PhraseError(message: "Could not generate pinyin; use phrase / input code")
    }
    let code = unaccented.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    guard code.range(of: "^[a-z]+(?: [a-z]+)*$", options: .regularExpression) != nil else {
        throw PhraseError(message: "Provide an input code: phrase / input code (press Return to fill in)")
    }
    return code
}

func parseQuery(_ query: String) throws -> Entry {
    try validateLine(query)
    if let delimiter = query.range(of: " / ", options: .backwards) {
        return try Entry(phrase: String(query[..<delimiter.lowerBound]), code: String(query[delimiter.upperBound...]))
    }
    guard !query.hasSuffix(" /") else { throw PhraseError(message: "Enter an input code after /") }
    let keyword = ProcessInfo.processInfo.environment["keyword"]?.trimmingCharacters(in: .whitespacesAndNewlines)
    let activeKeyword = (keyword?.isEmpty == false ? keyword! : "rcp")
    let phrase = query.trimmingCharacters(in: .whitespaces)
    guard !phrase.isEmpty else { throw PhraseError(message: "Type \(activeKeyword) followed by a phrase, review its input code, then press Return to add it") }
    return try Entry(phrase: phrase, code: englishCode(phrase) ?? pinyin(phrase))
}

func emit(_ value: [String: Any]) {
    let data = try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .withoutEscapingSlashes])
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([10]))
}

func filter(_ query: String) {
    do {
        let entry = try parseQuery(query)
        let payload = String(data: try JSONEncoder().encode(entry), encoding: .utf8)!
        let isEnglish = englishCode(entry.phrase) != nil
        var items: [[String: Any]] = [[
            "title": "Add Phrase: \(entry.phrase)",
            "subtitle": isEnglish
                ? "\(entry.code)  ·  ↩ Add to English dictionary"
                : "\(entry.code)  ·  ↩ Add to dictionary  ·  ↓ Edit Input Code",
            "valid": true,
            "arg": payload,
            "autocomplete": isEnglish ? entry.phrase : "\(entry.phrase) / \(entry.code)",
            "text": ["copy": String(entry.row.dropLast()), "largetype": "\(entry.phrase)\n\(entry.code)"]
        ]]
        if !isEnglish {
            items.append([
                "title": "Edit Input Code",
                "subtitle": "\(entry.code)  ·  ↩ Fill in the code to edit, then press Return to add",
                "valid": false,
                "autocomplete": "\(entry.phrase) / \(entry.code)"
            ])
        }
        emit(["skipknowledge": true, "strictmods": true, "iconresize": "fit", "items": items])
    } catch {
        var item: [String: Any] = [
            "title": "Create Custom Phrase",
            "subtitle": error.localizedDescription,
            "valid": false
        ]
        if !query.isEmpty, (try? validateLine(query)) != nil, !query.contains(" / ") {
            item["autocomplete"] = query.trimmingCharacters(in: .whitespaces) + " / "
        }
        emit(["skipknowledge": true, "strictmods": true, "iconresize": "fit", "items": [item]])
    }
}

func fileError(_ operation: String) -> PhraseError {
    PhraseError(message: "\(operation): \(String(cString: strerror(errno)))")
}

func append(_ entry: Entry, to path: String) throws -> Bool {
    // Open the existing file, following symlinks; never create or replace a dictionary.
    let descriptor = Darwin.open(path, O_RDWR | O_APPEND | O_NONBLOCK)
    guard descriptor >= 0 else { throw fileError("Could not open dictionary \(path)") }
    defer { Darwin.close(descriptor) }
    var metadata = stat()
    guard fstat(descriptor, &metadata) == 0 else { throw fileError("Could not read dictionary attributes") }
    guard (metadata.st_mode & S_IFMT) == S_IFREG else { throw PhraseError(message: "The dictionary path must point to a regular file") }
    guard flock(descriptor, LOCK_EX) == 0 else { throw fileError("Could not lock dictionary") }
    defer { flock(descriptor, LOCK_UN) }

    let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: false)
    let original = try handle.readToEnd() ?? Data()
    guard let text = String(data: original, encoding: .utf8) else {
        throw PhraseError(message: "The dictionary is not valid UTF-8; no changes were made")
    }
    // Compare the first two columns so existing weighted entries are also recognised.
    var duplicate = false
    text.enumerateLines { line, stop in
        let fields = line.split(separator: "\t", omittingEmptySubsequences: false)
        if fields.count >= 2, fields[0] == entry.phrase, fields[1] == entry.code {
            duplicate = true
            stop = true
        }
    }
    if duplicate { return false }
    let prefix = original.isEmpty || original.last == 10 ? "" : "\n"
    try handle.write(contentsOf: Data((prefix + entry.row).utf8))
    try handle.synchronize()
    return true
}

func action(_ payload: String) {
    do {
        let decoded = try JSONDecoder().decode(Entry.self, from: Data(payload.utf8))
        // Codable's synthesized initializer does not apply validation.
        let entry = try Entry(phrase: decoded.phrase, code: decoded.code)
        let environment = ProcessInfo.processInfo.environment
        let dictionaryPath = environment["CCP_DICTIONARY_PATH"]
            ?? "~/workspace/rime/dicts/extended.dict.yaml"
        let englishPath = environment["CCP_ENGLISH_DICTIONARY_PATH"]
            ?? (dictionaryPath as NSString).deletingLastPathComponent + "/extended.en.dict.yaml"
        let path = englishCode(entry.phrase) != nil ? englishPath : dictionaryPath
        let added = try append(entry, to: NSString(string: path).expandingTildeInPath)
        emit(["alfredworkflow": [
            "arg": added ? "Added: \(entry.phrase) (\(entry.code))" : "Already exists; skipped: \(entry.phrase) (\(entry.code))",
            "variables": ["ccp_status": added ? "added" : "duplicate"]
        ]])
    } catch {
        // Handled errors still reach Alfred's connected Post Notification object.
        emit(["alfredworkflow": ["arg": "Could not add phrase: \(error.localizedDescription)", "variables": ["ccp_status": "error"]]])
    }
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard arguments.count == 2 else {
    FileHandle.standardError.write(Data("Usage: ccp filter QUERY | ccp append ENTRY_JSON\n".utf8))
    exit(2)
}
switch arguments[0] {
case "filter": filter(arguments[1])
case "append": action(arguments[1])
default: exit(2)
}
