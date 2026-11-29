#!/bin/zsh
set -u

workflow_dir="${0:A:h}"
if result=$(/usr/bin/osascript -l JavaScript "$workflow_dir/screen-control.js" "${1:-toggle}" 2>&1); then
    exit 0
fi

print -u2 -r -- "$result"
message="${result##*Error: Error: }"
message="${message% \(-2700\)}"
print -r -- "$message"
