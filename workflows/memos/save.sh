#!/usr/bin/env zsh
set -uo pipefail

jq_bin="${JQ_BIN:-}"
if [[ -z "$jq_bin" ]]; then
  for candidate in /opt/homebrew/bin/jq /usr/local/bin/jq /usr/bin/jq; do
    if [[ -x "$candidate" ]]; then
      jq_bin="$candidate"
      break
    fi
  done
  if [[ -z "$jq_bin" ]]; then
    jq_bin="$(command -v jq 2>/dev/null || true)"
  fi
fi

if [[ -z "$jq_bin" ]]; then
  print -r -- "Failed: jq was not found"
  exit 1
fi

base_url="${MEMOS_BASE_URL:-}"
token="${MEMOS_TOKEN:-}"
visibility="${MEMOS_VISIBILITY:-PRIVATE}"

if [[ -z "${base_url//[[:space:]]/}" || -z "${token//[[:space:]]/}" ]]; then
  print -r -- "Set MEMOS_BASE_URL and MEMOS_TOKEN in Configure Workflow…"
  exit 1
fi

case "$visibility" in
  PRIVATE|PROTECTED|PUBLIC) ;;
  *) visibility="PRIVATE" ;;
esac

input_text="${1:-}"
from_clipboard=0
if [[ -z "${input_text//[[:space:]]/}" ]]; then
  from_clipboard=1
  if [[ -n "${MEMOS_CLIPBOARD_OVERRIDE+x}" ]]; then
    input_text="$MEMOS_CLIPBOARD_OVERRIDE"
  else
    input_text="$(/usr/bin/pbpaste 2>/dev/null || true)"
  fi
fi

if [[ -z "${input_text//[[:space:]]/}" ]]; then
  if (( from_clipboard )); then
    print -r -- "Clipboard has no text"
  else
    print -r -- "Memo text is empty"
  fi
  exit 0
fi

payload="$(printf '%s' "$input_text" | "$jq_bin" -Rs --arg vis "$visibility" '{content: ., visibility: $vis}')"
url="${base_url%/}/api/v1/memos"
curl_bin="${CURL_BIN:-/usr/bin/curl}"
escaped_token="${token//\\/\\\\}"
escaped_token="${escaped_token//\"/\\\"}"

code="$(printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' "$escaped_token" | \
  "$curl_bin" --silent --show-error --connect-timeout 5 --max-time 15 \
    -o /dev/null -w "%{http_code}" -X POST "$url" \
    --config - --data "$payload" 2>/dev/null || true)"

if [[ "$code" == "200" || "$code" == "201" ]]; then
  if (( from_clipboard )); then
    print -r -- "Saved from clipboard"
  else
    print -r -- "Saved to Memos"
  fi
  exit 0
fi

print -r -- "Failed: HTTP ${code:-000}"
exit 1
