#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
demo=$PWD
kit=$(cd ../.. && pwd)
kernel=${KERNEL_DIR:-"$kit/../agent-kernel"}
if (( $# > 1 )) || [[ -n ${1:-} && $1 != --replay ]]; then
  echo 'Usage: bash demo/agent-demo/setup.sh [--replay]' >&2
  exit 2
fi
if [[ ! -f "$kit/src/core/agent-design.ts" ]]; then
  echo 'Run setup.sh from the agent-ui-kit source checkout. See demo/agent-demo/README.md.' >&2
  exit 1
fi
if [[ ${1:-} != --replay ]]; then
  node -e "const [a,b]=process.versions.node.split('.').map(Number); if(a<24||(a===24&&b<9))throw Error('Node 24.9+ required')"
  if [[ ! -f "$kernel/bindings/host/index.mjs" ]]; then
    echo 'Set KERNEL_DIR to the absolute path of the agent-kernel checkout.' >&2
    exit 1
  fi
  if [[ -n ${KERNEL_BIN:-} ]]; then
    [[ -x "$KERNEL_BIN" ]] || { echo 'KERNEL_BIN must be executable.' >&2; exit 1; }
  elif [[ ! -x "$kernel/bin/agent-kernel" ]]; then
    (cd "$kernel" && cargo build --release --locked)
  fi
  # Source checkouts generate the SDK modules. Release archives include them.
  if [[ -f "$kernel/scripts/build-policy.mjs" ]]; then
    (cd "$kernel" && node scripts/build-policy.mjs)
  fi
  # Install both bindings together so the host resolves the matching peer locally.
  packs=$(mktemp -d)
  trap 'rm -rf "$packs"' EXIT
  for binding in node host; do
    npm pack "$kernel/bindings/$binding" --silent --ignore-scripts --pack-destination "$packs"
  done
  npm install --prefix "$demo/backend" --ignore-scripts --no-save --package-lock=false "$packs"/*.tgz
fi

# The root demo:agent script already builds the kit before calling --replay.
(
  cd "$kit"
  if [[ ! -d node_modules ]]; then npm ci; fi
  if [[ ${1:-} != --replay || ! -f dist/core/index.js ]]; then npm run build; fi
)
npm ci --prefix "$demo/icons" --legacy-peer-deps --ignore-scripts
node build.mjs --replay
printf 'Open %s/build/Agent-Demo-Workspace.html in your browser.\n' "$demo"
if [[ ${1:-} != --replay ]]; then
  node build.mjs
  printf '%s\n' 'Live build ready. See demo/agent-demo/README.md to configure a model before starting the server.'
fi
