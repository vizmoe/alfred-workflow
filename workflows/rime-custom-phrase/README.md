# Create Custom Phrase

Add custom phrases to a Rime dictionary from Alfred. Alfred Powerpack is required. The workflow includes a compiled Swift executable and uses macOS Foundation for pinyin conversion, so no interpreter or pinyin library is needed at runtime.

## Usage

- Type `rcp 自定义短语` to preview `zi ding yi duan yu`, then press Return to add the entry, or invoke the **Add to Rime Custom Phrase** Universal Action on selected text.
- Phrases containing only English letters (`A–Z`, `a–z`) and spaces go to the English dictionary. For example, `rcp Open AI` saves `Open AI<TAB>openai`: the phrase keeps its case and internal spaces, while its code is lowercase with spaces removed. This code is automatic, including when a code is supplied after ` / `.
- For other phrases, choose **Edit Input Code** and press Return to fill in the suggested pinyin for editing. You can also specify a code directly: `rcp 重庆 / chong qing`.
- The last ` / `, including the surrounding spaces, separates the phrase from its input code. If the phrase contains that separator, append another separator and provide an explicit code.
- Tab also fills in the code when Alfred uses its default key bindings. Use **Edit Input Code** if Tab is assigned to Universal Actions.
- Review the suggested pronunciation for names and characters with multiple readings. Provide an explicit code for phrases containing digits, punctuation, or characters that cannot be converted. Spaces within phrases are preserved.

## Dictionary

Select existing dictionaries through `CCP_DICTIONARY_PATH` (other phrases) and `CCP_ENGLISH_DICTIONARY_PATH` (English letters and spaces) in the workflow configuration. See info.plist for the configured defaults. If the English path is unset, the workflow uses `extended.en.dict.yaml` beside the other dictionary. Digits, punctuation, accented letters, and mixed Chinese/English phrases use the original dictionary and code rules. A missing English dictionary reports an error; it does not fall back to the other dictionary.

The workflow appends UTF-8 records in the format `phrase<TAB>input code<LF>` and preserves existing content.

An existing phrase/code pair is skipped; non-English phrases may have different codes. Enter one record at a time. Tabs, line breaks, control characters, and phrases beginning with `#` are rejected.

Notifications report added entries, duplicates, and errors. Redeploy Rime after adding entries. The workflow does not deploy Rime or commit dictionary changes automatically.

## Implementation and compatibility

Pinyin uses Foundation's `mandarinToLatin` and `stripDiacritics` transforms. Tone marks are removed, syllables remain separated by spaces, and `ü` becomes the Rime input letter `v`.

Input is passed through arguments and JSON. An exclusive file lock covers duplicate detection and appending, while symbolic links are preserved. The lock coordinates only with other writers that use file locking.

The included `ccp.swift` is the source for the executable. Rebuilding requires Xcode Command Line Tools. The executable is built for the host Mac's architecture; rebuild it for the destination Mac when moving between Apple Silicon and Intel.
