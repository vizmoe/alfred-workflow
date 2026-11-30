#!/bin/zsh
set -eu
cd -- "${0:A:h}"
result=$(/usr/bin/osascript -l JavaScript ./workflow.js action "${1-}")
if [[ -n "$result" ]]; then
    print -r -- "$result"
fi
