#!/bin/zsh
set -eu
cd -- "${0:A:h}"
exec /usr/bin/osascript -l JavaScript ./workflow.js filter "${1-}"
