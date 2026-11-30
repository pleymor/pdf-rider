#!/usr/bin/env bash
# Signature pad end-to-end check: draw shapes on the real pad in Chromium,
# stamp the placed PNGs into PDFs with the Rust writer, measure all of it.
#
#   e2e/signature.sh [OUT_DIR]
#
# Env: CHROMIUM (browser binary; default: playwright-core's), CARGO (default
# `cargo`; from WSL use the Windows cargo.exe with CARGO_TARGET_DIR on the
# Windows drive), DPR (default 1.5).
set -uo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="$(realpath -m "${1:-$root/e2e/out}")"
mkdir -p "$out"
status=0

node "$root/e2e/signature.e2e.mjs" --out "$out" --stage draw --dpr "${DPR:-1.5}" || status=1

export SIG_STAMP_DIR="$out"
cargo="${CARGO:-cargo}"
if [[ "$cargo" == *.exe ]]; then
  # Windows cargo from WSL: hand the paths over in Windows form.
  export WSLENV="SIG_STAMP_DIR/p${CARGO_TARGET_DIR:+:CARGO_TARGET_DIR}${WSLENV:+:$WSLENV}"
fi
(cd "$root/src-tauri" && "$cargo" test --lib stamp_signature_fixtures -- --ignored --quiet) || exit 2

node "$root/e2e/signature.e2e.mjs" --out "$out" --stage stamp --dpr "${DPR:-1.5}" || status=1
exit $status
