#!/usr/bin/env zsh
export PATH="$HOME/.local/share/mise/installs/node/latest/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
NODE_BINARY="${NODE_BINARY:-$HOME/.local/share/mise/installs/node/latest/bin/node}"
if [[ ! -x "$NODE_BINARY" ]]; then
  NODE_BINARY="$(command -v node)"
fi
SCRIPT_DIR="${0:A:h}"
exec "$NODE_BINARY" "$SCRIPT_DIR/action.js" "$@"
