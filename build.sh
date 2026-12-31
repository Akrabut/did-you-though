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
cp "$CARGO_TARGET_DIR/release/did-you-though" plugin/did-you-though.new
chmod 755 plugin/did-you-though.new
mv plugin/did-you-though.new plugin/did-you-though
