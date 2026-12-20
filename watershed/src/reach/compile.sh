#!/bin/sh
set -eu
cd "$(dirname "$0")"
rustc --target wasm32-unknown-unknown -C target-feature=+simd128 -C opt-level=3 -C panic=abort -C strip=symbols --crate-type=cdylib pipes.rs -o pipes.wasm
chmod 644 pipes.wasm
