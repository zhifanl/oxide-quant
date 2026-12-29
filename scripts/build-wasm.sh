#!/usr/bin/env bash
set -euo pipefail

if ! command -v cargo >/dev/null 2>&1; then
  echo "Installing Rust toolchain..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

rustup target add wasm32-unknown-unknown

echo "Compiling oxide-wasm to wasm32-unknown-unknown (release)..."
cargo build -p oxide-wasm --target wasm32-unknown-unknown --release

WB_VER=$(awk '/name = "wasm-bindgen"$/{getline; gsub(/"/, "", $3); print $3; exit}' Cargo.lock)
if [ -z "$WB_VER" ]; then
  echo "Error: could not determine wasm-bindgen version from Cargo.lock" >&2
  exit 1
fi

export PATH="$HOME/.cargo/bin:$PATH"
CURRENT_WB=$(wasm-bindgen --version 2>/dev/null | awk '{print $2}' || true)
if [ "$CURRENT_WB" != "$WB_VER" ]; then
  echo "Downloading prebuilt wasm-bindgen-cli v${WB_VER}..."
  ARCH=$(uname -m)
  OS=$(uname -s)
  if [ "$OS" = "Linux" ] && [ "$ARCH" = "x86_64" ]; then
    WB_TARGET="x86_64-unknown-linux-musl"
  elif [ "$OS" = "Linux" ] && [ "$ARCH" = "aarch64" ]; then
    WB_TARGET="aarch64-unknown-linux-gnu"
  elif [ "$OS" = "Darwin" ] && [ "$ARCH" = "arm64" ]; then
    WB_TARGET="aarch64-apple-darwin"
  else
    WB_TARGET="x86_64-apple-darwin"
  fi
  mkdir -p "$HOME/.cargo/bin"
  TMP_DIR=$(mktemp -d)
  curl -fsSL "https://github.com/rustwasm/wasm-bindgen/releases/download/${WB_VER}/wasm-bindgen-${WB_VER}-${WB_TARGET}.tar.gz" \
    -o "$TMP_DIR/wb.tar.gz"
  tar -xzf "$TMP_DIR/wb.tar.gz" -C "$TMP_DIR"
  cp "$TMP_DIR/wasm-bindgen-${WB_VER}-${WB_TARGET}/wasm-bindgen" "$HOME/.cargo/bin/wasm-bindgen"
  chmod +x "$HOME/.cargo/bin/wasm-bindgen"
  rm -rf "$TMP_DIR"
fi

rm -rf dist
mkdir -p dist/pkg
cp web/index.html web/404.html web/_headers web/styles.css web/favicon.png web/apple-touch-icon.png web/site.webmanifest dist/
cp -r web/src web/vendor web/assets dist/
touch dist/.nojekyll
printf ".nojekyll\n" > dist/.assetsignore

wasm-bindgen \
  --target web \
  --no-typescript \
  --out-dir dist/pkg \
  target/wasm32-unknown-unknown/release/oxide_wasm.wasm

# Mirror generated WASM artifacts alongside cloudflare/wasmEngine.mjs so `npx cf build` / `npx cf dev` resolves `./oxide_wasm*`
cp dist/pkg/oxide_wasm.js dist/pkg/oxide_wasm_bg.wasm cloudflare/

echo "Built OxideQuant WebAssembly static bundle into ./dist"
