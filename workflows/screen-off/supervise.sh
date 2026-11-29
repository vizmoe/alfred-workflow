#!/bin/zsh
# A session-scoped parent keeps recovery runnable if osascript is terminated.
# The watcher detects this parent's death, so either helper can recover alone.
set -u
script="$1"
token="$2"
watcher=''

cleanup() {
    trap - EXIT HUP INT TERM
    if [[ -n "$watcher" ]] && kill -0 "$watcher" 2>/dev/null; then
        kill -TERM "$watcher" 2>/dev/null
        wait "$watcher" 2>/dev/null
    fi
    local attempt
    for attempt in 1 2 3; do
        /usr/bin/osascript -l JavaScript "$script" recover "$token" >/dev/null 2>&1 && break
        /bin/sleep 0.25
    done
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

/usr/bin/osascript -l JavaScript "$script" watch "$token" "$$" &
watcher=$!
wait "$watcher"
