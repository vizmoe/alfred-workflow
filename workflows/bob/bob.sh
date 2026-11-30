#!/bin/zsh

set -u

script_dir=${0:A:h}
jq_bin=""

for candidate in /opt/homebrew/bin/jq /usr/local/bin/jq /usr/bin/jq; do
  if [[ -x "$candidate" ]]; then
    jq_bin="$candidate"
    break
  fi
done

print_error_item() {
  local title=$1
  local subtitle=$2

  if [[ -n "$jq_bin" ]]; then
    "$jq_bin" -n --arg title "$title" --arg subtitle "$subtitle" \
      '{strictmods: true, iconresize: "fit", items: [{title: $title, subtitle: $subtitle, valid: false, icon: {path: "icon.png"}}]}'
  else
    printf '%s\n' '{"strictmods":true,"iconresize":"fit","items":[{"title":"Bob Control is unavailable","subtitle":"jq was not found","valid":false,"icon":{"path":"icon.png"}}]}'
  fi
}

filter_actions() {
  local query=${1:-}

  if [[ -z "$jq_bin" ]]; then
    print_error_item "Bob Control is unavailable" "Install jq to use this workflow"
    return
  fi

  if [[ ! -d /Applications/Bob.app && ! -d "$HOME/Applications/Bob.app" ]]; then
    print_error_item "Bob is not installed" "Install Bob before using this workflow"
    return
  fi

  "$jq_bin" -n --arg query "$query" '
    def normalize:
      ascii_downcase | gsub("[^a-z0-9]+"; " ") | gsub("^ +| +$"; "");

    def request($path; $body):
      ({path: $path, body: $body} | tojson);

    def action($uid; $title; $subtitle; $path; $body; $keywords):
      {
        uid: $uid,
        title: $title,
        subtitle: $subtitle,
        arg: request($path; $body),
        valid: true,
        match: ($title + " " + $subtitle + " " + $keywords),
        icon: {path: "icon.png"}
      };

    def direct_translation($text):
      ($text | gsub("[\\r\\n\\t]+"; " ") | if length > 72 then .[0:69] + "..." else . end) as $label
      | {
          uid: "translate-text",
          title: ("Translate Text: " + $label),
          subtitle: "Translate with Bob",
          arg: request("translate"; {action: "translateText", text: $text}),
          valid: true,
          icon: {path: "icon.png"}
        };

    [
      action("input-translate"; "Input to Translate"; "Open Bob input window"; "translate"; {action: "inputTranslate"}; "input type text window"),
      action("translate-clipboard"; "Translate Clipboard"; "Translate the latest text in the clipboard"; "translate"; {action: "pasteboardTranslate"}; "clipboard pasteboard copy"),
      action("capture-text"; "Capture Text (OCR)"; "Capture text using Bob OCR"; "ocr"; {action: "snipOCR"}; "capture screenshot snip recognize text ocr"),
      action("capture-text-silently"; "Capture Text Silently (OCR)"; "Capture text to the clipboard without Bob main window"; "ocr"; {action: "snipOCR", isSilent: true}; "capture screenshot snip silent clipboard recognize text ocr"),
      action("capture-file-text"; "Capture File Text from Finder"; "Run OCR on selected files in Finder"; "ocr"; {action: "fileOCR"}; "finder file image recognize text ocr"),
      action("translate-selected"; "Translate Selected"; "Translate the currently selected text"; "translate"; {action: "selectionTranslate"}; "selection selected text"),
      action("translate-captured"; "Translate Captured"; "Capture an area and translate it"; "translate"; {action: "snipTranslate"}; "capture screenshot snip area translate"),
      action("show-translate-window"; "Show Translate Window"; "Show Bob translation window"; "translate"; {action: "showWindow"}; "show open main window"),
      action("show-ocr-window"; "Show OCR Window"; "Show Bob OCR result window"; "ocr"; {action: "showWindow"}; "show open result window recognize")
    ] as $actions
    | ($query | gsub("^\\s+|\\s+$"; "")) as $trimmed
    | ($trimmed | normalize) as $needle
    | if $trimmed == "" then
        {
          strictmods: true,
          iconresize: "fit",
          items: (
            $actions
            + [{
                uid: "translate-text-prompt",
                title: "Translate Text...",
                subtitle: "Type text after bob, or use: bob translate <text>",
                valid: false,
                autocomplete: "translate ",
                match: "translate text argument direct input",
                icon: {path: "icon.png"}
              }]
          )
        }
      elif ($trimmed | test("^translate\\s+"; "i")) then
        ($trimmed | sub("^translate\\s+"; ""; "i")) as $text
        | {strictmods: true, iconresize: "fit", items: [direct_translation($text)]}
      else
        ($needle | split(" ") | map(select(length > 0))) as $terms
        | (
            $actions
            | map(select(
                (.match | normalize) as $haystack
                | all($terms[]; . as $term | $haystack | contains($term))
              ))
          ) as $matches
        | {strictmods: true, iconresize: "fit", items: ($matches + [direct_translation($trimmed)])}
      end
  '
}

translate_text() {
  local text=${1:-}
  local payload

  if [[ -z "$jq_bin" ]]; then
    print -u2 "jq was not found"
    return 1
  fi

  if [[ -z "${text//[[:space:]]/}" ]]; then
    print -u2 "Translation text is empty"
    return 1
  fi

  payload=$("$jq_bin" -cn --arg text "$text" '{path: "translate", body: {action: "translateText", text: $text}}')
  run_request "$payload"
}

run_request() {
  local payload=${1:-}
  local request_key

  if [[ -z "$jq_bin" ]]; then
    print -u2 "jq was not found"
    return 1
  fi

  request_key=$("$jq_bin" -er '.path + ":" + .body.action' <<< "$payload") || {
    print -u2 "Invalid Bob request"
    return 1
  }

  case "$request_key" in
    translate:inputTranslate|translate:pasteboardTranslate|translate:selectionTranslate|translate:snipTranslate|translate:showWindow|translate:translateText|ocr:snipOCR|ocr:fileOCR|ocr:showWindow)
      ;;
    *)
      print -u2 "Unsupported Bob request: $request_key"
      return 1
      ;;
  esac

  if [[ "$request_key" == "translate:translateText" ]]; then
    "$jq_bin" -e '.body.text | type == "string" and length > 0' <<< "$payload" >/dev/null || {
      print -u2 "Translation text is empty"
      return 1
    }
  fi

  exec /usr/bin/osascript "$script_dir/bob.applescript" "$payload"
}

case ${1:-} in
  filter)
    filter_actions "${2:-}"
    ;;
  run)
    run_request "${2:-}"
    ;;
  translate)
    translate_text "${2:-}"
    ;;
  *)
    print -u2 "Usage: bob.sh {filter|run|translate} [argument]"
    exit 1
    ;;
esac
