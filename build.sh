#!/bin/sh
# Build for the current host. Installs nothing into a Codex profile.
set -eu
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
# Keep personal Cargo registry paths out of panic messages in distributed builds.
# Preserve explicit compiler flags supplied by a developer or build system.
if [ -z "${CARGO_ENCODED_RUSTFLAGS:-}${RUSTFLAGS:-}" ] && [ -n "${HOME:-}" ]; then
    export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo"
fi
cargo test --locked
cargo build --release --locked
cp "$CARGO_TARGET_DIR/release/second-look" plugin/second-look.new
chmod 755 plugin/second-look.new
mv plugin/second-look.new plugin/second-look
